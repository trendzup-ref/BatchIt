import { useState } from "react";
import { useLoaderData, useFetcher, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getStoreSubscription } from "../services/subscription.server";
import { PlayIcon } from "../components/Icons";

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const { subscription, plan } = await getStoreSubscription(shop);

  let rules = [];
  try {
    rules = await prisma.automationRule.findMany({
      where: { shop },
      orderBy: { createdAt: "desc" },
    });
  } catch {
    rules = [];
  }

  return {
    rules: rules.map((r) => ({
      id: r.id,
      name: r.name,
      enabled: r.enabled,
      trigger: r.trigger,
      scheduleInterval: r.scheduleInterval,
      nextRunAt: r.nextRunAt ? r.nextRunAt.toISOString() : null,
      conditionField: r.conditionField,
      conditionOperator: r.conditionOperator,
      conditionValue: r.conditionValue,
      actionType: r.actionType,
      actionValue: r.actionValue,
      executionsCount: r.executionsCount,
      lastTriggeredAt: r.lastTriggeredAt ? r.lastTriggeredAt.toISOString() : null,
    })),
    tier: subscription.tier,
    allowAutomatedRules: !!plan.allowAutomatedRecurringRules,
  };
};

function formatConditionLabel(rule) {
  if (rule.conditionField === "IS_ON_SALE") {
    return "When product is on sale (Compare-at > Price)";
  }
  if (rule.conditionField === "totalInventory") {
    const opMap = { LT: "<", LTE: "<=", GT: ">", GTE: ">=", EQUALS: "=" };
    return `When Total Inventory ${opMap[rule.conditionOperator] || "="} ${rule.conditionValue ?? 0}`;
  }
  if (rule.conditionField === "status") {
    return `When Status = ${rule.conditionValue}`;
  }
  return `${rule.conditionField} ${rule.conditionOperator} ${rule.conditionValue || ""}`;
}

function formatActionLabel(rule) {
  if (rule.actionType === "ADD_TAG") return `Add tag "${rule.actionValue}"`;
  if (rule.actionType === "REMOVE_TAG") return `Remove tag "${rule.actionValue}"`;
  if (rule.actionType === "SET_STATUS") return `Set status to ${rule.actionValue}`;
  if (rule.actionType === "SET_METAFIELD") return `Set metafield (${rule.actionValue})`;
  return `${rule.actionType}: ${rule.actionValue}`;
}

