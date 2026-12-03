import prisma from "../db.server";
import { getStoreSubscription } from "./subscription.server";
import { updateProduct, setMetafield } from "./smallBatch.server";
import { getAllMatchingProductIds, getProductsByIds } from "./products.server";

/**
 * Computes the next scheduled execution timestamp for a recurring rule.
 *
 * @param {string} interval - "HOURLY" | "DAILY" | "WEEKLY"
 * @param {Date} [fromDate=new Date()]
 * @returns {Date}
 */
export function computeNextRunAt(interval = "DAILY", fromDate = new Date()) {
  const next = new Date(fromDate);
  if (interval === "HOURLY") {
    next.setHours(next.getHours() + 1);
  } else if (interval === "WEEKLY") {
    next.setDate(next.getDate() + 7);
  } else {
    next.setDate(next.getDate() + 1);
  }
  return next;
}

/**
 * Evaluates a single rule's condition against a Shopify product object.
 *
 * @param {object} rule
 * @param {object} product
 * @returns {boolean}
 */
export function matchesAutomationCondition(rule, product) {
  if (!rule || !product) return false;

  const { conditionField, conditionOperator, conditionValue } = rule;

  if (conditionField === "IS_ON_SALE") {
    const variants = product.variants?.nodes || [];
    return variants.some((v) => {
      const price = parseFloat(v.price || "0");
      const compareAt = parseFloat(v.compareAtPrice || "0");
      return compareAt > 0 && compareAt > price;
    });
  }

  if (conditionField === "totalInventory") {
    const inv = Number(product.totalInventory ?? 0);
    const target = Number(conditionValue ?? 0);
    if (isNaN(inv) || isNaN(target)) return false;

    if (conditionOperator === "LT") return inv < target;
    if (conditionOperator === "LTE") return inv <= target;
    if (conditionOperator === "GT") return inv > target;
    if (conditionOperator === "GTE") return inv >= target;
    return inv === target;
  }

  if (conditionField === "status") {
    return (product.status || "").toUpperCase() === (conditionValue || "").toUpperCase();
  }

  return false;
}

/**
 * Applies a single automation rule to a product if its condition matches and the change isn't already present.
 */
async function applyRuleToProduct(admin, shop, rule, product) {
  if (!matchesAutomationCondition(rule, product)) return false;

  const currentTags = Array.isArray(product.tags) ? product.tags : [];
  const input = { id: product.id };
  let needsMutation = false;
  let metafieldPayload = null;

  if (rule.actionType === "ADD_TAG" && rule.actionValue) {
    if (!currentTags.includes(rule.actionValue)) {
      input.tags = [...currentTags, rule.actionValue];
      needsMutation = true;
    }
  } else if (rule.actionType === "REMOVE_TAG" && rule.actionValue) {
    if (currentTags.includes(rule.actionValue)) {
      input.tags = currentTags.filter((t) => t !== rule.actionValue);
      needsMutation = true;
    }
  } else if (rule.actionType === "SET_STATUS" && rule.actionValue) {
    const targetStatus = rule.actionValue.toUpperCase();
    if ((product.status || "").toUpperCase() !== targetStatus) {
      input.status = targetStatus;
      needsMutation = true;
    }
  } else if (rule.actionType === "SET_METAFIELD" && rule.actionValue) {
    try {
      const parsed = JSON.parse(rule.actionValue);
      if (parsed?.namespace && parsed?.key) {
        metafieldPayload = {
          ownerId: product.id,
          namespace: String(parsed.namespace).trim(),
          key: String(parsed.key).trim(),
          type: parsed.type || "single_line_text_field",
          value: String(parsed.value ?? ""),
        };
        needsMutation = true;
      }
    } catch {
      // Fallback: "namespace.key=value"
      const [nsKey, ...rest] = String(rule.actionValue).split("=");
      const [ns, key] = (nsKey || "").split(".");
      if (ns && key) {
        metafieldPayload = {
          ownerId: product.id,
          namespace: ns.trim(),
          key: key.trim(),
          type: "single_line_text_field",
          value: rest.join("=").trim(),
        };
        needsMutation = true;
      }
    }
  }

  if (!needsMutation) return false;

  if (metafieldPayload) {
    await setMetafield(admin, metafieldPayload);
  } else {
    await updateProduct(admin, input);
  }

  await prisma.automationRule.update({
    where: { id: rule.id },
    data: {
      executionsCount: { increment: 1 },
      lastTriggeredAt: new Date(),
    },
  });

  await prisma.batchJob.create({
    data: {
      shop,
      name: `Auto-Rule: ${rule.name}`,
      jobType: metafieldPayload
        ? "METAFIELD_UPDATE"
        : rule.actionType === "SET_STATUS"
          ? "STATUS_UPDATE"
          : "TAG_UPDATE",
      status: "COMPLETED",
      totalItems: 1,
      processedItems: 1,
      completedAt: new Date(),
      items: {
        create: [
          {
            resourceId: product.id,
            resourceType: "Product",
            resourceTitle: product.title || "Unknown",
            status: "SUCCESS",
            previousState: {
              status: product.status,
              tags: currentTags,
            },
            newState: metafieldPayload ? { metafieldSet: metafieldPayload } : input,
            processedAt: new Date(),
          },
        ],
      },
    },
  });

  return true;
}

