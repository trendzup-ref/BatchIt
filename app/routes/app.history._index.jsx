import { useState } from "react";
import { useLoaderData, useFetcher, useNavigation, useRouteError, Link } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getStoreSubscription } from "../services/subscription.server";
import { StarIcon, ChartBarIcon } from "../components/Icons";
import { RollbackConfirmModal } from "../components/RollbackConfirmModal";
import { downloadJobAuditExport } from "../utils/downloadExport";

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  try {
    // 1. Fetch store subscription & plan capabilities
    const { subscription, plan } = await getStoreSubscription(shop);

    // 2. Fetch recent batch jobs from Neon PostgreSQL (excluding internal rollback jobs from main list)
    const jobs = await prisma.batchJob.findMany({
      where: {
        shop,
        NOT: {
          name: {
            startsWith: "Rollback:",
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
      include: {
        items: {
          select: {
            id: true,
            status: true,
            resourceTitle: true,
            errorMessage: true,
          },
        },
      },
    });

    return {
      jobs: jobs.map((job) => ({
        id: job.id,
        name: job.name,
        jobType: job.jobType,
        status: job.status,
        totalItems: job.totalItems,
        processedItems: job.processedItems,
        failedItems: job.failedItems,
        createdAt: job.createdAt.toISOString(),
        completedAt: job.completedAt ? job.completedAt.toISOString() : null,
        errorMessage: job.errorMessage,
        itemCount: job.items.length,
      })),
      subscription: {
        tier: subscription.tier,
      },
      plan: {
        name: plan.name,
        undoAllowed: plan.undoAllowed,
        undoRetentionDays: plan.undoRetentionDays,
        allowExportRollbackData: !!plan.allowExportRollbackData,
      },
      error: null,
    };
  } catch (err) {
    console.error("Failed to fetch job history:", err);
    return {
      jobs: [],
      subscription: { tier: "FREE" },
      plan: { name: "Free", undoAllowed: false, undoRetentionDays: 0, allowExportRollbackData: false },
      error: err.message,
    };
  }
};

export default function JobHistoryPage() {
  const loaderData = useLoaderData();
  const jobs = loaderData?.jobs || [];
  const plan = loaderData?.plan || { undoAllowed: false };
  const error = loaderData?.error;

  const fetcher = useFetcher();
  const navigation = useNavigation();
  const isRollingBack = fetcher.state !== "idle" || navigation.state === "loading";

  // Rollback confirmation & upgrade prompt modal states
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [selectedJobForRollback, setSelectedJobForRollback] = useState(null);
  const [jobPendingRollbackConfirm, setJobPendingRollbackConfirm] = useState(null);

  // Upgrade prompt modal state for Plus Export
  const [showPlusExportModal, setShowPlusExportModal] = useState(false);
  const [exportError, setExportError] = useState(null);

  const handleExportClick = async (jobId, format) => {
    if (!plan.allowExportRollbackData) {
      setShowPlusExportModal(true);
      return;
    }

    setExportError(null);
    try {
      await downloadJobAuditExport(jobId, format);
    } catch (err) {
      setExportError(err.message || "Failed to export audit log.");
    }
  };

  const handleRollbackClick = (job) => {
    if (!plan.undoAllowed) {
      setSelectedJobForRollback(job);
      setShowUpgradeModal(true);
      return;
    }

    setJobPendingRollbackConfirm(job);
  };

  const handleConfirmRollback = () => {
    if (!jobPendingRollbackConfirm) return;
    const job = jobPendingRollbackConfirm;
    setJobPendingRollbackConfirm(null);
    fetcher.submit(
      JSON.stringify({ batchJobId: job.id }),
      {
        method: "POST",
        action: "/api/batch/rollback",
        encType: "application/json",
      }
    );
  };

  return (
    <s-page heading="Bulk Edit History & Rollback">
      {/* Top Banner Alert on Rollback / Export result */}
      {exportError && (
        <s-banner tone="critical" heading="Export Failed">
          <s-paragraph>{exportError}</s-paragraph>
        </s-banner>
      )}
      {fetcher.data?.error && (
        <s-banner tone="critical" heading="Rollback Failed">
          <s-paragraph>{fetcher.data.error}</s-paragraph>
        </s-banner>
      )}

      {fetcher.data?.success && (
        <s-banner tone="success" heading="Rollback Complete">
          <s-paragraph>{fetcher.data.message || "Original product values have been restored."}</s-paragraph>
        </s-banner>
      )}

      {error && (
        <s-banner tone="critical" heading="Could not load history">
          <s-paragraph>{error}</s-paragraph>
        </s-banner>
      )}

      {/* History Table */}
      <s-section heading={`Past Operations (${jobs.length})`}>
        {jobs.length === 0 ? (
          <s-box padding="loose" background="subdued" borderRadius="base">
            <s-paragraph>No bulk operations recorded yet. Edit some products to see them here.</s-paragraph>
          </s-box>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                textAlign: "left",
                fontSize: "14px",
              }}
            >
              <thead>
                <tr style={{ borderBottom: "2px solid #e1e3e5", background: "#f6f6f7" }}>
                  <th style={{ padding: "12px 10px" }}>Job Name / Action</th>
                  <th style={{ padding: "12px 10px" }}>Status</th>
                  <th style={{ padding: "12px 10px" }}>Items Affected</th>
                  <th style={{ padding: "12px 10px" }}>Executed On</th>
                  <th style={{ padding: "12px 10px", textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => {
                  const dateStr = new Date(job.createdAt).toLocaleString(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  });

                  const isRolledBack = job.status === "ROLLED_BACK";
                  const isCompleted = job.status === "COMPLETED";

                  return (
                    <tr
                      key={job.id}
                      style={{
                        borderBottom: "1px solid #e1e3e5",
                        verticalAlign: "middle",
                      }}
                    >
                      <td style={{ padding: "12px 10px", fontWeight: "600" }}>
                        <Link
                          to={`/app/history/${job.id}`}
                          style={{ color: "#005bd3", textDecoration: "none" }}
                        >
                          {job.name}
                        </Link>
                        <div style={{ fontSize: "12px", color: "#6d7175", fontWeight: "400" }}>
                          Type: {job.jobType}
                        </div>
                      </td>
                      <td style={{ padding: "12px 10px" }}>
                        <span
                          style={{
                            fontSize: "12px",
                            fontWeight: "bold",
                            color:
                              job.status === "COMPLETED"
                                ? "#108043"
                                : job.status === "ROLLED_BACK"
                                  ? "#5c5f62"
                                  : job.status === "FAILED"
                                    ? "#bf0711"
                                    : "#005bd3",
                          }}
                        >
                          {job.status}
                        </span>
                      </td>
                      <td style={{ padding: "12px 10px" }}>
                        {job.processedItems} / {job.totalItems} items
                        {job.failedItems > 0 && (
                          <span style={{ color: "#bf0711", fontSize: "12px", marginLeft: "6px" }}>
                            ({job.failedItems} failed)
                          </span>
                        )}
                      </td>
                      <td style={{ padding: "12px 10px", color: "#6d7175" }}>
                        {dateStr}
                      </td>
                      <td style={{ padding: "12px 10px", textAlign: "right" }}>
                        <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", alignItems: "center", flexWrap: "nowrap" }}>
                          <Link
                            to={`/app/history/${job.id}`}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              background: "#f6f6f7",
                              border: "1px solid #c9cccf",
                              borderRadius: "6px",
                              padding: "5px 10px",
                              fontSize: "12px",
                              fontWeight: "600",
                              lineHeight: "1.2",
                              color: "#202223",
                              textDecoration: "none",
                              whiteSpace: "nowrap",
                              flexShrink: 0,
                            }}
                          >
                            View Diff
                          </Link>
                          {/* Export Audit Dropdown / Buttons */}
                          <div style={{ display: "inline-flex", border: "1px solid #c9cccf", borderRadius: "6px", overflow: "hidden", flexShrink: 0 }}>
                            <button
                              type="button"
                              onClick={() => handleExportClick(job.id, "csv")}
                              title="Export before/after audit as CSV"
                              style={{
                                background: "#ffffff",
                                border: "none",
                                borderRight: "1px solid #e1e3e5",
                                padding: "5px 8px",
                                fontSize: "11px",
                                fontWeight: "600",
                                color: "#202223",
                                cursor: "pointer",
                                whiteSpace: "nowrap",
                              }}
                            >
                              CSV
                            </button>
                            <button
                              type="button"
                              onClick={() => handleExportClick(job.id, "jsonl")}
                              title="Export before/after audit as JSONL"
                              style={{
                                background: "#ffffff",
                                border: "none",
                                padding: "5px 8px",
                                fontSize: "11px",
                                fontWeight: "600",
                                color: "#6d7175",
                                cursor: "pointer",
                                whiteSpace: "nowrap",
                              }}
                            >
                              JSONL
                            </button>
                          </div>

                          {isRolledBack ? (
                            <span style={{ fontSize: "13px", color: "#8c9196", fontStyle: "italic", marginLeft: "4px", whiteSpace: "nowrap", flexShrink: 0 }}>
                              Rolled Back
                            </span>
                          ) : isCompleted ? (
                            <s-button
                              type="button"
                              variant="secondary"
                              onClick={() => handleRollbackClick(job)}
                              {...(isRollingBack ? { disabled: true } : {})}
                            >
                              Undo Batch
                            </s-button>
                          ) : (
                            <span style={{ fontSize: "13px", color: "#8c9196", flexShrink: 0 }}>—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </s-section>

      <RollbackConfirmModal
        job={jobPendingRollbackConfirm}
        isSubmitting={isRollingBack}
        onCancel={() => setJobPendingRollbackConfirm(null)}
        onConfirm={handleConfirmRollback}
      />

      {/* Upgrade Modal Prompt for Free Users */}
      {showUpgradeModal && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            background: "rgba(0, 0, 0, 0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1200,
            backdropFilter: "blur(2px)",
          }}
        >
          <div
            style={{
              background: "#ffffff",
              padding: "28px",
              borderRadius: "12px",
              width: "480px",
              maxWidth: "92%",
              boxShadow: "0 15px 35px rgba(0,0,0,0.25)",
              textAlign: "center",
            }}
          >
            <div
              style={{
                width: "50px",
                height: "50px",
                background: "#fdf3d8",
                borderRadius: "50%",
                color: "#996b00",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                margin: "0 auto 16px auto",
                fontSize: "24px",
                fontWeight: "bold",
              }}
            >
              <StarIcon size={24} />
            </div>

            <h3 style={{ margin: "0 0 8px 0", fontSize: "18px", color: "#202223" }}>
              1-Click Undo is a Growth (Pro) Feature
            </h3>

            <p style={{ fontSize: "14px", color: "#6d7175", lineHeight: "1.5", margin: "0 0 20px 0" }}>
              Your current <strong>Free / Starter</strong> plan does not include rollback protection.
              Upgrade to the <strong>Growth (Pro)</strong> plan ($19.99/mo) to unlock <strong>7-day 1-Click Rollback</strong> and restore {selectedJobForRollback?.name || "your products"} instantly.
            </p>

            <div style={{ display: "flex", justifyContent: "center", gap: "12px" }}>
              <s-button type="button" onClick={() => setShowUpgradeModal(false)}>
                Dismiss
              </s-button>
              <fetcher.Form method="post" action="/api/billing">
                <input type="hidden" name="plan" value="PRO" />
                <input type="hidden" name="returnUrl" value="/app/history" />
                <s-button type="submit" variant="primary">
                  Upgrade to Pro ($19.99/mo)
                </s-button>
              </fetcher.Form>
            </div>
          </div>
        </div>
      )}

      {/* Upgrade Modal Prompt for Plus Audit Export */}
      {showPlusExportModal && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100%",
            height: "100%",
            background: "rgba(0, 0, 0, 0.6)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1200,
            backdropFilter: "blur(2px)",
          }}
        >
          <div
            style={{
              background: "#ffffff",
              padding: "28px",
              borderRadius: "12px",
              width: "480px",
              maxWidth: "92%",
              boxShadow: "0 15px 35px rgba(0,0,0,0.25)",
              textAlign: "center",
            }}
          >
            <div
              style={{
                width: "50px",
                height: "50px",
                background: "#eef2ff",
                borderRadius: "50%",
                color: "#4f46e5",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                margin: "0 auto 16px auto",
                fontSize: "24px",
                fontWeight: "bold",
              }}
            >
              <ChartBarIcon size={24} />
            </div>

            <h3 style={{ margin: "0 0 8px 0", fontSize: "18px", color: "#202223" }}>
              Audit Data Export is a Scale (Plus) Feature
            </h3>

            <p style={{ fontSize: "14px", color: "#6d7175", lineHeight: "1.5", margin: "0 0 20px 0" }}>
              Exporting complete before/after audit spreadsheets (CSV &amp; JSONL) is an exclusive feature of the <strong>Scale (Plus)</strong> plan ($49.99/mo). Upgrade to download audit logs for accounting, compliance, and multi-team reporting.
            </p>

            <div style={{ display: "flex", justifyContent: "center", gap: "12px" }}>
              <s-button type="button" onClick={() => setShowPlusExportModal(false)}>
                Dismiss
              </s-button>
              <fetcher.Form method="post" action="/api/billing">
                <input type="hidden" name="plan" value="PLUS" />
                <input type="hidden" name="returnUrl" value="/app/history" />
                <s-button type="submit" variant="primary">
                  Upgrade to Plus ($49.99/mo)
                </s-button>
              </fetcher.Form>
            </div>
          </div>
        </div>
      )}
    </s-page>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}
