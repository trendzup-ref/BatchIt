import prisma from "../db.server";
import { unauthenticated } from "../shopify.server";
import { getProductsByIds } from "./products.server";
import { processSmallBatch } from "./smallBatch.server";
import {
  createStagedUpload,
  uploadJsonlToStagedTarget,
  runBulkMutation,
} from "./bigBatch.server";
import { buildMutationInputs, buildBulkOperationPayload } from "./batchBuilder.server";
import { incrementJobQuota } from "./subscription.server";
import { processDueRecurringRules } from "./automation.server";

const SMALL_BATCH_THRESHOLD = 50;

/**
 * Service to execute scheduled batch jobs and automatic reverts (e.g. flash sales).
 * Can be triggered on interval, page load, or external webhook / cron.
 */

/**
 * Checks for and runs any pending scheduled jobs whose scheduledAt <= now
 *
 * @param {object} admin - Shopify Admin GraphQL client
 * @param {string} shop - Domain of the store
 */
export async function processDueScheduledJobs(admin, shop) {
  const now = new Date();

  // Find due scheduled jobs
  const dueJobs = await prisma.batchJob.findMany({
    where: {
      shop,
      status: "SCHEDULED",
      scheduledAt: {
        lte: now,
      },
    },
    include: {
      items: true,
    },
    take: 5,
  });

  const executed = [];

  for (const job of dueJobs) {
    try {
      await prisma.batchJob.update({
        where: { id: job.id },
        data: {
          status: "RUNNING",
          startedAt: now,
        },
      });

      const config = job.config || {};
      const productIds = config.productIds || [];
      const changes = config.changes || {};

      if (productIds.length > 0) {
        const currentProducts = await getProductsByIds(admin, productIds);
        const mutationInputs = buildMutationInputs(productIds, currentProducts, changes, job.jobType);

        await incrementJobQuota(shop);

        if (productIds.length <= SMALL_BATCH_THRESHOLD) {
          const results = await processSmallBatch(admin, mutationInputs);

          for (const item of job.items) {
            const failedItem = results.failed.find((f) => f.id === item.resourceId);
            const appliedInput = mutationInputs.find((m) => (m.id || m.productId) === item.resourceId);
            await prisma.batchJobItem.update({
              where: { id: item.id },
              data: {
                status: failedItem ? "FAILED" : "SUCCESS",
                errorMessage: failedItem ? failedItem.error : null,
                processedAt: new Date(),
                newState: appliedInput || undefined,
              },
            });
          }

          await prisma.batchJob.update({
            where: { id: job.id },
            data: {
              status: results.failed.length === productIds.length ? "FAILED" : "COMPLETED",
              processedItems: results.successful.length,
              failedItems: results.failed.length,
              completedAt: new Date(),
            },
          });

          executed.push({ id: job.id, name: job.name, status: "COMPLETED" });
        } else {
          const { bulkMutation, jsonlRows } = buildBulkOperationPayload(mutationInputs);
          const stagedTarget = await createStagedUpload(admin, `scheduled_${job.id}.jsonl`);
          const stagedPath = await uploadJsonlToStagedTarget(stagedTarget, jsonlRows);
          const bulkOp = await runBulkMutation(admin, bulkMutation, stagedPath);

          await prisma.batchJob.update({
            where: { id: job.id },
            data: {
              config: {
                ...config,
                bulkOperationId: bulkOp.id,
              },
            },
          });

          executed.push({ id: job.id, name: job.name, status: "RUNNING", bulkOperationId: bulkOp.id });
        }
      } else {
        await prisma.batchJob.update({
          where: { id: job.id },
          data: {
            status: "COMPLETED",
            completedAt: new Date(),
          },
        });
        executed.push({ id: job.id, name: job.name, status: "COMPLETED" });
      }
    } catch (err) {
      console.error(`[scheduler] Failed to run scheduled job ${job.id}:`, err);
      await prisma.batchJob.update({
        where: { id: job.id },
        data: {
          status: "FAILED",
          errorMessage: err.message,
          completedAt: new Date(),
        },
      });
      executed.push({ id: job.id, name: job.name, status: "FAILED", error: err.message });
    }
  }

  // Find due auto-revert jobs (e.g. Flash sale ended -> restore original prices)
  const dueReverts = await prisma.batchJob.findMany({
    where: {
      shop,
      status: "COMPLETED",
      autoRevertAt: {
        lte: now,
      },
      revertedAt: null,
    },
    include: {
      items: true,
    },
    take: 5,
  });

  const reverted = [];

  for (const job of dueReverts) {
    try {
      const revertInputs = [];

      for (const item of job.items) {
        const snapshot = item.previousState || {};
        const productId = item.resourceId;
        if (!productId) continue;

        const isVariantJob =
          job.jobType === "PRICE_UPDATE" ||
          Boolean(job.config?.changes?.priceAdjustment) ||
          Boolean(job.config?.changes?.compareAtPriceAdjustment) ||
          Boolean(job.config?.changes?.skuAdjustment);

        if (
          (job.jobType === "METAFIELD_UPDATE" || Boolean(job.config?.changes?.metafieldUpdate)) &&
          snapshot.metafield?.namespace &&
          snapshot.metafield?.key
        ) {
          if (snapshot.metafield.exists) {
            revertInputs.push({
              productId,
              metafieldSet: {
                ownerId: productId,
                namespace: snapshot.metafield.namespace,
                key: snapshot.metafield.key,
                type: snapshot.metafield.type || "single_line_text_field",
                value: String(snapshot.metafield.value ?? ""),
              },
            });
          } else {
            revertInputs.push({
              productId,
              metafieldDelete: {
                ownerId: productId,
                namespace: snapshot.metafield.namespace,
                key: snapshot.metafield.key,
              },
            });
          }
        } else if (
          (job.jobType === "INVENTORY_UPDATE" || Boolean(job.config?.changes?.inventoryAdjustment)) &&
          snapshot.inventory?.locationId &&
          Array.isArray(snapshot.inventory.quantities)
        ) {
          revertInputs.push({
            productId,
            inventoryUpdate: {
              locationId: snapshot.inventory.locationId,
              mode: "SET",
              quantities: snapshot.inventory.quantities,
            },
          });
        } else if (isVariantJob && Array.isArray(snapshot.variants) && snapshot.variants.length > 0) {
          const isSkuJob = Boolean(job.config?.changes?.skuAdjustment);
          revertInputs.push({
            productId,
            variants: snapshot.variants.map((v) =>
              isSkuJob
                ? { id: v.id, inventoryItem: { sku: v.sku ?? "" } }
                : { id: v.id, price: v.price, compareAtPrice: v.compareAtPrice ?? null }
            ),
          });
        } else {
          const input = { id: productId };
          if (snapshot.status) input.status = snapshot.status;
          if (snapshot.title) input.title = snapshot.title;
          if (snapshot.vendor) input.vendor = snapshot.vendor;
          if (snapshot.tags) input.tags = snapshot.tags;
          revertInputs.push(input);
        }
      }

      if (revertInputs.length > 0) {
        if (revertInputs.length <= SMALL_BATCH_THRESHOLD) {
          await processSmallBatch(admin, revertInputs);
        } else {
          const { bulkMutation, jsonlRows } = buildBulkOperationPayload(revertInputs);
          const stagedTarget = await createStagedUpload(admin, `autorevert_${job.id}.jsonl`);
          const stagedPath = await uploadJsonlToStagedTarget(stagedTarget, jsonlRows);
          await runBulkMutation(admin, bulkMutation, stagedPath);
        }
      }

      await prisma.batchJob.update({
        where: { id: job.id },
        data: {
          revertedAt: new Date(),
        },
      });

      // Log revert in database history
      await prisma.batchJob.create({
        data: {
          shop,
          name: `Auto-Revert: ${job.name} (Flash Sale Ended)`,
          jobType: job.jobType,
          status: "COMPLETED",
          totalItems: job.items.length,
          processedItems: job.items.length,
          completedAt: new Date(),
        },
      });

      reverted.push({ id: job.id, name: job.name, status: "REVERTED" });
    } catch (err) {
      console.error(`[scheduler] Failed to auto-revert job ${job.id}:`, err);
    }
  }

  return { executed, reverted };
}

