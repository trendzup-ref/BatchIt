/* eslint-disable no-undef */
import { redirect } from "react-router";
import { authenticate, PLAN_PRO, PLAN_PLUS } from "../shopify.server";
import prisma from "../db.server";
import { SUBSCRIPTION_TIERS } from "../services/plans";
import { getStoreSubscription } from "../services/subscription.server";


export const loader = async ({ request }) => {
  const { billing, session } = await authenticate.admin(request);
  const shop = session.shop;

  // Query active subscription from Shopify
  const { hasActivePayment, appSubscriptions } = await billing.check({
    plans: [PLAN_PRO, PLAN_PLUS],
    isTest: process.env.NODE_ENV !== "production",
  });

  const activeSub = appSubscriptions?.[0];

  let detectedTier = SUBSCRIPTION_TIERS.FREE;
  if (hasActivePayment && activeSub) {
    if (activeSub.name === PLAN_PLUS) {
      detectedTier = SUBSCRIPTION_TIERS.PLUS;
    } else if (activeSub.name === PLAN_PRO) {
      detectedTier = SUBSCRIPTION_TIERS.PRO;
    }
  }

  // Synchronize with database
  await prisma.storeSubscription.upsert({
    where: { shop },
    update: {
      tier: detectedTier,
      active: true,
      chargeId: activeSub?.id || null,
    },
    create: {
      shop,
      tier: detectedTier,
      active: true,
      chargeId: activeSub?.id || null,
      monthlyJobsCount: 0,
    },
  });

  const { subscription, plan } = await getStoreSubscription(shop);

  return Response.json({
    shop,
    tier: subscription.tier,
    plan,
    hasActivePayment,
    shopifySubscription: activeSub || null,
  });
};

export const action = async ({ request }) => {
  const { billing, session } = await authenticate.admin(request);
  const shop = session.shop;

  const formData = await request.formData();
  const targetPlan = formData.get("plan"); // "PRO" | "PLUS" | "FREE"

  // Redirect back directly into the embedded Shopify Admin app after billing approval
  const requestUrl = new URL(request.url);
  const appOrigin = process.env.SHOPIFY_APP_URL || requestUrl.origin;
  const rawReturnPath = String(formData.get("returnUrl") || "/app/pricing");
  const shopSlug = shop.replace(/\.myshopify\.com$/i, "");
  const returnUrl = process.env.SHOPIFY_API_KEY
    ? `https://admin.shopify.com/store/${shopSlug}/apps/${process.env.SHOPIFY_API_KEY}${rawReturnPath.startsWith("/") ? rawReturnPath : `/${rawReturnPath}`}`
    : new URL(rawReturnPath, appOrigin).toString();

  // --- 1. Downgrade to FREE (Cancel existing active plan) ---
  if (targetPlan === "FREE") {
    const { appSubscriptions } = await billing.check({
      plans: [PLAN_PRO, PLAN_PLUS],
      isTest: process.env.NODE_ENV !== "production",
    });

    const activeSub = appSubscriptions?.[0];
    if (activeSub) {
      await billing.cancel({
        subscriptionId: activeSub.id,
        isTest: process.env.NODE_ENV !== "production",
        prorate: true,
      });
    }

    // Update database to FREE
    await prisma.storeSubscription.update({
      where: { shop },
      data: {
        tier: SUBSCRIPTION_TIERS.FREE,
        chargeId: null,
      },
    });

    return redirect(returnUrl);
  }

  // --- 2. Upgrade to PRO or PLUS ---
  let planName;
  if (targetPlan === "PRO") {
    planName = PLAN_PRO;
  } else if (targetPlan === "PLUS") {
    planName = PLAN_PLUS;
  } else {
    return Response.json({ error: "Invalid plan specified" }, { status: 400 });
  }

  try {
    return await billing.request({
      plan: planName,
      isTest: process.env.NODE_ENV !== "production",
      returnUrl,
    });
  } catch (err) {

    if (err instanceof Response) {
      const confirmationUrl =
        err.headers.get("X-Shopify-API-Request-Failure-Reauthorize-Url") ||
        err.headers.get("Location");
      if (confirmationUrl) {
        return Response.json({ confirmationUrl });
      }
      throw err;
    }
    console.error("Shopify billing.request error:", err);
    if (err.errorData) {
      console.error("Shopify billing errorData:", JSON.stringify(err.errorData, null, 2));
    }
    const detailText = Array.isArray(err.errorData)
      ? err.errorData.map((e) => e?.message || JSON.stringify(e)).join("; ")
      : err.errorData
        ? JSON.stringify(err.errorData)
        : "";
    return Response.json(
      {
        error: detailText ? `${err.message}: ${detailText}` : err.message,
        details: err.errorData || null,
      },
      { status: 400 }
    );
  }
};
