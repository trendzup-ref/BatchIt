/**
 * Plan Constants & Feature Matrix
 * Configured according to the BatchIt 3-Tier Plan Specification
 */

export const SUBSCRIPTION_TIERS = {
  FREE: "FREE",
  PRO: "PRO",
  PLUS: "PLUS",
};

export const PLANS = {
  [SUBSCRIPTION_TIERS.FREE]: {
    id: "FREE",
    name: "Tier 1: Free / Starter",
    shortName: "Free",
    price: 0,
    targetMerchant: "New stores testing the app",

    // Limits
    batchSizeLimit: 50, // Up to 25-50 products per bulk edit
    monthlyJobsLimit: 5, // 3-5 bulk jobs per month

    // Execution Modes
    allowSyncJobs: true, // Immediate/synchronous edits only
    allowAsyncJobs: false, // No background jobs
    allowScheduledJobs: false,

    // Undo / Rollback
    undoAllowed: false, // None (preview before applying only)
    undoRetentionDays: 0,
    allowExportRollbackData: false,
    allowImportFile: false,

    // Editable Fields
    // Basic fields: title, status (ACTIVE / DRAFT), vendor, tags, basic price
    allowedFields: [
      "title",
      "status",
      "vendor",
      "tags",
      "basic_price",
    ],

    // Filtering & Rules
    filteringMode: "MANUAL", // Manual checkbox selection only
    allowFormulaRules: false, // No "+10% price" formulas
    allowAutomatedRecurringRules: false,
  },

  [SUBSCRIPTION_TIERS.PRO]: {
    id: "PRO",
    name: "Tier 2: Growth / Pro",
    shortName: "Pro",
    price: 19.99,
    targetMerchant: "Active stores managing regular catalog updates",

    // Limits
    batchSizeLimit: 2500, // Up to 1,000-2,500 products per bulk edit
    monthlyJobsLimit: 100, // 50-100 bulk jobs per month

    // Execution Modes
    allowSyncJobs: true,
    allowAsyncJobs: true, // Asynchronous background jobs with live progress tracking
    allowScheduledJobs: false,

    // Undo / Rollback
    undoAllowed: true,
    undoRetentionDays: 7, // 1-click Undo for the last 7 days (snapshots stored in Neon)
    allowExportRollbackData: false,
    allowImportFile: true, // Import CSV/JSONL for Pro & Plus tiers

    // Editable Fields
    // Full fields: variant prices, compare-at prices, SKUs, metafields
    allowedFields: [
      "title",
      "status",
      "vendor",
      "tags",
      "basic_price",
      "variant_prices",
      "compareAtPrice",
      "skus",
      "metafields",
    ],

    // Filtering & Rules
    filteringMode: "SAVED_PRESETS_AND_FORMULAS", // Saved filter presets & rule-based formulas ("+10% price", "round to .99")
    allowFormulaRules: true,
    allowAutomatedRecurringRules: false,
  },

  [SUBSCRIPTION_TIERS.PLUS]: {
    id: "PLUS",
    name: "Tier 3: Scale / Plus",
    shortName: "Plus",
    price: 49.99,
    targetMerchant: "Large catalogs and high-volume teams",

    // Limits
    batchSizeLimit: Infinity, // Unlimited (powered by JSONL bulkOperationRunMutation)
    monthlyJobsLimit: Infinity, // Unlimited bulk jobs

    // Execution Modes
    allowSyncJobs: true,
    allowAsyncJobs: true,
    allowScheduledJobs: true, // High-priority background queue + scheduled bulk edits (e.g. weekend flash sales)

    // Undo / Rollback
    undoAllowed: true,
    undoRetentionDays: 30, // 30-day job history & full rollback
    allowExportRollbackData: true, // CSV/JSONL export of before/after values
    allowImportFile: true,

    // Editable Fields
    // Full fields + advanced metafield rules
    allowedFields: ["*"], // All fields permitted
    allowAdvancedMetafieldRules: true,

    // Filtering & Rules
    filteringMode: "COMPLEX_MULTI_CONDITION", // Complex multi-condition rules + automated recurring rules
    allowFormulaRules: true,
    allowAutomatedRecurringRules: true,
  },
};

/**
 * Helper to fetch the plan object by tier
 */
export function getPlan(tier = SUBSCRIPTION_TIERS.FREE) {
  return PLANS[tier] || PLANS[SUBSCRIPTION_TIERS.FREE];
}

/**
 * Check if a specific field modification is allowed under the given plan
 */
export function isFieldAllowed(tier, fieldName) {
  const plan = getPlan(tier);
  if (plan.allowedFields.includes("*")) return true;
  return plan.allowedFields.includes(fieldName);
}

/**
 * Validate a batch job request against plan limits
 */
export function validateJobAgainstPlan(tier, currentMonthlyJobsCount, requestedItemCount, requestedFields = []) {
  const plan = getPlan(tier);

  // 1. Check monthly job quota
  if (currentMonthlyJobsCount >= plan.monthlyJobsLimit) {
    return {
      allowed: false,
      reason: `Monthly bulk edit quota of ${plan.monthlyJobsLimit} jobs reached. Upgrade your plan to continue editing.`,
      code: "MONTHLY_QUOTA_EXCEEDED",
    };
  }

  // 2. Check batch size limit
  if (requestedItemCount > plan.batchSizeLimit) {
    return {
      allowed: false,
      reason: `Your ${plan.shortName} plan is limited to ${plan.batchSizeLimit} products per bulk edit (attempted: ${requestedItemCount}). Upgrade to edit larger batches.`,
      code: "BATCH_SIZE_EXCEEDED",
    };
  }

  // 3. Check field permissions
  for (const field of requestedFields) {
    if (!isFieldAllowed(tier, field)) {
      return {
        allowed: false,
        reason: `Editing "${field}" requires the ${plan.tier === SUBSCRIPTION_TIERS.FREE ? "Growth (Pro)" : "Scale (Plus)"} plan.`,
        code: "FIELD_NOT_PERMITTED",
      };
    }
  }

  return { allowed: true };
}
