/* eslint-disable no-undef */
import { useEffect } from "react";
import { useLoaderData, useFetcher, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate, PLAN_PRO, PLAN_PLUS } from "../shopify.server";
import prisma from "../db.server";
import { getStoreSubscription } from "../services/subscription.server";
import { PLANS, SUBSCRIPTION_TIERS } from "../services/plans";
import { CheckIcon, CloseIcon } from "../components/Icons";

export const loader = async ({ request }) => {
  const { billing, session } = await authenticate.admin(request);
  const shop = session.shop;

  // Sync active Shopify subscription on page load (e.g. right after approving test charge)
  try {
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
  } catch (err) {
    console.error("Failed to sync Shopify billing status:", err);
  }

  const { subscription, plan } = await getStoreSubscription(shop);

  return {
    shop,
    currentTier: subscription.tier,
    monthlyJobsCount: subscription.monthlyJobsCount,
    billingPeriodEnd: subscription.billingPeriodEnd
      ? new Date(subscription.billingPeriodEnd).toLocaleDateString()
      : null,
    plan,
  };
};

export default function PricingPage() {
  const { currentTier } = useLoaderData();
  const fetcher = useFetcher();
  const isSubmitting = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.data?.confirmationUrl) {
      window.open(fetcher.data.confirmationUrl, "_top");
    }
  }, [fetcher.data?.confirmationUrl]);

  const TIER_RANK = { FREE: 0, PRO: 1, PLUS: 2 };
  const currentRank = TIER_RANK[currentTier] ?? 0;

  const getTierActionLabel = (tierKey) => {
    const label = tierKey === "FREE" ? "Free" : tierKey === "PRO" ? "Pro" : "Plus";
    const rank = TIER_RANK[tierKey] ?? 0;
    if (rank < currentRank) return `Downgrade to ${label}`;
    return `Upgrade to ${label}`;
  };

  const tiers = [
    {
      key: "FREE",
      title: "Starter (Free)",
      tagline: "New stores testing the app",
      price: "$0",
      period: "forever",
      features: [
        "Up to 50 products per bulk edit",
        "5 bulk jobs per month",
        "Immediate / synchronous edits",
        "Basic fields (title, status, vendor, tags)",
        "Manual checkbox selection",
      ],
      notIncluded: [
        "No 1-Click Rollback / Undo",
        "No background bulk jobs",
        "No variant prices or metafield editing",
      ],
      action: getTierActionLabel("FREE"),
      isCurrent: currentTier === "FREE",
      isPopular: false,
    },
    {
      key: "PRO",
      title: "Growth (Pro)",
      tagline: "Active stores managing regular updates",
      price: "$17",
      period: "per month",
      features: [
        "Up to 2,500 products per bulk edit",
        "100 bulk jobs per month",
        "Asynchronous background jobs",
        "1-Click Undo for the last 7 days",
        "CSV & JSONL File Import",
        "Full fields (variant prices, compare-at, SKUs)",
        "Saved filter presets & formula rules",
      ],
      notIncluded: [
        "No scheduled bulk edits",
      ],
      action: getTierActionLabel("PRO"),
      isCurrent: currentTier === "PRO",
      isPopular: true,
    },
    {
      key: "PLUS",
      title: "Scale (Plus)",
      tagline: "Large catalogs and high-volume teams",
      price: "$105",
      period: "per month",
      features: [
        "Unlimited products per bulk edit",
        "Unlimited bulk jobs per month",
        "High-priority background queue",
        "Scheduled bulk edits (e.g. weekend flash sales)",
        "30-day job history & full rollback",
        "CSV / JSONL export of before/after values",
        "Advanced metafields (templates & append)",
        "Complex multi-condition & recurring rules",
      ],
      notIncluded: [],
      action: getTierActionLabel("PLUS"),
      isCurrent: currentTier === "PLUS",
      isPopular: false,
    },
  ];

  return (
    <s-page heading="Plans & Pricing">
      {/* Current Subscription Status Banner */}
      <s-section>
        {fetcher.data?.error && (
          <div style={{ marginBottom: "16px" }}>
            <s-banner tone="critical" heading="Billing Error">
              <s-paragraph>{fetcher.data.error}</s-paragraph>
            </s-banner>
          </div>
        )}

        <div
          style={{
            background: "#f0f7ff",
            border: "1px solid #b4dbff",
            borderRadius: "10px",
            padding: "16px 20px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "20px",
          }}
        >
          <div>
            <div style={{ fontSize: "15px", fontWeight: "600", color: "#005bd3" }}>
              Active Subscription: {PLANS[currentTier]?.name || currentTier}
            </div>
          </div>
          {currentTier !== "FREE" && (
            <fetcher.Form method="post" action="/api/billing">
              <input type="hidden" name="plan" value="FREE" />
              <input type="hidden" name="returnUrl" value="/app/pricing" />
              <s-button
                type="submit"
                variant="tertiary"
                {...(isSubmitting ? { disabled: true } : {})}
              >
                Downgrade to Free
              </s-button>
            </fetcher.Form>
          )}
        </div>
      </s-section>

      {/* 3-Column Plan Cards */}
      <s-section heading="Select the Right Plan for Your Store">
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
            gap: "24px",
            marginTop: "16px",
          }}
        >
          {tiers.map((tier) => (
            <div
              key={tier.key}
              style={{
                background: "#ffffff",
                border: tier.isCurrent
                  ? "2px solid #008060"
                  : tier.isPopular
                    ? "2px solid #005bd3"
                    : "1px solid #e1e3e5",
                borderRadius: "12px",
                padding: "28px 24px",
                display: "flex",
                flexDirection: "column",
                position: "relative",
                boxShadow: tier.isPopular
                  ? "0 8px 24px rgba(0,91,211,0.12)"
                  : "0 2px 8px rgba(0,0,0,0.04)",
              }}
            >
              {/* Top Badge */}
              {tier.isCurrent ? (
                <div
                  style={{
                    position: "absolute",
                    top: "-12px",
                    right: "20px",
                    background: "#008060",
                    color: "#ffffff",
                    fontSize: "11px",
                    fontWeight: "bold",
                    padding: "3px 10px",
                    borderRadius: "12px",
                    textTransform: "uppercase",
                  }}
                >
                  Current Plan
                </div>
              ) : tier.isPopular ? (
                <div
                  style={{
                    position: "absolute",
                    top: "-12px",
                    right: "20px",
                    background: "#005bd3",
                    color: "#ffffff",
                    fontSize: "11px",
                    fontWeight: "bold",
                    padding: "3px 10px",
                    borderRadius: "12px",
                    textTransform: "uppercase",
                  }}
                >
                  Most Popular
                </div>
              ) : null}

              {/* Title & Price */}
              <h3 style={{ margin: "0 0 6px 0", fontSize: "20px", color: "#202223" }}>
                {tier.title}
              </h3>
              <p style={{ margin: "0 0 16px 0", fontSize: "13px", color: "#6d7175", minHeight: "36px" }}>
                {tier.tagline}
              </p>

              <div style={{ marginBottom: "24px" }}>
                <span style={{ fontSize: "32px", fontWeight: "800", color: "#202223" }}>
                  {tier.price}
                </span>
                <span style={{ fontSize: "13px", color: "#6d7175", marginLeft: "6px" }}>
                  / {tier.period}
                </span>
              </div>

              {/* Features List */}
              <div style={{ flexGrow: 1, marginBottom: "28px" }}>
                <div style={{ fontSize: "12px", fontWeight: "700", textTransform: "uppercase", color: "#6d7175", marginBottom: "12px" }}>
                  Included Features
                </div>
                <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
                  {tier.features.map((feat, idx) => (
                    <li
                      key={idx}
                      style={{
                        fontSize: "13px",
                        color: "#202223",
                        display: "flex",
                        alignItems: "flex-start",
                        gap: "8px",
                        marginBottom: "10px",
                        lineHeight: "1.4",
                      }}
                    >
                      <span style={{ color: "#108043", display: "inline-flex", marginTop: "2px" }}>
                        <CheckIcon size={14} />
                      </span>
                      <span>{feat}</span>
                    </li>
                  ))}
                  {tier.notIncluded.map((feat, idx) => (
                    <li
                      key={`not-${idx}`}
                      style={{
                        fontSize: "13px",
                        color: "#8c9196",
                        display: "flex",
                        alignItems: "flex-start",
                        gap: "8px",
                        marginBottom: "8px",
                        lineHeight: "1.4",
                      }}
                    >
                      <span style={{ color: "#c9cccf", display: "inline-flex", marginTop: "2px" }}>
                        <CloseIcon size={14} />
                      </span>
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Action Button */}
              <div>
                {tier.isCurrent ? (
                  <s-button type="button" disabled style={{ width: "100%" }}>
                    Current Plan
                  </s-button>
                ) : (
                  <fetcher.Form method="post" action="/api/billing">
                    <input type="hidden" name="plan" value={tier.key} />
                    <input type="hidden" name="returnUrl" value="/app/pricing" />
                    <s-button
                      type="submit"
                      variant={tier.isPopular ? "primary" : "secondary"}
                      style={{ width: "100%" }}
                      {...(isSubmitting ? { disabled: true } : {})}
                    >
                      {isSubmitting ? "Redirecting..." : tier.action}
                    </s-button>
                  </fetcher.Form>
                )}
              </div>
            </div>
          ))}
        </div>
      </s-section>
    </s-page>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}
