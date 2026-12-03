import { useState, useMemo } from "react";
import { useLoaderData, useFetcher, useRouteError, Link } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getStoreSubscription } from "../services/subscription.server";
import { RollbackConfirmModal } from "../components/RollbackConfirmModal";
import { downloadJobAuditExport } from "../utils/downloadExport";

export const loader = async ({ request, params }) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const jobId = params.id;

  const { subscription, plan } = await getStoreSubscription(shop);

  const job = await prisma.batchJob.findFirst({
    where: { id: jobId, shop },
    include: {
      items: {
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!job) {
    return {
      job: null,
      plan: {
        name: plan.name,
        undoAllowed: plan.undoAllowed,
        allowExportRollbackData: !!plan.allowExportRollbackData,
      },
      tier: subscription.tier,
      error: "Batch job not found.",
    };
  }

  return {
    job: {
      id: job.id,
      name: job.name,
      jobType: job.jobType,
      status: job.status,
      totalItems: job.totalItems,
      processedItems: job.processedItems,
      failedItems: job.failedItems,
      errorMessage: job.errorMessage,
      scheduledAt: job.scheduledAt ? job.scheduledAt.toISOString() : null,
      autoRevertAt: job.autoRevertAt ? job.autoRevertAt.toISOString() : null,
      revertedAt: job.revertedAt ? job.revertedAt.toISOString() : null,
      startedAt: job.startedAt ? job.startedAt.toISOString() : null,
      completedAt: job.completedAt ? job.completedAt.toISOString() : null,
      createdAt: job.createdAt.toISOString(),
      items: job.items.map((item) => ({
        id: item.id,
        resourceId: item.resourceId,
        resourceType: item.resourceType,
        resourceTitle: item.resourceTitle,
        status: item.status,
        errorMessage: item.errorMessage,
        previousState: item.previousState,
        newState: item.newState,
        processedAt: item.processedAt ? item.processedAt.toISOString() : null,
      })),
    },
    plan: {
      name: plan.name,
      undoAllowed: plan.undoAllowed,
      allowExportRollbackData: !!plan.allowExportRollbackData,
    },
    tier: subscription.tier,
    error: null,
  };
};

function getStatusBadgeStyle(status) {
  const styles = {
    COMPLETED: { background: "", color: "#108043" },
    SUCCESS: { background: "", color: "#108043" },
    ROLLED_BACK: { background: "#e4e5e7", color: "#5c5f62" },
    FAILED: { background: "#fed2d2", color: "#bf0711" },
    SCHEDULED: { background: "#eef2ff", color: "#4f46e5" },
    RUNNING: { background: "#b4dbff", color: "#005bd3" },
    PENDING: { background: "#fff4e5", color: "#996b00" },
  };
  return styles[status] || { background: "#e4e5e7", color: "#5c5f62" };
}

function computeDiffEntries(prev, next) {
  const before = prev && typeof prev === "object" ? prev : {};
  const after = next && typeof next === "object" ? next : {};
  const entries = [];

  if (after.status && after.status !== before.status) {
    entries.push({
      field: "Status",
      before: before.status || "—",
      after: after.status,
    });
  }

  if (after.title && after.title !== before.title) {
    entries.push({
      field: "Title",
      before: before.title || "—",
      after: after.title,
    });
  }

  if (after.vendor && after.vendor !== before.vendor) {
    entries.push({
      field: "Vendor",
      before: before.vendor || "—",
      after: after.vendor,
    });
  }

  if (after.descriptionHtml !== undefined) {
    entries.push({
      field: "Description",
      before: "(Previous HTML)",
      after: "(Updated HTML)",
    });
  }

  if (Array.isArray(after.tags)) {
    const beforeTags = Array.isArray(before.tags) ? before.tags : [];
    entries.push({
      field: "Tags",
      before: beforeTags.length > 0 ? beforeTags.join(", ") : "None",
      after: after.tags.length > 0 ? after.tags.join(", ") : "None",
    });
  }

  if (Array.isArray(after.variants) && after.variants.length > 0) {
    const prevVariants = Array.isArray(before.variants) ? before.variants : [];
    const firstAfter = after.variants[0];
    const firstBefore = prevVariants.find((v) => v.id === firstAfter.id) || prevVariants[0] || {};

    if (firstAfter.price !== undefined) {
      entries.push({
        field: after.variants.length > 1 ? `Price (${after.variants.length} variants)` : "Price",
        before: firstBefore.price !== undefined ? `$${firstBefore.price}` : "—",
        after: `$${firstAfter.price}`,
      });
    }

    if (firstAfter.compareAtPrice !== undefined) {
      entries.push({
        field:
          after.variants.length > 1
            ? `Compare-at (${after.variants.length} variants)`
            : "Compare-at Price",
        before: firstBefore.compareAtPrice ? `$${firstBefore.compareAtPrice}` : "None",
        after: firstAfter.compareAtPrice ? `$${firstAfter.compareAtPrice}` : "Cleared",
      });
    }

    if (firstAfter.inventoryItem?.sku !== undefined) {
      entries.push({
        field: after.variants.length > 1 ? `SKU (${after.variants.length} variants)` : "SKU",
        before: firstBefore.sku || "None",
        after: firstAfter.inventoryItem.sku || "Cleared",
      });
    }
  }

  if (after.price !== undefined) {
    const prevPrice = before.variants?.[0]?.price;
    entries.push({
      field: "Price",
      before: prevPrice !== undefined ? `$${prevPrice}` : "—",
      after: `$${Number(after.price).toFixed(2)}`,
    });
  }

  if (after.inventoryUpdate) {
    const inv = after.inventoryUpdate;
    const qty = inv.quantities?.[0]?.quantity;
    const prevQty = before.inventory?.quantities?.[0]?.quantity;
    entries.push({
      field: "Inventory",
      before: prevQty !== undefined ? `${prevQty} units` : `${inv.mode || "SET"} mode`,
      after: inv.mode === "ADJUST" ? `${qty >= 0 ? `+${qty}` : qty} units` : `${qty} units`,
    });
  }

  if (after.metafieldSet) {
    const mf = after.metafieldSet;
    entries.push({
      field: `Metafield (${mf.namespace}.${mf.key})`,
      before: before.metafield?.exists
        ? `${before.metafield.value} (${before.metafield.type})`
        : "None (not set)",
      after: `${mf.value} (${mf.type})`,
    });
  }

  if (after.metafieldDelete) {
    const mf = after.metafieldDelete;
    entries.push({
      field: `Metafield (${mf.namespace}.${mf.key})`,
      before: before.metafield?.exists ? `${before.metafield.value}` : "None (not set)",
      after: "Deleted",
    });
  }

  return entries;
}

export default function JobDetailsPage() {
  const { job, plan, error } = useLoaderData();
  const fetcher = useFetcher();
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [searchTerm, setSearchTerm] = useState("");
  const [showRollbackConfirm, setShowRollbackConfirm] = useState(false);
  const [exportError, setExportError] = useState(null);

  const items = useMemo(() => job?.items || [], [job?.items]);

  const counts = useMemo(() => {
    const map = { ALL: items.length, SUCCESS: 0, FAILED: 0, PENDING: 0, ROLLED_BACK: 0 };
    for (const item of items) {
      if (map[item.status] !== undefined) {
        map[item.status]++;
      }
    }
    return map;
  }, [items]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (statusFilter !== "ALL" && item.status !== statusFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const title = (item.resourceTitle || "").toLowerCase();
        const id = (item.resourceId || "").toLowerCase();
        if (!title.includes(q) && !id.includes(q)) return false;
      }
      return true;
    });
  }, [items, statusFilter, searchTerm]);

  const handleRollback = () => {
    if (!job || !plan.undoAllowed) return;
    setShowRollbackConfirm(true);
  };

  const handleConfirmRollback = () => {
    if (!job || !plan.undoAllowed) return;
    setShowRollbackConfirm(false);
    fetcher.submit(JSON.stringify({ batchJobId: job.id }), {
      method: "POST",
      action: "/api/batch/rollback",
      encType: "application/json",
    });
  };

  if (error || !job) {
    return (
      <s-page heading="Job Details">
        <s-section>
          <s-banner tone="critical" heading="Not Found">
            <s-paragraph>{error || "Could not load batch job."}</s-paragraph>
          </s-banner>
          <div style={{ marginTop: "16px" }}>
            <Link to="/app/history" style={{ color: "#005bd3", fontWeight: "600", textDecoration: "none" }}>
              ← Back to Job History
            </Link>
          </div>
        </s-section>
      </s-page>
    );
  }

  const badgeStyle = getStatusBadgeStyle(job.status);

  return (
    <s-page heading={job.name}>
      <s-section>
        {/* Top Navigation & Actions */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "12px",
            marginBottom: "16px",
          }}
        >
          <Link
            to="/app/history"
            style={{
              color: "#005bd3",
              fontWeight: "600",
              fontSize: "14px",
              textDecoration: "none",
            }}
          >
            ← Back to Job History
          </Link>

          <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
            {plan.allowExportRollbackData && (
              <>
                <s-button
                  type="button"
                  variant="secondary"
                  onClick={async () => {
                    setExportError(null);
                    try {
                      await downloadJobAuditExport(job.id, "csv");
                    } catch (err) {
                      setExportError(err.message || "Failed to export CSV.");
                    }
                  }}
                >
                  Export CSV
                </s-button>
                <s-button
                  type="button"
                  variant="secondary"
                  onClick={async () => {
                    setExportError(null);
                    try {
                      await downloadJobAuditExport(job.id, "jsonl");
                    } catch (err) {
                      setExportError(err.message || "Failed to export JSONL.");
                    }
                  }}
                >
                  Export JSONL
                </s-button>
              </>
            )}

            {job.status === "COMPLETED" && plan.undoAllowed && (
              <s-button
                type="button"
                variant="primary"
                onClick={handleRollback}
                {...(fetcher.state !== "idle" ? { disabled: true } : {})}
              >
                Undo Batch
              </s-button>
            )}
          </div>
        </div>

        {/* Rollback & Export Result Banners */}
        {exportError && (
          <div style={{ marginBottom: "12px" }}>
            <s-banner tone="critical" heading="Export Failed">
              <s-paragraph>{exportError}</s-paragraph>
            </s-banner>
          </div>
        )}
        {fetcher.data?.error && (
          <div style={{ marginBottom: "12px" }}>
            <s-banner tone="critical" heading="Rollback Failed">
              <s-paragraph>{fetcher.data.error}</s-paragraph>
            </s-banner>
          </div>
        )}
        {fetcher.data?.success && (
          <div style={{ marginBottom: "12px" }}>
            <s-banner tone="success" heading="Rollback Complete">
              <s-paragraph>{fetcher.data.message || "Original values restored."}</s-paragraph>
            </s-banner>
          </div>
        )}

        {/* Job Error Banner */}
        {job.errorMessage && (
          <div style={{ marginBottom: "12px" }}>
            <s-banner tone="critical" heading="Batch Error">
              <s-paragraph>{job.errorMessage}</s-paragraph>
            </s-banner>
          </div>
        )}

        {/* Summary Cards */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
            gap: "12px",
            marginBottom: "16px",
          }}
        >
          <div style={{ background: "#f6f6f7", padding: "12px 14px", borderRadius: "8px", border: "1px solid #e1e3e5" }}>
            <div style={{ fontSize: "12px", color: "#6d7175", marginBottom: "4px" }}>Status</div>
            <span
              style={{
                padding: "3px 10px",
                borderRadius: "12px",
                fontSize: "12px",
                fontWeight: "bold",
                background: badgeStyle.background,
                color: badgeStyle.color,
              }}
            >
              {job.status}
            </span>
          </div>

          <div style={{ background: "#f6f6f7", padding: "12px 14px", borderRadius: "8px", border: "1px solid #e1e3e5" }}>
            <div style={{ fontSize: "12px", color: "#6d7175", marginBottom: "4px" }}>Job Type</div>
            <div style={{ fontSize: "14px", fontWeight: "600", color: "#202223" }}>{job.jobType}</div>
          </div>

          <div style={{ background: "#f6f6f7", padding: "12px 14px", borderRadius: "8px", border: "1px solid #e1e3e5" }}>
            <div style={{ fontSize: "12px", color: "#6d7175", marginBottom: "4px" }}>Items Processed</div>
            <div style={{ fontSize: "14px", fontWeight: "600", color: "#202223" }}>
              {job.processedItems} / {job.totalItems}
              {job.failedItems > 0 && (
                <span style={{ color: "#bf0711", marginLeft: "6px", fontSize: "12px" }}>
                  ({job.failedItems} failed)
                </span>
              )}
            </div>
          </div>

          <div style={{ background: "#f6f6f7", padding: "12px 14px", borderRadius: "8px", border: "1px solid #e1e3e5" }}>
            <div style={{ fontSize: "12px", color: "#6d7175", marginBottom: "4px" }}>Created</div>
            <div style={{ fontSize: "13px", fontWeight: "500", color: "#202223" }}>
              {new Date(job.createdAt).toLocaleString()}
            </div>
          </div>
        </div>

        {(job.scheduledAt || job.autoRevertAt) && (
          <div
            style={{
              background: "#eef2ff",
              border: "1px solid #c7d2fe",
              borderRadius: "8px",
              padding: "10px 14px",
              fontSize: "13px",
              color: "#3730a3",
              marginBottom: "16px",
              display: "flex",
              gap: "16px",
              flexWrap: "wrap",
            }}
          >
            {job.scheduledAt && (
              <span>
                <strong>Scheduled For:</strong> {new Date(job.scheduledAt).toLocaleString()}
              </span>
            )}
            {job.autoRevertAt && (
              <span>
                <strong>Auto-Revert At:</strong> {new Date(job.autoRevertAt).toLocaleString()}
                {job.revertedAt ? ` (Reverted ${new Date(job.revertedAt).toLocaleString()})` : ""}
              </span>
            )}
          </div>
        )}
      </s-section>

      {/* Per-Item Diff Table */}
      <s-section heading={`Per-Item Diff (${filteredItems.length} of ${items.length})`}>
        {/* Filter Tabs & Search */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "10px",
            marginBottom: "14px",
          }}
        >
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
            {["ALL", "SUCCESS", "FAILED", "PENDING", "ROLLED_BACK"].map((st) => {
              const active = statusFilter === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  style={{
                    background: active ? "#202223" : "#f1f2f3",
                    color: active ? "#ffffff" : "#202223",
                    border: active ? "1px solid #202223" : "1px solid #e1e3e5",
                    borderRadius: "16px",
                    padding: "4px 12px",
                    fontSize: "12px",
                    fontWeight: active ? "600" : "500",
                    cursor: "pointer",
                  }}
                >
                  {st} ({counts[st] ?? 0})
                </button>
              );
            })}
          </div>

          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter by product title or ID..."
            style={{
              padding: "6px 12px",
              borderRadius: "6px",
              border: "1px solid #c9cccf",
              fontSize: "13px",
              minWidth: "240px",
            }}
          />
        </div>

        {filteredItems.length === 0 ? (
          <s-box padding="loose" background="subdued" borderRadius="base">
            <s-paragraph>No items match the current filter.</s-paragraph>
          </s-box>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                textAlign: "left",
                fontSize: "13px",
              }}
            >
              <thead>
                <tr style={{ borderBottom: "2px solid #e1e3e5", background: "#f6f6f7" }}>
                  <th style={{ padding: "10px" }}>Product</th>
                  <th style={{ padding: "10px" }}>Status</th>
                  <th style={{ padding: "10px" }}>Before (Previous State)</th>
                  <th style={{ padding: "10px" }}>After (New State)</th>
                  <th style={{ padding: "10px" }}>Notes / Errors</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  const itemBadge = getStatusBadgeStyle(item.status);
                  const diffs = computeDiffEntries(item.previousState, item.newState);

                  return (
                    <tr key={item.id} style={{ borderBottom: "1px solid #e1e3e5", verticalAlign: "top" }}>
                      <td style={{ padding: "10px", fontWeight: "600", maxWidth: "220px" }}>
                        <div>{item.resourceTitle || "Unknown Product"}</div>
                        <div style={{ fontSize: "11px", color: "#6d7175", fontWeight: "400", wordBreak: "break-all" }}>
                          {item.resourceId}
                        </div>
                      </td>

                      <td style={{ padding: "10px", whiteSpace: "nowrap" }}>
                        <span
                          style={{
                            padding: "2px 8px",
                            borderRadius: "12px",
                            fontSize: "11px",
                            fontWeight: "bold",
                            background: itemBadge.background,
                            color: itemBadge.color,
                          }}
                        >
                          {item.status}
                        </span>
                      </td>

                      <td style={{ padding: "10px", color: "#6d7175" }}>
                        {diffs.length > 0 ? (
                          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                            {diffs.map((d, idx) => (
                              <div key={idx}>
                                <strong style={{ color: "#202223" }}>{d.field}:</strong>{" "}
                                <span style={{ textDecoration: d.before !== "—" ? "line-through" : "none" }}>
                                  {d.before}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span>—</span>
                        )}
                      </td>

                      <td style={{ padding: "10px", color: "#008060", fontWeight: "500" }}>
                        {diffs.length > 0 ? (
                          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                            {diffs.map((d, idx) => (
                              <div key={idx}>
                                <strong style={{ color: "#202223" }}>{d.field}:</strong> {d.after}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <span>—</span>
                        )}
                      </td>

                      <td style={{ padding: "10px", maxWidth: "240px" }}>
                        {item.errorMessage ? (
                          <span style={{ color: "#bf0711", fontWeight: "500" }}>{item.errorMessage}</span>
                        ) : item.processedAt ? (
                          <span style={{ color: "#6d7175", fontSize: "12px" }}>
                            {new Date(item.processedAt).toLocaleTimeString()}
                          </span>
                        ) : (
                          <span style={{ color: "#8c9196" }}>—</span>
                        )}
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
        job={showRollbackConfirm ? job : null}
        isSubmitting={fetcher.state !== "idle"}
        onCancel={() => setShowRollbackConfirm(false)}
        onConfirm={handleConfirmRollback}
      />
    </s-page>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

