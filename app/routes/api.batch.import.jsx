import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { parseCSV, parseJSONL, normalizeImportedItem } from "../services/fileParser.server";
import { getProductsByIds } from "../services/products.server";
import { processSmallBatch } from "../services/smallBatch.server";
import {
  createStagedUpload,
  uploadJsonlToStagedTarget,
  runBulkMutation,
} from "../services/bigBatch.server";
import { buildBulkOperationPayload } from "../services/batchBuilder.server";
import { validateJobAgainstPlan } from "../services/plans";
import {
  getStoreSubscription,
  incrementJobQuota,
} from "../services/subscription.server";

const SMALL_BATCH_THRESHOLD = 50;

/**
 * Route: /api/batch/import
 * Accepts multipart/form-data with file or JSON body with fileContent and fileType ('csv' | 'jsonl')
 */
export const action = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  // --- GATEKEEPER CHECK: Ensure Merchant's Plan Allows Importing ---
  const { subscription, plan } = await getStoreSubscription(shop);

  if (!plan.allowImportFile) {
    return Response.json(
      {
        error: "Importing CSV or JSONL files requires the Growth (Pro) plan or higher.",
        code: "FEATURE_NOT_PERMITTED",
        requiredTier: "PRO",
        currentTier: subscription.tier,
      },
      { status: 403 }
    );
  }

  // Parse payload (accepts JSON with file content or multipart form)
  let fileContent = "";
  let fileType = "csv";
  let fileName = "file-import";

  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!file) {
      return Response.json({ error: "No file provided in form" }, { status: 400 });
    }
    fileName = typeof file === "object" ? file.name : "uploaded-file";
    fileContent = await file.text();
    if (fileName.endsWith(".jsonl") || fileName.endsWith(".json")) {
      fileType = "jsonl";
    }
  } else {
    try {
      const json = await request.json();
      fileContent = json.fileContent || "";
      fileType = json.fileType || "csv";
      fileName = json.fileName || "imported-file";
    } catch {
      return Response.json({ error: "Invalid request payload" }, { status: 400 });
    }
  }

  if (!fileContent.trim()) {
    return Response.json({ error: "Uploaded file is empty" }, { status: 400 });
  }

  // Parse raw rows based on format
  const rawRows = fileType === "jsonl" ? parseJSONL(fileContent) : parseCSV(fileContent);

  if (!rawRows || rawRows.length === 0) {
    return Response.json(
      { error: "No valid rows or records could be parsed from the file." },
      { status: 400 }
    );
  }

  // Normalize each item into valid product updates
  const items = rawRows.map(normalizeImportedItem).filter(Boolean);

  if (items.length === 0) {
    return Response.json(
      {
        error:
          "No valid product records found. Please ensure your file includes an 'id' or 'product_id' column.",
      },
      { status: 400 }
    );
  }

  const productIds = items.map((i) => i.id);

  // Check plan constraints
  const validation = validateJobAgainstPlan(
    subscription.tier,
    subscription.monthlyJobsCount,
    items.length,
    ["title", "status", "tags", "variant_prices"]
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

  // Fetch current snapshots for audit & 1-click rollback
  let currentProducts = [];
  try {
    currentProducts = await getProductsByIds(admin, productIds);
  } catch (err) {
    console.error("Failed to snapshot products for import:", err);
  }

  const snapshotMap = new Map();
  for (const prod of currentProducts) {
    snapshotMap.set(prod.id, prod);
  }

  // Create BatchJob in database
  const batchJob = await prisma.batchJob.create({
    data: {
      shop,
      name: `Import: ${fileName}`,
      jobType: "CUSTOM",
      status: "RUNNING",
      totalItems: items.length,
      processedItems: 0,
      startedAt: new Date(),
      config: {
        fileName,
        fileType,
        totalParsed: items.length,
      },
      items: {
        create: items.map((item) => {
          const original = snapshotMap.get(item.id) || null;
          return {
            resourceId: item.id,
            resourceType: "Product",
            resourceTitle: original?.title || item.title || "Unknown",
            status: "PENDING",
            previousState: original
              ? {
                  title: original.title,
                  vendor: original.vendor,
                  tags: original.tags,
                  status: original.status,
                  variants: original.variants?.nodes || [],
                }
              : null,
            newState: item,
          };
        }),
      },
    },
    include: { items: true },
  });

  // Increment monthly quota
  await incrementJobQuota(shop);

  // Build productUpdate inputs and optional variant price inputs
  const productMutationInputs = items.map((item) => {
    const input = { id: item.id };
    if (item.status) input.status = item.status;
    if (item.title) input.title = item.title;
    if (item.vendor) input.vendor = item.vendor;
    if (item.tags) input.tags = item.tags;
    return input;
  });

  const priceMutationInputs = items
    .map((item) => {
      if (item.price === undefined && item.compareAtPrice === undefined) return null;
      const original = snapshotMap.get(item.id);
      const variants = original?.variants?.nodes || [];
      if (variants.length === 0) return null;

      return {
        productId: item.id,
        variants: variants.map((v) => ({
          id: v.id,
          ...(item.price !== undefined ? { price: Number(item.price).toFixed(2) } : {}),
          ...(item.compareAtPrice !== undefined
            ? { compareAtPrice: Number(item.compareAtPrice).toFixed(2) }
            : {}),
        })),
      };
    })
    .filter(Boolean);

  // If small batch: process synchronously
  if (items.length <= SMALL_BATCH_THRESHOLD) {
    try {
      const productResults = await processSmallBatch(admin, productMutationInputs);
      if (priceMutationInputs.length > 0) {
        await processSmallBatch(admin, priceMutationInputs);
      }

      for (const jobItem of batchJob.items) {
        const failedItem = productResults.failed.find((f) => f.id === jobItem.resourceId);
        await prisma.batchJobItem.update({
          where: { id: jobItem.id },
          data: {
            status: failedItem ? "FAILED" : "SUCCESS",
            errorMessage: failedItem ? failedItem.error : null,
            processedAt: new Date(),
          },
        });
      }

      await prisma.batchJob.update({
        where: { id: batchJob.id },
        data: {
          status: productResults.failed.length === items.length ? "FAILED" : "COMPLETED",
          processedItems: productResults.successful.length,
          failedItems: productResults.failed.length,
          completedAt: new Date(),
        },
      });

      return Response.json({
        success: true,
        batchJob: {
          id: batchJob.id,
          status: productResults.failed.length === items.length ? "FAILED" : "COMPLETED",
          totalItems: items.length,
          processedItems: productResults.successful.length,
        },
        jobId: batchJob.id,
        status: "COMPLETED",
        totalItems: items.length,
        processedItems: productResults.successful.length,
      });
    } catch (err) {
      console.error("Failed to process synchronous import:", err);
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

  // Large batch (> 50 items): use Shopify Bulk Operations with staged upload
  try {
    const { bulkMutation, jsonlRows } = buildBulkOperationPayload(productMutationInputs);

    const stagedTarget = await createStagedUpload(admin, `import_${batchJob.id}.jsonl`);
    const stagedPath = await uploadJsonlToStagedTarget(stagedTarget, jsonlRows);

    const bulkOp = await runBulkMutation(admin, bulkMutation, stagedPath);

    await prisma.batchJob.update({
      where: { id: batchJob.id },
      data: {
        status: "RUNNING",
        config: {
          fileName,
          fileType,
          totalParsed: items.length,
          bulkOperationId: bulkOp.id,
        },
      },
    });

    return Response.json({
      success: true,
      batchJobId: batchJob.id,
      jobId: batchJob.id,
      bulkOperationId: bulkOp.id,
      status: "RUNNING",
      totalItems: items.length,
    });
  } catch (err) {
    console.error("Failed to launch bulk import operation:", err);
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
