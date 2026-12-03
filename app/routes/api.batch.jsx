import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import {
  getProductsByIds,
  getAllMatchingProductIds,
  getProductMetafieldsByIds,
} from "../services/products.server";
import { processSmallBatch } from "../services/smallBatch.server";
import {
  createStagedUpload,
  uploadJsonlToStagedTarget,
  runBulkMutation,
} from "../services/bigBatch.server";
import { buildMutationInputs, buildBulkOperationPayload } from "../services/batchBuilder.server";
import { validateJobAgainstPlan } from "../services/plans";
import {
  getStoreSubscription,
  incrementJobQuota,
} from "../services/subscription.server";

/**
 * Threshold for switching from synchronous execution to Shopify Bulk Operation
 */
const SMALL_BATCH_THRESHOLD = 50;

/**
 * Action Dispatcher Route (/api/batch)
 *
 * Expected POST payload (JSON):
 * {
 *   name: "Add summer tag",
 *   jobType: "TAG_UPDATE" | "STATUS_UPDATE" | "PRICE_UPDATE" | "CUSTOM",
 *   productIds: ["gid://shopify/Product/123", ...],
 *   changes: {
 *     status?: "ACTIVE" | "DRAFT" | "ARCHIVED",
 *     tagsToAdd?: ["tag1", "tag2"],
 *     tagsToRemove?: ["tag3"],
 *     priceAdjustment?: { type: "PERCENT" | "FIXED", value: 10 }
 *   }
 * }
 */