export default function AutomationRulesPage() {
  const { rules, allowAutomatedRules } = useLoaderData();
  const fetcher = useFetcher();
  const schedulerFetcher = useFetcher();

  const [name, setName] = useState("");
  const [trigger, setTrigger] = useState("PRODUCT_UPDATE");
  const [scheduleInterval, setScheduleInterval] = useState("DAILY");
  const [conditionField, setConditionField] = useState("totalInventory");
  const [conditionOperator, setConditionOperator] = useState("LT");
  const [conditionValue, setConditionValue] = useState("5");
  const [actionType, setActionType] = useState("ADD_TAG");
  const [actionValue, setActionValue] = useState("low-stock");
  const [formError, setFormError] = useState(null);

  const handleCreateRule = (e) => {
    e.preventDefault();
    if (!allowAutomatedRules) {
      setFormError("Automated event-driven rules require the Scale (Plus) plan.");
      return;
    }
    if (!name.trim() || !actionValue.trim()) {
      setFormError("Please provide a rule name and an action value.");
      return;
    }
    setFormError(null);
    fetcher.submit(
      JSON.stringify({
        name: name.trim(),
        trigger,
        scheduleInterval: trigger === "RECURRING" ? scheduleInterval : null,
        conditionField,
        conditionOperator,
        conditionValue: conditionField === "IS_ON_SALE" ? "" : conditionValue,
        actionType,
        actionValue: actionValue.trim(),
      }),
      {
        method: "POST",
        action: "/api/rules",
        encType: "application/json",
      }
    );
    setName("");
  };

  return (
    <s-page heading="Automated Event-Driven Rules">
      {!allowAutomatedRules && (
        <s-section>
          <s-banner tone="warning" heading="Scale (Plus) Feature">
            <s-paragraph>
              Automated event-driven rules run automatically whenever a product or variant price/inventory updates in Shopify. Upgrade to the <strong>Scale (Plus)</strong> plan ($49.99/mo) on the Plans &amp; Pricing page to activate this feature.
            </s-paragraph>
          </s-banner>
        </s-section>
      )}

      {(formError || fetcher.data?.error) && (
        <s-section>
          <s-banner tone="critical" heading="Rule Error">
            <s-paragraph>{formError || fetcher.data?.error}</s-paragraph>
          </s-banner>
        </s-section>
      )}

      {/* Create New Rule Form */}
      <s-section heading="Create New Automation Rule">
        <form
          onSubmit={handleCreateRule}
          style={{
            background: "#ffffff",
            padding: "20px",
            display: "flex",
            flexDirection: "column",
            gap: "14px",
          }}
        >
          <div>
            <label htmlFor="rule-name-input" style={{ display: "block", fontSize: "13px", fontWeight: "600", marginBottom: "4px" }}>
              Rule Name:
            </label>
            <input
              id="rule-name-input"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Auto-tag Low Stock Products"
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "8px 10px",
                borderRadius: "6px",
                border: "1px solid #c9cccf",
                fontSize: "14px",
              }}
            />
          </div>

          <div style={{ display: "grid", gridTemplateColumns: trigger === "RECURRING" ? "1fr 1fr" : "1fr", gap: "12px" }}>
            <div>
              <label htmlFor="rule-trigger-select" style={{ display: "block", fontSize: "13px", fontWeight: "600", marginBottom: "4px" }}>
                Trigger Mode:
              </label>
              <select
                id="rule-trigger-select"
                value={trigger}
                onChange={(e) => setTrigger(e.target.value)}
                style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid #c9cccf", fontSize: "14px" }}
              >
                <option value="PRODUCT_UPDATE">Event-Driven (On Product Update)</option>
                <option value="RECURRING">Recurring Schedule (Hourly / Daily / Weekly)</option>
              </select>
            </div>

            {trigger === "RECURRING" && (
              <div>
                <label htmlFor="rule-interval-select" style={{ display: "block", fontSize: "13px", fontWeight: "600", marginBottom: "4px" }}>
                  Run Frequency:
                </label>
                <select
                  id="rule-interval-select"
                  value={scheduleInterval}
                  onChange={(e) => setScheduleInterval(e.target.value)}
                  style={{ width: "100%", boxSizing: "border-box", padding: "8px", borderRadius: "6px", border: "1px solid #c9cccf", fontSize: "14px" }}
                >
                  <option value="HOURLY">Every Hour</option>
                  <option value="DAILY">Every Day</option>
                  <option value="WEEKLY">Every Week</option>
                </select>
              </div>
            )}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "12px" }}>
            <div>
              <label htmlFor="rule-cond-field" style={{ display: "block", fontSize: "13px", fontWeight: "600", marginBottom: "4px" }}>
                If Trigger Condition:
              </label>
              <select
                id="rule-cond-field"
                value={conditionField}
                onChange={(e) => {
                  const next = e.target.value;
                  setConditionField(next);
                  if (next === "totalInventory") {
                    setConditionOperator("LT");
                    setConditionValue("5");
                  } else if (next === "status") {
                    setConditionOperator("EQUALS");
                    setConditionValue("ACTIVE");
                  } else {
                    setConditionOperator("EQUALS");
                    setConditionValue("");
                  }
                }}
                style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid #c9cccf", fontSize: "14px" }}
              >
                <option value="totalInventory">Total Inventory</option>
                <option value="IS_ON_SALE">On Sale (Compare-at &gt; Price)</option>
                <option value="status">Product Status</option>
              </select>
            </div>

            {conditionField === "totalInventory" && (
              <>
                <div>
                  <label htmlFor="rule-cond-op" style={{ display: "block", fontSize: "13px", fontWeight: "600", marginBottom: "4px" }}>
                    Operator:
                  </label>
                  <select
                    id="rule-cond-op"
                    value={conditionOperator}
                    onChange={(e) => setConditionOperator(e.target.value)}
                    style={{ width: "100%", boxSizing: "border-box", padding: "8px", borderRadius: "6px", border: "1px solid #c9cccf", fontSize: "14px" }}
                  >
                    <option value="LT">Less than (&lt;)</option>
                    <option value="LTE">Less than or equal (&lt;=)</option>
                    <option value="GT">Greater than (&gt;)</option>
                    <option value="GTE">Greater than or equal (&gt;=)</option>
                    <option value="EQUALS">Equals (=)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="rule-cond-val" style={{ display: "block", fontSize: "13px", fontWeight: "600", marginBottom: "4px" }}>
                    Inventory Threshold:
                  </label>
                  <input
                    id="rule-cond-val"
                    type="number"
                    value={conditionValue}
                    onChange={(e) => setConditionValue(e.target.value)}
                    style={{ width: "100%", boxSizing: "border-box", padding: "8px", borderRadius: "6px", border: "1px solid #c9cccf", fontSize: "14px" }}
                  />
                </div>
              </>
            )}

            {conditionField === "status" && (
              <div>
                <label htmlFor="rule-status-val" style={{ display: "block", fontSize: "13px", fontWeight: "600", marginBottom: "4px" }}>
                  Status Equals:
                </label>
                <select
                  id="rule-status-val"
                  value={conditionValue}
                  onChange={(e) => setConditionValue(e.target.value)}
                  style={{ width: "100%", boxSizing: "border-box", padding: "8px", borderRadius: "6px", border: "1px solid #c9cccf", fontSize: "14px" }}
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="DRAFT">DRAFT</option>
                  <option value="ARCHIVED">ARCHIVED</option>
                </select>
              </div>
            )}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            <div>
              <label htmlFor="rule-action-type" style={{ display: "block", fontSize: "13px", fontWeight: "600", marginBottom: "4px" }}>
                Then Perform Action:
              </label>
              <select
                id="rule-action-type"
                value={actionType}
                onChange={(e) => {
                  const next = e.target.value;
                  setActionType(next);
                  if (next === "SET_STATUS") setActionValue("DRAFT");
                  else if (actionValue === "DRAFT" || actionValue === "ACTIVE" || actionValue === "ARCHIVED") {
                    setActionValue("low-stock");
                  }
                }}
                style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid #c9cccf", fontSize: "14px" }}
              >
                <option value="ADD_TAG">Add Tag</option>
                <option value="REMOVE_TAG">Remove Tag</option>
                <option value="SET_STATUS">Change Product Status</option>
                <option value="SET_METAFIELD">Set Product Metafield</option>
              </select>
            </div>

            <div>
              <label htmlFor="rule-action-val" style={{ display: "block", fontSize: "13px", fontWeight: "600", marginBottom: "4px" }}>
                {actionType === "SET_STATUS"
                  ? "Target Status:"
                  : actionType === "SET_METAFIELD"
                    ? "Metafield (namespace.key=value):"
                    : "Tag Name:"}
              </label>
              {actionType === "SET_STATUS" ? (
                <select
                  id="rule-action-val"
                  value={actionValue}
                  onChange={(e) => setActionValue(e.target.value)}
                  style={{ width: "100%", boxSizing: "border-box", padding: "8px", borderRadius: "6px", border: "1px solid #c9cccf", fontSize: "14px" }}
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="DRAFT">DRAFT</option>
                  <option value="ARCHIVED">ARCHIVED</option>
                </select>
              ) : (
                <input
                  id="rule-action-val"
                  type="text"
                  value={actionValue}
                  onChange={(e) => setActionValue(e.target.value)}
                  placeholder={
                    actionType === "SET_METAFIELD"
                      ? "e.g. custom.badge=Low Stock"
                      : "e.g. low-stock or on-sale"
                  }
                  style={{ width: "100%", boxSizing: "border-box", padding: "8px", borderRadius: "6px", border: "1px solid #c9cccf", fontSize: "14px" }}
                />
              )}
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <s-button type="submit" variant="primary" {...(!allowAutomatedRules ? { disabled: true } : {})}>
              Create Automation Rule
            </s-button>
          </div>
        </form>
      </s-section>

      {/* Active Rules Table */}
      <s-section heading={`Configured Rules (${rules.length})`}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", flexWrap: "wrap", gap: "8px" }}>
          <span style={{ fontSize: "13px", color: "#6d7175" }}>
            Background scheduler runs automatically every 60s for due scheduled jobs, flash-sale auto-reverts, and recurring rules.
          </span>
          <s-button
            type="button"
            variant="secondary"
            onClick={() => schedulerFetcher.load("/api/scheduler")}
            {...(schedulerFetcher.state !== "idle" ? { disabled: true } : {})}
          >
            {schedulerFetcher.state !== "idle" ? (
              "Running..."
            ) : (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                <PlayIcon size={13} /> Run Scheduler Now
              </span>
            )}
          </s-button>
        </div>

        {schedulerFetcher.data?.success && (
          <div style={{ marginBottom: "12px" }}>
            <s-banner tone="success" heading="Scheduler Executed">
              <s-paragraph>
                Jobs run: {schedulerFetcher.data.executed?.length ?? 0}, Auto-reverts: {schedulerFetcher.data.reverted?.length ?? 0}, Recurring rules: {schedulerFetcher.data.rulesProcessed ?? 0} ({schedulerFetcher.data.productsUpdated ?? 0} products updated).
              </s-paragraph>
            </s-banner>
          </div>
        )}

        {rules.length === 0 ? (
          <s-box padding="loose" background="subdued" borderRadius="base">
            <s-paragraph>No automated rules configured yet. Create your first rule above.</s-paragraph>
          </s-box>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: "14px" }}>
              <thead>
                <tr style={{ borderBottom: "2px solid #e1e3e5", background: "#f6f6f7" }}>
                  <th style={{ padding: "10px" }}>Rule Name</th>
                  <th style={{ padding: "10px" }}>Trigger</th>
                  <th style={{ padding: "10px" }}>Condition</th>
                  <th style={{ padding: "10px" }}>Action</th>
                  <th style={{ padding: "10px" }}>Executions</th>
                  <th style={{ padding: "10px" }}>Status</th>
                  <th style={{ padding: "10px", textAlign: "right" }}>Controls</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.id} style={{ borderBottom: "1px solid #e1e3e5" }}>
                    <td style={{ padding: "10px", fontWeight: "600" }}>{rule.name}</td>
                    <td style={{ padding: "10px", fontSize: "12px", color: "#5c5f62" }}>
                      {rule.trigger === "RECURRING"
                        ? `Recurring (${rule.scheduleInterval || "DAILY"})`
                        : "On Product Update"}
                      {rule.trigger === "RECURRING" && rule.nextRunAt && (
                        <div style={{ fontSize: "11px", color: "#6d7175" }}>
                          Next: {new Date(rule.nextRunAt).toLocaleString()}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: "10px", color: "#5c5f62" }}>{formatConditionLabel(rule)}</td>
                    <td style={{ padding: "10px", color: "#008060", fontWeight: "500" }}>{formatActionLabel(rule)}</td>
                    <td style={{ padding: "10px" }}>
                      {rule.executionsCount}
                      {rule.lastTriggeredAt && (
                        <div style={{ fontSize: "11px", color: "#6d7175" }}>
                          Last: {new Date(rule.lastTriggeredAt).toLocaleDateString()}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: "10px" }}>
                      <span
                        style={{
                          padding: "3px 8px",
                          borderRadius: "12px",
                          fontSize: "12px",
                          fontWeight: "bold",
                          color: rule.enabled ? "#108043" : "#5c5f62",
                        }}
                      >
                        {rule.enabled ? "ACTIVE" : "PAUSED"}
                      </span>
                    </td>
                    <td style={{ padding: "10px", textAlign: "right" }}>
                      <div style={{ display: "inline-flex", gap: "8px" }}>
                        <s-button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            fetcher.submit(
                              JSON.stringify({ id: rule.id, enabled: !rule.enabled }),
                              {
                                method: "PATCH",
                                action: "/api/rules",
                                encType: "application/json",
                              }
                            );
                          }}
                        >
                          {rule.enabled ? "Pause" : "Enable"}
                        </s-button>
                        <s-button
                          type="button"
                          tone="critical"
                          onClick={() => {
                            fetcher.submit(JSON.stringify({ id: rule.id }), {
                              method: "DELETE",
                              action: "/api/rules",
                              encType: "application/json",
                            });
                          }}
                        >
                          Delete
                        </s-button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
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

