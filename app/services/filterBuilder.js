/**
 * Compiles an array of multi-condition filter rules into a Shopify GraphQL `products(query: ...)` string.
 *
 * Supported fields:
 * - status (ACTIVE, DRAFT, ARCHIVED)
 * - vendor
 * - product_type
 * - tag (EQUALS, NOT_EQUALS)
 * - title (CONTAINS, EQUALS)
 * - sku
 * - inventory_total (EQUALS, GT, GTE, LT, LTE)
 */

function quoteValue(val) {
  const cleaned = String(val ?? "").replace(/'/g, "\\'").trim();
  return `'${cleaned}'`;
}

export function compileFilterConditions(conditions = []) {
  if (!Array.isArray(conditions) || conditions.length === 0) return "";

  const parts = [];

  for (const cond of conditions) {
    const field = cond?.field;
    const operator = cond?.operator || "EQUALS";
    const rawValue = String(cond?.value ?? "").trim();

    if (!field || !rawValue) continue;

    if (field === "status") {
      const val = rawValue.toLowerCase();
      if (operator === "NOT_EQUALS") {
        parts.push(`-status:${val}`);
      } else {
        parts.push(`status:${val}`);
      }
    } else if (field === "tag") {
      if (operator === "NOT_EQUALS") {
        parts.push(`-tag:${quoteValue(rawValue)}`);
      } else {
        parts.push(`tag:${quoteValue(rawValue)}`);
      }
    } else if (field === "vendor") {
      if (operator === "NOT_EQUALS") {
        parts.push(`-vendor:${quoteValue(rawValue)}`);
      } else {
        parts.push(`vendor:${quoteValue(rawValue)}`);
      }
    } else if (field === "product_type") {
      if (operator === "NOT_EQUALS") {
        parts.push(`-product_type:${quoteValue(rawValue)}`);
      } else {
        parts.push(`product_type:${quoteValue(rawValue)}`);
      }
    } else if (field === "title") {
      if (operator === "CONTAINS") {
        parts.push(`title:*${rawValue.replace(/\s+/g, "*")}*`);
      } else {
        parts.push(`title:${quoteValue(rawValue)}`);
      }
    } else if (field === "sku") {
      parts.push(`sku:${quoteValue(rawValue)}`);
    } else if (field === "inventory_total") {
      const num = parseInt(rawValue, 10);
      if (isNaN(num)) continue;
      if (operator === "GT") parts.push(`inventory_total:>${num}`);
      else if (operator === "GTE") parts.push(`inventory_total:>=${num}`);
      else if (operator === "LT") parts.push(`inventory_total:<${num}`);
      else if (operator === "LTE") parts.push(`inventory_total:<=${num}`);
      else parts.push(`inventory_total:${num}`);
    }
  }

  return parts.join(" ");
}

