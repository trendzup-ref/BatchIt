import { useLoaderData, useRouteError, Link } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getStoreSubscription } from "../services/subscription.server";
import { getProductsCount } from "../services/products.server";
import {
  ChartBarIcon,
  ClockIcon,
  BoltIcon,
  RocketIcon,
  PlayIcon,
  DocumentIcon,
} from "../components/Icons";

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const { subscription, plan } = await getStoreSubscription(shop);

  let totalProducts = 0;
  try {
    totalProducts = await getProductsCount(admin, null);
  } catch {
    totalProducts = 0;
  }

  const [
    totalJobs,
    completedJobs,
    failedJobs,
    rolledBackJobs,
    scheduledJobsCount,
    runningJobsCount,
    itemsAggregate,
    recentJobs,
    upcomingScheduled,
    totalRules,
    activeRules,
    rulesExecAggregate,
    savedPresetsCount,
  ] = await Promise.all([
    prisma.batchJob.count({ where: { shop } }),
    prisma.batchJob.count({ where: { shop, status: "COMPLETED" } }),
    prisma.batchJob.count({ where: { shop, status: "FAILED" } }),
    prisma.batchJob.count({ where: { shop, status: "ROLLED_BACK" } }),
    prisma.batchJob.count({ where: { shop, status: "SCHEDULED" } }),
    prisma.batchJob.count({ where: { shop, status: "RUNNING" } }),
    prisma.batchJob.aggregate({
      where: { shop },
      _sum: { processedItems: true },
    }),
    prisma.batchJob.findMany({
      where: { shop },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: {
        id: true,
        name: true,
        jobType: true,
        status: true,
        totalItems: true,
        processedItems: true,
        failedItems: true,
        createdAt: true,
      },
    }),
    prisma.batchJob.findMany({
      where: { shop, status: "SCHEDULED" },
      orderBy: { scheduledAt: "asc" },
      take: 5,
      select: {
        id: true,
        name: true,
        totalItems: true,
        scheduledAt: true,
        autoRevertAt: true,
      },
    }),
    prisma.automationRule.count({ where: { shop } }).catch(() => 0),
    prisma.automationRule.count({ where: { shop, enabled: true } }).catch(() => 0),
    prisma.automationRule
      .aggregate({
        where: { shop },
        _sum: { executionsCount: true },
      })
      .catch(() => ({ _sum: { executionsCount: 0 } })),
    prisma.savedFilterPreset.count({ where: { shop } }).catch(() => 0),
  ]);

  return {
    shop,
    totalProducts,
    subscription: {
      tier: subscription.tier,
      monthlyJobsCount: subscription.monthlyJobsCount,
    },
    plan: {
      name: plan.name,
      shortName: plan.shortName,
      monthlyJobsLimit: plan.monthlyJobsLimit === Infinity ? null : plan.monthlyJobsLimit,
      batchSizeLimit: plan.batchSizeLimit === Infinity ? null : plan.batchSizeLimit,
    },
    stats: {
      totalJobs,
      completedJobs,
      failedJobs,
      rolledBackJobs,
      scheduledJobsCount,
      runningJobsCount,
      totalItemsProcessed: itemsAggregate?._sum?.processedItems || 0,
      totalRules,
      activeRules,
      totalRuleExecutions: rulesExecAggregate?._sum?.executionsCount || 0,
      savedPresetsCount,
    },
    recentJobs: recentJobs.map((j) => ({
      ...j,
      createdAt: j.createdAt.toISOString(),
    })),
    upcomingScheduled: upcomingScheduled.map((j) => ({
      ...j,
      scheduledAt: j.scheduledAt ? j.scheduledAt.toISOString() : null,
      autoRevertAt: j.autoRevertAt ? j.autoRevertAt.toISOString() : null,
    })),
  };
};

function getStatusColor(status) {
  if (status === "COMPLETED") return { bg: "#cbe8d2", text: "#108043" };
  if (status === "FAILED") return { bg: "#fed3d1", text: "#bf0711" };
  if (status === "ROLLED_BACK") return { bg: "#e4e5e7", text: "#5c5f62" };
  if (status === "SCHEDULED") return { bg: "#eef2ff", text: "#4f46e5" };
  return { bg: "#e0f0ff", text: "#005bd3" };
}

