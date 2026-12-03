import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getStoreSubscription } from "../services/subscription.server";

/**
 * Route: /api/jobs/:id/export?format=csv|jsonl
 * Exports before/after audit records for a completed or historical batch job.
 * Gated by plan capability: Tier 3 (Plus) allows audit rollback export.
 */
export const loader = async ({ request, params }) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const jobId = params.id;

  if (!jobId) {
    return Response.json({ error: "Job ID is required" }, { status: 400 });
  }

  // Check store tier permissions
  const { plan } = await getStoreSubscription(shop);
  if (!plan.allowExportRollbackData) {
    return Response.json(
      {
        error: "Exporting before/after audit data is an exclusive feature of the Scale (Plus) plan.",
        code: "FEATURE_NOT_PERMITTED",
        requiredTier: "PLUS",
      },
      { status: 403 }
    );
  }

  // Fetch job and its items
  const job = await prisma.batchJob.findFirst({
    where: {
      id: jobId,
      shop,
    },
    include: {
      items: {
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!job) {
    return Response.json({ error: "Batch job not found" }, { status: 404 });
  }

  const url = new URL(request.url);
  const format = (url.searchParams.get("format") || "csv").toLowerCase();
  const safeJobName = (job.name || "batch-job").replace(/[^a-zA-Z0-9_-]/g, "_");

  // Format 1: JSONL (Newline Delimited JSON)
  if (format === "jsonl") {
    const lines = job.items.map((item) => {
      return JSON.stringify({
        jobId: job.id,
        jobName: job.name,
        jobType: job.jobType,
        resourceId: item.resourceId,
        resourceTitle: item.resourceTitle,
        status: item.status,
        errorMessage: item.errorMessage,
        previousState: item.previousState,
        newState: item.newState,
        createdAt: item.createdAt.toISOString(),
      });
    });

    const body = lines.join("\n") + "\n";
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeJobName}_audit_${job.id.slice(0, 8)}.jsonl"`,
        "Cache-Control": "no-store",
      },
    });
  }

  // Format 2: CSV (RFC 4180 with standard escaping)
  const headers = [
    "Product ID",
    "Product Title",
    "Job Status",
    "Error Message",
    "Before: Status",
    "After: Status",
    "Before: Tags",
    "After: Tags",
    "Before: Price",
    "After: Price",
    "Timestamp",
  ];

  const escapeCsv = (val) => {
    if (val === null || val === undefined) return '""';
    const str = String(val);
    return `"${str.replace(/"/g, '""')}"`;
  };

  const rows = [headers.map(escapeCsv).join(",")];

  for (const item of job.items) {
    const before = item.previousState || {};
    const after = item.newState || {};

    const beforePrice =
      before.variants?.[0]?.price ?? before.variants?.nodes?.[0]?.price ?? "";
    const afterPrice =
      after.price ?? after.variants?.[0]?.price ?? after.variants?.nodes?.[0]?.price ?? "";

    const beforeTags = Array.isArray(before.tags) ? before.tags.join("; ") : before.tags || "";
    const afterTags = Array.isArray(after.tags)
      ? after.tags.join("; ")
      : Array.isArray(after.tagsToAdd)
        ? after.tagsToAdd.join("; ")
        : after.tags || "";

    const row = [
      escapeCsv(item.resourceId),
      escapeCsv(item.resourceTitle || before.title || after.title || ""),
      escapeCsv(item.status),
      escapeCsv(item.errorMessage || ""),
      escapeCsv(before.status || ""),
      escapeCsv(after.status || ""),
      escapeCsv(beforeTags),
      escapeCsv(afterTags),
      escapeCsv(beforePrice),
      escapeCsv(afterPrice),
      escapeCsv(item.createdAt.toISOString()),
    ];

    rows.push(row.join(","));
  }

  const csvBody = rows.join("\r\n");

  return new Response(csvBody, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeJobName}_audit_${job.id.slice(0, 8)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
};