/**
 * Evaluates all enabled event-driven AutomationRules for a store when a product is updated.
 * Includes idempotency checks to prevent infinite webhook loops.
 *
 * @param {object} admin - Shopify Admin GraphQL client
 * @param {string} shop
 * @param {object} product - Full product node from getProductsByIds
 */
export async function evaluateProductRules(admin, shop, product) {
  if (!admin || !shop || !product?.id) return { applied: 0 };

  const { plan } = await getStoreSubscription(shop);
  if (!plan.allowAutomatedRecurringRules) {
    return { applied: 0, skippedReason: "PLAN_NOT_ELIGIBLE" };
  }

  const rules = await prisma.automationRule.findMany({
    where: { shop, enabled: true, trigger: "PRODUCT_UPDATE" },
    orderBy: { createdAt: "asc" },
  });

  if (rules.length === 0) return { applied: 0 };

  let applied = 0;

  for (const rule of rules) {
    try {
      const didApply = await applyRuleToProduct(admin, shop, rule, product);
      if (didApply) applied++;
    } catch (err) {
      console.error(`[automation] Rule ${rule.id} failed for ${product.id}:`, err);
    }
  }

  return { applied };
}

/**
 * Runs all due RECURRING AutomationRules for a store and advances their nextRunAt timestamp.
 *
 * @param {object} admin
 * @param {string} shop
 */
export async function processDueRecurringRules(admin, shop) {
  const { plan } = await getStoreSubscription(shop);
  if (!plan.allowAutomatedRecurringRules) {
    return { rulesProcessed: 0, productsUpdated: 0 };
  }

  const now = new Date();
  const dueRules = await prisma.automationRule.findMany({
    where: {
      shop,
      enabled: true,
      trigger: "RECURRING",
      OR: [{ nextRunAt: { lte: now } }, { nextRunAt: null }],
    },
    take: 10,
  });

  if (dueRules.length === 0) {
    return { rulesProcessed: 0, productsUpdated: 0 };
  }

  // Fetch up to 250 store products once to evaluate all due recurring rules
  const productIds = await getAllMatchingProductIds(admin, null, 250);
  const products = productIds.length > 0 ? await getProductsByIds(admin, productIds) : [];

  let productsUpdated = 0;

  for (const rule of dueRules) {
    try {
      for (const product of products) {
        const didApply = await applyRuleToProduct(admin, shop, rule, product);
        if (didApply) productsUpdated++;
      }

      await prisma.automationRule.update({
        where: { id: rule.id },
        data: {
          nextRunAt: computeNextRunAt(rule.scheduleInterval || "DAILY", now),
          lastTriggeredAt: now,
        },
      });
    } catch (err) {
      console.error(`[automation] Recurring rule ${rule.id} failed:`, err);
    }
  }

  return { rulesProcessed: dueRules.length, productsUpdated };
}