/**
 * Global background scheduler across all stores with due scheduled jobs,
 * flash-sale auto-reverts, or due recurring automation rules.
 */
export async function runGlobalScheduler() {
  const now = new Date();

  const [scheduledShops, revertShops, recurringShops] = await Promise.all([
    prisma.batchJob.findMany({
      where: { status: "SCHEDULED", scheduledAt: { lte: now } },
      select: { shop: true },
      distinct: ["shop"],
    }),
    prisma.batchJob.findMany({
      where: { status: "COMPLETED", autoRevertAt: { lte: now }, revertedAt: null },
      select: { shop: true },
      distinct: ["shop"],
    }),
    prisma.automationRule.findMany({
      where: {
        enabled: true,
        trigger: "RECURRING",
        OR: [{ nextRunAt: { lte: now } }, { nextRunAt: null }],
      },
      select: { shop: true },
      distinct: ["shop"],
    }),
  ]);

  const shops = Array.from(
    new Set([
      ...scheduledShops.map((s) => s.shop),
      ...revertShops.map((s) => s.shop),
      ...recurringShops.map((s) => s.shop),
    ])
  );

  const summary = [];

  for (const shop of shops) {
    try {
      const { admin } = await unauthenticated.admin(shop);
      const jobRes = await processDueScheduledJobs(admin, shop);
      const ruleRes = await processDueRecurringRules(admin, shop);
      summary.push({ shop, ...jobRes, ...ruleRes });
    } catch (err) {
      console.error(`[scheduler] Global run failed for ${shop}:`, err);
      summary.push({ shop, error: err.message });
    }
  }

  return { shopsProcessed: shops.length, summary };
}
