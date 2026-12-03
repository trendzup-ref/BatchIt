import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const action = async ({ request }) => {
  const { shop, topic, payload } = await authenticate.webhook(request);

  console.log(`[Webhook] Received ${topic} for shop: ${shop}`);
  console.log("[Webhook] Bulk operation payload:", JSON.stringify(payload, null, 2));

  /**
   * Shopify payload structure for bulk_operations/finish:
   * {
   *   admin_graphql_api_id: "gid://shopify/BulkOperation/123456789",
   *   completed_at: "2026-11-27T10:00:00Z",
   *   created_at: "2026-11-27T09:55:00Z",
   *   status: "completed" | "failed" | "canceled",
   *   error_code: null | string,
   *   type: "mutation" | "query",
   *   object_count: "150",
   *   url: "https://storage.googleapis.com/.../result.jsonl", // Results / UserErrors
   *   partial_data_url: null
   * }
   */
  const {
    admin_graphql_api_id: bulkOperationId,
    status,
    error_code: errorCode,
    object_count: objectCountStr,
    url: resultFileUrl,
    completed_at: completedAt,
  } = payload;

  const totalProcessed = parseInt(objectCountStr || "0", 10);

  // Map Shopify status to Prisma JobStatus enum
  let jobStatus = "COMPLETED";
  if (status === "failed") jobStatus = "FAILED";
  else if (status === "canceled") jobStatus = "CANCELLED";

  try {
    // 1. Find matching BatchJob in Prisma (by stored bulkOperationId in config)
    const matchingJob = await prisma.batchJob.findFirst({
      where: {
        shop,
        status: "RUNNING",
        config: {
          path: ["bulkOperationId"],
          equals: bulkOperationId,
        },
      },
      include: {
        items: {
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (matchingJob) {
      let failedCount = 0;
      let successCount = totalProcessed;

      // 2. Parse result JSONL file to log individual item failures/successes
      if (resultFileUrl && jobStatus === "COMPLETED") {
        try {
          const res = await fetch(resultFileUrl);
          if (res.ok) {
            const text = await res.text();
            const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
            let parsedSuccess = 0;
            let parsedFailed = 0;

            for (let idx = 0; idx < lines.length; idx++) {
              try {
                const row = JSON.parse(lines[idx]);
                const data = row.data || {};
                const mutationResult =
                  data.productUpdate ||
                  data.productVariantsBulkUpdate ||
                  data.inventorySetQuantities ||
                  data.inventoryAdjustQuantities ||
                  data.metafieldsSet ||
                  data.metafieldsDelete ||
                  Object.values(data)[0];

                const userErrors = mutationResult?.userErrors || [];
                const returnedProductId = mutationResult?.product?.id;
                const lineNum = typeof row.__lineNumber === "number" ? row.__lineNumber : idx;

                const targetItem =
                  (returnedProductId &&
                    matchingJob.items.find((i) => i.resourceId === returnedProductId)) ||
                  matchingJob.items[lineNum];

                const hasErrors = userErrors.length > 0;
                if (hasErrors) {
                  parsedFailed++;
                } else {
                  parsedSuccess++;
                }

                if (targetItem) {
                  await prisma.batchJobItem.update({
                    where: { id: targetItem.id },
                    data: {
                      status: hasErrors ? "FAILED" : "SUCCESS",
                      errorMessage: hasErrors
                        ? userErrors.map((e) => e.message).join(", ")
                        : null,
                      processedAt: new Date(),
                    },
                  });
                }
              } catch (lineErr) {
                console.warn("[Webhook] Failed to parse result JSONL line:", lineErr.message);
              }
            }

            if (lines.length > 0) {
              successCount = parsedSuccess;
              failedCount = parsedFailed;
            }
          }
        } catch (fetchErr) {
          console.error("[Webhook] Failed to download bulk resultFileUrl:", fetchErr);
        }
      }

      await prisma.batchJob.update({
        where: { id: matchingJob.id },
        data: {
          status:
            jobStatus === "COMPLETED" && failedCount > 0 && successCount === 0
              ? "FAILED"
              : jobStatus,
          processedItems: successCount,
          failedItems: failedCount,
          errorMessage: errorCode || null,
          completedAt: completedAt ? new Date(completedAt) : new Date(),
          config: {
            ...(typeof matchingJob.config === "object" ? matchingJob.config : {}),
            resultFileUrl: resultFileUrl || null,
          },
        },
      });
      console.log(`[Webhook] Successfully updated BatchJob: ${matchingJob.id}`);
    } else {
      console.log(`[Webhook] No active BatchJob found for operation ${bulkOperationId}`);
    }
  } catch (err) {
    console.error("[Webhook] Error updating batch job state in database:", err);
  }

  return new Response(null, { status: 200 });
};
