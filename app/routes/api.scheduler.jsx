/* eslint-disable no-undef */
import { authenticate } from "../shopify.server";
import { processDueScheduledJobs, runGlobalScheduler } from "../services/scheduler.server";
import { processDueRecurringRules } from "../services/automation.server";

/**
 * Route: /api/scheduler
 * - With `Authorization: Bearer <CRON_SECRET>` (when CRON_SECRET env var is set):
 *   runs `runGlobalScheduler()` across all stores (for external cron jobs).
 * - Otherwise: authenticates the Shopify admin session and runs due scheduled jobs,
 *   auto-reverts, and recurring automation rules for that store.
 */
async function handleSchedulerRequest(request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization") || "";

  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    const globalResult = await runGlobalScheduler();
    return Response.json({
      success: true,
      mode: "GLOBAL_CRON",
      timestamp: new Date().toISOString(),
      ...globalResult,
    });
  }

  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const jobResult = await processDueScheduledJobs(admin, shop);
  const ruleResult = await processDueRecurringRules(admin, shop);

  return Response.json({
    success: true,
    mode: "STORE",
    timestamp: new Date().toISOString(),
    ...jobResult,
    ...ruleResult,
  });
}

export const loader = async ({ request }) => {
  return handleSchedulerRequest(request);
};

export const action = async ({ request }) => {
  return handleSchedulerRequest(request);
};
