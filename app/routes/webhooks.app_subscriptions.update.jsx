import { authenticate, PLAN_PRO, PLAN_PLUS } from "../shopify.server";
import prisma from "../db.server";
import { SUBSCRIPTION_TIERS } from "../services/plans";

/**
 * Shopify App Subscriptions Update Webhook Route (/webhooks/app_subscriptions/update)
 *
 * Triggered automatically by Shopify whenever:
 * - A merchant approves a new subscription
 * - A merchant cancels or pauses a subscription from their Shopify Admin settings
 * - A recurring payment fails or is frozen
 */
export const action = async ({ request }) => {
  const { shop, topic, payload } = await authenticate.webhook(request);

  console.log(`[Webhook] Received ${topic} for store: ${shop}`);
  console.log("[Webhook] Subscription update payload:", JSON.stringify(payload, null, 2));

  /**
   * Shopify payload structure for app_subscriptions/update:
   * {
   *   "app_subscription": {
   *     "admin_graphql_api_id": "gid://shopify/AppSubscription/12345678",
   *     "name": "BatchIt Pro" | "BatchIt Plus",
   *     "status": "ACTIVE" | "CANCELLED" | "DECLINED" | "EXPIRED" | "FROZEN",
   *     "current_period_end": "2026-12-28T00:00:00Z"
   *   }
   * }
   */
  const appSubscription = payload?.app_subscription;
  if (!appSubscription) {
    return new Response(null, { status: 200 });
  }

  const {
    admin_graphql_api_id: chargeId,
    name: planName,
    status,
    current_period_end: currentPeriodEnd,
  } = appSubscription;

  // Determine tier based on plan name and status
  let tier = SUBSCRIPTION_TIERS.FREE;
  const isActive = status === "ACTIVE";

  if (isActive) {
    if (planName === PLAN_PLUS) {
      tier = SUBSCRIPTION_TIERS.PLUS;
    } else if (planName === PLAN_PRO) {
      tier = SUBSCRIPTION_TIERS.PRO;
    }
  }

  try {
    await prisma.storeSubscription.upsert({
      where: { shop },
      update: {
        tier,
        active: isActive,
        chargeId: isActive ? chargeId : null,
        billingPeriodEnd: currentPeriodEnd ? new Date(currentPeriodEnd) : undefined,
      },
      create: {
        shop,
        tier,
        active: isActive,
        chargeId: isActive ? chargeId : null,
        monthlyJobsCount: 0,
        billingPeriodEnd: currentPeriodEnd ? new Date(currentPeriodEnd) : undefined,
      },
    });

    console.log(
      `[Webhook] Successfully updated subscription for ${shop}: Tier = ${tier}, Active = ${isActive}, Status = ${status}`
    );
  } catch (err) {
    console.error(`[Webhook] Failed to update subscription in database for ${shop}:`, err);
  }

  return new Response(null, { status: 200 });
};