export default function DashboardPage() {
  const { totalProducts, subscription, plan, stats, recentJobs, upcomingScheduled } =
    useLoaderData();

  const quotaLimit = plan.monthlyJobsLimit;
  const quotaPercent =
    quotaLimit && quotaLimit > 0
      ? Math.min(100, Math.round((subscription.monthlyJobsCount / quotaLimit) * 100))
      : 0;

  return (
    <s-page heading="BatchIt Dashboard">
      {/* Top Welcome & Quick Actions */}
      <s-section>
        <div
          style={{
            background: "#ffffff",
            border: "1px solid #e1e3e5",
            borderRadius: "10px",
            padding: "18px 20px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "14px",
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "4px" }}>
              <span style={{ fontSize: "16px", fontWeight: "700", color: "#202223" }}>
                Catalog Operations Overview
              </span>
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                  padding: "2px 10px",
                  borderRadius: "12px",
                  fontSize: "12px",
                  fontWeight: "600",
                  background:
                    subscription.tier === "PLUS"
                      ? "#eef2ff"
                      : subscription.tier === "PRO"
                        ? "#e0f0ff"
                        : "#f1f2f3",
                  color:
                    subscription.tier === "PLUS"
                      ? "#4f46e5"
                      : subscription.tier === "PRO"
                        ? "#005bd3"
                        : "#5c5f62",
                }}
              >
                {subscription.tier === "PLUS" ? (
                  <RocketIcon size={12} />
                ) : subscription.tier === "PRO" ? (
                  <BoltIcon size={12} />
                ) : null}
                {plan.shortName} Plan
              </span>
            </div>
            <div style={{ fontSize: "13px", color: "#6d7175" }}>
              Monitor bulk jobs, monthly usage, scheduled flash sales, and automated rules at a glance.
            </div>
          </div>

          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
            <Link
              to="/app"
              style={{
                background: "#008060",
                color: "#ffffff",
                padding: "8px 14px",
                borderRadius: "6px",
                fontSize: "13px",
                fontWeight: "600",
                textDecoration: "none",
              }}
            >
              Open Product Catalog
            </Link>
            <Link
              to="/app/rules"
              style={{
                background: "#ffffff",
                color: "#202223",
                border: "1px solid #c9cccf",
                padding: "8px 14px",
                borderRadius: "6px",
                fontSize: "13px",
                fontWeight: "600",
                textDecoration: "none",
              }}
            >
              Automated Rules
            </Link>
            <Link
              to="/app/pricing"
              style={{
                background: "#ffffff",
                color: "#005bd3",
                border: "1px solid #b4dbff",
                padding: "8px 14px",
                borderRadius: "6px",
                fontSize: "13px",
                fontWeight: "600",
                textDecoration: "none",
              }}
            >
              Plans &amp; Pricing
            </Link>
          </div>
        </div>
      </s-section>

      {/* KPI Summary Cards */}
      <s-section>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
            gap: "14px",
          }}
        >
          {/* Card 1: Catalog Size */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e1e3e5",
              borderRadius: "10px",
              padding: "16px",
            }}
          >
            <div style={{ fontSize: "12px", color: "#6d7175", fontWeight: "600", marginBottom: "6px" }}>
              STORE CATALOG
            </div>
            <div style={{ fontSize: "26px", fontWeight: "700", color: "#202223" }}>
              {totalProducts.toLocaleString()}
            </div>
          </div>

          {/* Card 2: Monthly Job Quota */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e1e3e5",
              borderRadius: "10px",
              padding: "16px",
            }}
          >
            <div style={{ fontSize: "12px", color: "#6d7175", fontWeight: "600", marginBottom: "6px" }}>
              MONTHLY JOBS USED
            </div>
            <div style={{ fontSize: "26px", fontWeight: "700", color: "#202223" }}>
              {subscription.monthlyJobsCount}
              <span style={{ fontSize: "14px", fontWeight: "500", color: "#6d7175", marginLeft: "4px" }}>
                / {quotaLimit ? quotaLimit : "Unlimited"}
              </span>
            </div>
            {quotaLimit ? (
              <div
                style={{
                  marginTop: "10px",
                  width: "100%",
                  height: "6px",
                  background: "#e4e5e7",
                  borderRadius: "4px",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${quotaPercent}%`,
                    height: "100%",
                    background: quotaPercent >= 90 ? "#bf0711" : "#008060",
                  }}
                />
              </div>
            ) : (
              <div style={{ fontSize: "12px", color: "#108043", marginTop: "6px", fontWeight: "500" }}>
                Unlimited jobs on Plus
              </div>
            )}
          </div>

          {/* Card 3: Items Updated & Job Breakdown */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e1e3e5",
              borderRadius: "10px",
              padding: "16px",
            }}
          >
            <div style={{ fontSize: "12px", color: "#6d7175", fontWeight: "600", marginBottom: "6px" }}>
              ITEMS PROCESSED
            </div>
            <div style={{ fontSize: "26px", fontWeight: "700", color: "#008060" }}>
              {stats.totalItemsProcessed.toLocaleString()}
            </div>
            <div style={{ fontSize: "12px", color: "#6d7175", marginTop: "6px" }}>
              {stats.completedJobs} completed • {stats.rolledBackJobs} rolled back • {stats.failedJobs} failed
            </div>
          </div>

          {/* Card 4: Automation Rules */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e1e3e5",
              borderRadius: "10px",
              padding: "16px",
            }}
          >
            <div style={{ fontSize: "12px", color: "#6d7175", fontWeight: "600", marginBottom: "6px" }}>
              AUTOMATION RULES
            </div>
            <div style={{ fontSize: "26px", fontWeight: "700", color: "#202223" }}>
              {stats.activeRules}
              <span style={{ fontSize: "14px", fontWeight: "500", color: "#6d7175", marginLeft: "4px" }}>
                / {stats.totalRules} active
              </span>
            </div>
          </div>
        </div>
      </s-section>

      {/* Two-Column Lower Panel: Recent Jobs + Upcoming Scheduled Jobs */}
      <s-section>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
            gap: "16px",
          }}
        >
          {/* Recent Batch Jobs */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e1e3e5",
              borderRadius: "10px",
              padding: "18px",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "14px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: "700", fontSize: "15px", color: "#202223" }}>
                <ChartBarIcon size={16} />
                <span>Recent Batch Jobs ({stats.totalJobs})</span>
              </div>
              <Link
                to="/app/history"
                style={{ fontSize: "12px", fontWeight: "600", color: "#005bd3", textDecoration: "none" }}
              >
                View All →
              </Link>
            </div>

            {recentJobs.length === 0 ? (
              <div style={{ padding: "24px 12px", textAlign: "center", color: "#6d7175", fontSize: "13px" }}>
                No batch jobs have been run yet. Select products in the Product Catalog to start your first bulk edit.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {recentJobs.map((job) => {
                  const badge = getStatusColor(job.status);
                  return (
                    <Link
                      key={job.id}
                      to={`/app/history/${job.id}`}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "10px",
                        padding: "10px 12px",
                        borderRadius: "8px",
                        border: "1px solid #f1f2f3",
                        background: "#fafbfb",
                        textDecoration: "none",
                        color: "inherit",
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: "13px",
                            fontWeight: "600",
                            color: "#202223",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {job.name}
                        </div>
                        <div style={{ fontSize: "11px", color: "#6d7175", marginTop: "2px" }}>
                          {job.processedItems} / {job.totalItems} items •{" "}
                          {new Date(job.createdAt).toLocaleString(undefined, {
                            dateStyle: "short",
                            timeStyle: "short",
                          })}
                        </div>
                      </div>
                      <span
                        style={{
                          padding: "2px 8px",
                          fontSize: "11px",
                          fontWeight: "700",
                          color: badge.text,
                          whiteSpace: "nowrap",
                          flexShrink: 0,
                        }}
                      >
                        {job.status}
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>

          {/* Upcoming Scheduled Jobs & Flash Sales */}
          <div
            style={{
              background: "#ffffff",
              border: "1px solid #e1e3e5",
              borderRadius: "10px",
              padding: "18px",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "14px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: "700", fontSize: "15px", color: "#202223" }}>
                <ClockIcon size={16} />
                <span>Upcoming Scheduled Jobs ({stats.scheduledJobsCount})</span>
              </div>
              {stats.runningJobsCount > 0 && (
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: "600",
                    color: "#005bd3",
                    background: "#e0f0ff",
                    padding: "2px 8px",
                    borderRadius: "10px",
                  }}
                >
                  {stats.runningJobsCount} running
                </span>
              )}
            </div>

            {upcomingScheduled.length === 0 ? (
              <div style={{ padding: "24px 12px", textAlign: "center", color: "#6d7175", fontSize: "13px" }}>
                <DocumentIcon size={18} />
                <div style={{ marginTop: "6px" }}>
                  No scheduled jobs queued. Use <strong>Schedule for a future date &amp; time</strong> in the Bulk Actions modal to queue flash sales or timed updates.
                </div>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                {upcomingScheduled.map((job) => (
                  <Link
                    key={job.id}
                    to={`/app/history/${job.id}`}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "10px",
                      padding: "10px 12px",
                      borderRadius: "8px",
                      border: "1px solid #e0e7ff",
                      background: "#f8f9ff",
                      textDecoration: "none",
                      color: "inherit",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: "13px",
                          fontWeight: "600",
                          color: "#202223",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {job.name}
                      </div>
                      <div style={{ fontSize: "11px", color: "#4f46e5", marginTop: "2px" }}>
                        Runs:{" "}
                        {job.scheduledAt
                          ? new Date(job.scheduledAt).toLocaleString(undefined, {
                            dateStyle: "short",
                            timeStyle: "short",
                          })
                          : "Pending"}
                        {job.autoRevertAt && (
                          <>
                            {" "}• Reverts:{" "}
                            {new Date(job.autoRevertAt).toLocaleString(undefined, {
                              dateStyle: "short",
                              timeStyle: "short",
                            })}
                          </>
                        )}
                      </div>
                    </div>
                    <span
                      style={{
                        fontSize: "12px",
                        fontWeight: "600",
                        color: "#5c5f62",
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                      }}
                    >
                      {job.totalItems} items
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </div>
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
