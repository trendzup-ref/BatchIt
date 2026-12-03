import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { processSmallBatch } from "../services/smallBatch.server";
import {
  createStagedUpload,
  uploadJsonlToStagedTarget,
  runBulkMutation,
} from "../services/bigBatch.server";
import { buildBulkOperationPayload } from "../services/batchBuilder.server";
import { getStoreSubscription } from "../services/subscription.server";

const SMALL_BATCH_THRESHOLD = 50;

/**
 * Undo / Rollback Route (/api/batch/rollback)
 *
 * Expected POST payload (JSON):
 * {
 *   batchJobId: "uuid-of-the-job"
 * }
 */
export const action = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { batchJobId } = body;
  if (!batchJobId) {
    return Response.json({ error: "batchJobId is required" }, { status: 400 });
  }

  // --- GATEKEEPER MIDDLEWARE: Check Rollback Permissions & Retention Window ---
  const { plan } = await getStoreSubscription(shop);

  if (!plan.undoAllowed) {
    return Response.json(
      {
        error: "1-Click Undo is not available on the Free plan. Upgrade to Growth (Pro) to enable rollbacks.",
        code: "ROLLBACK_NOT_PERMITTED",
      },
      { status: 403 }
    );
  }

  // 1. Fetch the target job and its snapshot items
  const originalJob = await prisma.batchJob.findFirst({
    where: {
      id: batchJobId,
      shop,
    },
    include: {
      items: {
        where: {
          status: "SUCCESS", // Only rollback items that were successfully modified
          previousState: { not: null },
        },
      },
    },
  });

  if (!originalJob) {
    return Response.json({ error: "Job not found" }, { status: 404 });
  }

  // Check plan retention window (e.g. 7 days for Pro, 30 days for Plus)
  if (plan.undoRetentionDays && originalJob.createdAt) {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - plan.undoRetentionDays);

    if (new Date(originalJob.createdAt) < cutoffDate) {
      return Response.json(
        {
          error: `Rollbacks on your ${plan.shortName} plan are only allowed within ${plan.undoRetentionDays} days of execution.`,
          code: "ROLLBACK_EXPIRED",
        },
        { status: 403 }
      );
    }
  }

  if (originalJob.status === "ROLLED_BACK") {
    return Response.json(
      { error: "This batch job has already been rolled back" },
      { status: 400 }
    );
  }

  if (originalJob.items.length === 0) {
    return Response.json(
      { error: "No rollback snapshot data available for this job" },
      { status: 400 }
    );
  }

  // 2. Build the rollback mutation inputs from previousState snapshots
  const isVariantJob =
    originalJob.jobType === "PRICE_UPDATE" ||
    Boolean(originalJob.config?.changes?.priceAdjustment) ||
    Boolean(originalJob.config?.changes?.variantPrices) ||
    Boolean(originalJob.config?.changes?.compareAtPriceAdjustment) ||
    Boolean(originalJob.config?.changes?.compareAtPrice) ||
    Boolean(originalJob.config?.changes?.skuAdjustment) ||
    Boolean(originalJob.config?.changes?.skus);

  const isSkuRollback =
    Boolean(originalJob.config?.changes?.skuAdjustment) ||
    Boolean(originalJob.config?.changes?.skus);

  const isMetafieldJob =
    originalJob.jobType === "METAFIELD_UPDATE" ||
    Boolean(originalJob.config?.changes?.metafieldUpdate);

  const isInventoryJob =
    originalJob.jobType === "INVENTORY_UPDATE" ||
    Boolean(originalJob.config?.changes?.inventoryAdjustment);

  const rollbackInputs = originalJob.items
    .map((item) => {
      const prev = item.previousState;
      if (!prev) return null;

      if (isMetafieldJob && prev.metafield?.namespace && prev.metafield?.key) {
        if (prev.metafield.exists) {
          return {
            productId: item.resourceId,
            metafieldSet: {
              ownerId: item.resourceId,
              namespace: prev.metafield.namespace,
              key: prev.metafield.key,
              type: prev.metafield.type || "single_line_text_field",
              value: String(prev.metafield.value ?? ""),
            },
          };
        }
        return {
          productId: item.resourceId,
          metafieldDelete: {
            ownerId: item.resourceId,
            namespace: prev.metafield.namespace,
            key: prev.metafield.key,
          },
        };
      }

      if (isInventoryJob && prev.inventory?.locationId && Array.isArray(prev.inventory.quantities)) {
        return {
          productId: item.resourceId,
          inventoryUpdate: {
            locationId: prev.inventory.locationId,
            mode: "SET",
            quantities: prev.inventory.quantities,
          },
        };
      }

      if (isVariantJob && Array.isArray(prev.variants) && prev.variants.length > 0) {
        return {
          productId: item.resourceId,
          variants: prev.variants.map((v) => {
            if (isSkuRollback) {
              return {
                id: v.id,
                inventoryItem: { sku: v.sku ?? "" },
              };
            }
            return {
              id: v.id,
              price: v.price,
              compareAtPrice: v.compareAtPrice ?? null,
            };
          }),
        };
      }

      const input = { id: item.resourceId };

      if (prev.status) {
        input.status = prev.status;
      }
      if (prev.title) {
        input.title = prev.title;
      }
      if (prev.vendor) {
        input.vendor = prev.vendor;
      }
      if (prev.tags) {
        input.tags = prev.tags;
      }

      return input;
    })
    .filter(Boolean);

  if (rollbackInputs.length === 0) {
    return Response.json(
      { error: "No valid rollback inputs could be constructed" },
      { status: 400 }
    );
  }

  // 3. Create a Rollback BatchJob audit entry
  const rollbackJob = await prisma.batchJob.create({
    data: {
      shop,
      name: `Rollback: ${originalJob.name}`,
      jobType: originalJob.jobType,
      status: "RUNNING",
      totalItems: rollbackInputs.length,
      startedAt: new Date(),
      config: {
        targetJobId: originalJob.id,
        isRollback: true,
      },
    },
  });

  // --- Scenario A: Small Batch (<= 50 items) -> Run synchronously ---
  if (rollbackInputs.length <= SMALL_BATCH_THRESHOLD) {
    try {
      const results = await processSmallBatch(admin, rollbackInputs);

      // Mark original items as ROLLED_BACK
      await prisma.batchJobItem.updateMany({
        where: {
          batchJobId: originalJob.id,
          resourceId: { in: results.successful.map((s) => s.id) },
        },
        data: {
          status: "ROLLED_BACK",
        },
      });

      // Mark original job and rollback job status
      await prisma.batchJob.update({
        where: { id: originalJob.id },
        data: { status: "ROLLED_BACK" },
      });

      await prisma.batchJob.update({
        where: { id: rollbackJob.id },
        data: {
          status: "COMPLETED",
          processedItems: results.successful.length,
          failedItems: results.failed.length,
          completedAt: new Date(),
        },
      });

      return Response.json({
        mode: "SYNCHRONOUS",
        success: true,
        message: `Successfully rolled back ${results.successful.length} products`,
        results,
      });
    } catch (err) {
      await prisma.batchJob.update({
        where: { id: rollbackJob.id },
        data: {
          status: "FAILED",
          errorMessage: err.message,
          completedAt: new Date(),
        },
      });
      return Response.json({ error: err.message }, { status: 500 });
    }
  }

  // --- Scenario B: Big Batch (> 50 items) -> Asynchronous Shopify Bulk Operation ---
  try {
    const { bulkMutation, jsonlRows } = buildBulkOperationPayload(rollbackInputs);

    const stagedTarget = await createStagedUpload(
      admin,
      `rollback_${originalJob.id}.jsonl`
    );
    const stagedPath = await uploadJsonlToStagedTarget(stagedTarget, jsonlRows);

    const bulkOp = await runBulkMutation(admin, bulkMutation, stagedPath);

    await prisma.batchJob.update({
      where: { id: rollbackJob.id },
      data: {
        config: {
          targetJobId: originalJob.id,
          isRollback: true,
          bulkOperationId: bulkOp.id,
        },
      },
    });

    // Mark original job status
    await prisma.batchJob.update({
      where: { id: originalJob.id },
      data: { status: "ROLLED_BACK" },
    });

    return Response.json({
      mode: "BULK_OPERATION",
      status: "RUNNING",
      rollbackJobId: rollbackJob.id,
      bulkOperationId: bulkOp.id,
    });
  } catch (err) {
    await prisma.batchJob.update({
      where: { id: rollbackJob.id },
      data: {
        status: "FAILED",
        errorMessage: err.message,
        completedAt: new Date(),
      },
    });
    return Response.json({ error: err.message }, { status: 500 });
  }
};
