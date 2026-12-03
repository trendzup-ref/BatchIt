import { authenticate } from "../shopify.server";
import prisma from "../db.server";

/**
 * Live Job Polling Route (/api/jobs/:id)
 *
 * GET: Returns real-time status and progress of a batch job
 */
export const loader = async ({ request, params }) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const jobId = params.id;

  if (!jobId) {
    return Response.json({ error: "Job ID is required" }, { status: 400 });
  }

  // Fetch job ensuring it belongs to the authenticated store
  const job = await prisma.batchJob.findFirst({
    where: {
      id: jobId,
      shop,
    },
    include: {
      // Return counts and failed item summaries
      items: {
        where: { status: "FAILED" },
        select: {
          id: true,
          resourceId: true,
          resourceTitle: true,
          errorMessage: true,
        },
      },
    },
  });

  if (!job) {
    return Response.json({ error: "Job not found" }, { status: 404 });
  }

  // Calculate percentage completion
  const total = job.totalItems || 0;
  const processed = job.processedItems || 0;
  const progressPercent = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;

  return Response.json({
    id: job.id,
    name: job.name,
    jobType: job.jobType,
    status: job.status,
    totalItems: total,
    processedItems: processed,
    failedItems: job.failedItems,
    progressPercent,
    errorMessage: job.errorMessage,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    failedSummary: job.items, // List of failed items with error messages if any
  });
};