export const action = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const {
    name,
    jobType,
    productIds: initialProductIds = [],
    selectAllMatching = false,
    filterQuery = null,
    changes = {},
    scheduledAt = null,
    autoRevertAt = null,
  } = payload;

  // --- GATEKEEPER MIDDLEWARE: Check Tier Plan & Limits ---
  const { subscription, plan } = await getStoreSubscription(shop);

  // If merchant opted for storewide "Select all X products", resolve all matching IDs
  let productIds = initialProductIds;
  if (selectAllMatching) {
    try {
      productIds = await getAllMatchingProductIds(
        admin,
        filterQuery || null,
        plan.batchSizeLimit
      );
    } catch (err) {
      console.error("Failed to resolve storewide product IDs:", err);
      return Response.json(
        { error: "Failed to resolve storewide products for batch edit" },
        { status: 500 }
      );
    }
  }

  if (!productIds || productIds.length === 0) {
    return Response.json({ error: "No products provided for batch edit" }, { status: 400 });
  }

  // Identify requested modification fields
  const requestedFields = [];
  if (changes.status) requestedFields.push("status");
  if (changes.tagsToAdd || changes.tagsToRemove) requestedFields.push("tags");
  if (changes.title) requestedFields.push("title");
  if (changes.vendor) requestedFields.push("vendor");
  if (changes.textReplace) requestedFields.push("title"); // Title & description text replacement
  if (changes.basicPrice) requestedFields.push("basic_price");
  if (changes.variantPrices || (changes.priceAdjustment && !changes.basicPrice)) {
    requestedFields.push("variant_prices");
  }
  if (changes.compareAtPrice || changes.compareAtPriceAdjustment) requestedFields.push("compareAtPrice");
  if (changes.skus || changes.skuAdjustment) requestedFields.push("skus");
  if (changes.metafields || changes.metafieldUpdate) requestedFields.push("metafields");

  const validation = validateJobAgainstPlan(
    subscription.tier,
    subscription.monthlyJobsCount,
    productIds.length,
    requestedFields
  );

  if (!validation.allowed) {
    return Response.json(
      {
        error: validation.reason,
        code: validation.code,
        currentTier: subscription.tier,
      },
      { status: 403 }
    );
  }

  // Validate scheduledAt & autoRevertAt (must be valid future dates; autoRevertAt > scheduledAt)
  const now = new Date();
  let parsedScheduledAt = null;
  if (scheduledAt) {
    parsedScheduledAt = new Date(scheduledAt);
    if (isNaN(parsedScheduledAt.getTime())) {
      return Response.json(
        { error: "Invalid scheduled date/time format.", code: "INVALID_SCHEDULE_DATE" },
        { status: 400 }
      );
    }
    if (parsedScheduledAt <= now) {
      return Response.json(
        { error: "Scheduled date & time must be in the future.", code: "SCHEDULE_DATE_IN_PAST" },
        { status: 400 }
      );
    }
  }

  let parsedAutoRevertAt = null;
  if (autoRevertAt) {
    parsedAutoRevertAt = new Date(autoRevertAt);
    if (isNaN(parsedAutoRevertAt.getTime())) {
      return Response.json(
        { error: "Invalid auto-revert date/time format.", code: "INVALID_AUTO_REVERT_DATE" },
        { status: 400 }
      );
    }
    if (parsedAutoRevertAt <= now) {
      return Response.json(
        { error: "Auto-revert date & time must be in the future.", code: "AUTO_REVERT_IN_PAST" },
        { status: 400 }
      );
    }
    if (parsedScheduledAt && parsedAutoRevertAt <= parsedScheduledAt) {
      return Response.json(
        { error: "Auto-revert date & time must be after the scheduled start time.", code: "AUTO_REVERT_BEFORE_SCHEDULE" },
        { status: 400 }
      );
    }
  }

  // Plus Tier Gatekeeper check for scheduled jobs & auto-reverting flash sales
  if ((parsedScheduledAt || parsedAutoRevertAt) && !plan.allowScheduledJobs) {
    return Response.json(
      {
        error: "Scheduled bulk edits and auto-reverting flash sales require the Scale (Plus) plan.",
        code: "FEATURE_NOT_PERMITTED",
        requiredTier: "PLUS",
        currentTier: subscription.tier,
      },
      { status: 403 }
    );
  }

  // Plus Tier Gatekeeper check for advanced metafield rules (TEMPLATE / APPEND)
  if (
    changes.metafieldUpdate &&
    ["TEMPLATE", "APPEND"].includes(changes.metafieldUpdate.mode) &&
    !plan.allowAdvancedMetafieldRules
  ) {
    return Response.json(
      {
        error: "Dynamic template and append metafield rules require the Scale (Plus) plan.",
        code: "FEATURE_NOT_PERMITTED",
        requiredTier: "PLUS",
        currentTier: subscription.tier,
      },
      { status: 403 }
    );
  }

  // Free Tier constraint: Only synchronous jobs allowed
  if (!plan.allowAsyncJobs && productIds.length > SMALL_BATCH_THRESHOLD) {
    return Response.json(
      {
        error: `Asynchronous bulk jobs (> ${SMALL_BATCH_THRESHOLD} items) require the Growth (Pro) plan.`,
        code: "ASYNC_JOBS_NOT_ALLOWED",
      },
      { status: 403 }
    );
  }

  // 1. Fetch current state of products for snapshot / rollback history
  let currentProducts = [];
  try {
    currentProducts = await getProductsByIds(admin, productIds);
  } catch (err) {
    console.error("Failed to fetch product snapshots:", err);
  }

  let metafieldSnapshotMap = new Map();
  if (changes.metafieldUpdate?.namespace && changes.metafieldUpdate?.key) {
    try {
      metafieldSnapshotMap = await getProductMetafieldsByIds(
        admin,
        productIds,
        changes.metafieldUpdate.namespace.trim(),
        changes.metafieldUpdate.key.trim()
      );
    } catch (err) {
      console.error("Failed to fetch metafield snapshots:", err);
    }
  }

  // If scheduled for future execution: record as SCHEDULED and exit early
  const isScheduled = Boolean(parsedScheduledAt && parsedScheduledAt > new Date());

  // 2. Create the BatchJob record in Neon PostgreSQL
  const batchJob = await prisma.batchJob.create({
    data: {
      shop,
      name: name || `Batch Edit (${jobType})`,
      jobType: jobType || "CUSTOM",
      status: isScheduled ? "SCHEDULED" : "RUNNING",
      scheduledAt: parsedScheduledAt,
      autoRevertAt: parsedAutoRevertAt,
      totalItems: productIds.length,
      startedAt: isScheduled ? null : new Date(),
      config: { changes, productIds },
      items: {
        create: productIds.map((id) => {
          const original = currentProducts.find((p) => p.id === id);
          const existingMf = metafieldSnapshotMap.get(id) || null;

          return {
            resourceId: id,
            resourceType: "Product",
            resourceTitle: original?.title || "Unknown",
            status: "PENDING",
            previousState: original
              ? {
                  title: original.title,
                  vendor: original.vendor,
                  tags: original.tags,
                  status: original.status,
                  variants: original.variants?.nodes || [],
                  ...(changes.metafieldUpdate
                    ? {
                        metafield: {
                          namespace: changes.metafieldUpdate.namespace?.trim(),
                          key: changes.metafieldUpdate.key?.trim(),
                          exists: Boolean(existingMf),
                          type: existingMf?.type || changes.metafieldUpdate.type || "single_line_text_field",
                          value: existingMf?.value ?? null,
                        },
                      }
                    : {}),
                }
              : null,
          };
        }),
      },
    },
    include: { items: true },
  });

  // If this is a scheduled job, don't execute mutations immediately
  if (isScheduled) {
    return Response.json({
      success: true,
      batchJob: {
        id: batchJob.id,
        name: batchJob.name,
        status: "SCHEDULED",
        totalItems: productIds.length,
        scheduledAt: batchJob.scheduledAt,
        autoRevertAt: batchJob.autoRevertAt,
      },
      message: `${batchJob.name} scheduled on ${new Date(scheduledAt).toLocaleString()}`,
    });
  }

  // Increment monthly jobs quota
  await incrementJobQuota(shop);

  // 3. Build mutation payloads according to requested changes
  const mutationInputs = buildMutationInputs(
    productIds,
    currentProducts,
    changes,
    jobType,
    metafieldSnapshotMap
  );

  // 4. Branch based on batch size

  // --- Scenario A: Small Batch (<= 50 items) -> Run synchronously ---
  if (productIds.length <= SMALL_BATCH_THRESHOLD) {
    try {
      const results = await processSmallBatch(admin, mutationInputs);

      // Update item statuses and mark BatchJob as completed
      for (const item of batchJob.items) {
        const failedItem = results.failed.find((f) => f.id === item.resourceId);
        const appliedInput = mutationInputs.find((m) => (m.id || m.productId) === item.resourceId);
        await prisma.batchJobItem.update({
          where: { id: item.id },
          data: {
            status: failedItem ? "FAILED" : "SUCCESS",
            errorMessage: failedItem ? failedItem.error : null,
            processedAt: new Date(),
            newState: appliedInput ? appliedInput : undefined,
          },
        });
      }

      const updatedJob = await prisma.batchJob.update({
        where: { id: batchJob.id },
        data: {
          status: results.failed.length === productIds.length ? "FAILED" : "COMPLETED",
          processedItems: results.successful.length,
          failedItems: results.failed.length,
          errorMessage:
            results.failed.length === productIds.length
              ? results.failed[0]?.error || "All items in the batch failed."
              : null,
          completedAt: new Date(),
        },
      });

      return Response.json({
        mode: "SYNCHRONOUS",
        batchJob: updatedJob,
        results,
      });
    } catch (err) {
      await prisma.batchJob.update({
        where: { id: batchJob.id },
        data: {
          status: "FAILED",
          errorMessage: err.message,
          completedAt: new Date(),
        },
      });
      return Response.json({ error: err.message }, { status: 500 });
    }
  }

  // --- Scenario B: Big Batch (> 50 items) -> Queue on Shopify Bulk Operations ---
  try {
    const { bulkMutation, jsonlRows } = buildBulkOperationPayload(mutationInputs);

    if (jsonlRows.length === 0) {
      throw new Error("No valid mutation payloads could be constructed for bulk operation.");
    }

    // Upload JSONL to Shopify staged storage
    const stagedTarget = await createStagedUpload(admin, `batch_${batchJob.id}.jsonl`);
    const stagedPath = await uploadJsonlToStagedTarget(stagedTarget, jsonlRows);

    // Trigger Bulk Operation
    const bulkOp = await runBulkMutation(admin, bulkMutation, stagedPath);

    // Save bulkOperationId to config so our webhook can match it when done
    await prisma.batchJob.update({
      where: { id: batchJob.id },
      data: {
        config: {
          changes,
          bulkOperationId: bulkOp.id,
        },
      },
    });

    return Response.json({
      mode: "BULK_OPERATION",
      batchJobId: batchJob.id,
      bulkOperationId: bulkOp.id,
      status: "RUNNING",
    });
  } catch (err) {
    await prisma.batchJob.update({
      where: { id: batchJob.id },
      data: {
        status: "FAILED",
        errorMessage: err.message,
        completedAt: new Date(),
      },
    });
    return Response.json({ error: err.message }, { status: 500 });
  }
};
