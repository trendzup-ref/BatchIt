/**
 * Zero-dependency parser and serializer for CSV and JSONL import/export files.
 * Supports standard CSV with quotes, commas, escaped quotes (""), and multiline fields.
 */

/**
 * Parse a CSV string into an array of objects.
 * Expects the first line to contain column headers.
 * Supported headers include:
 * id / product_id (Shopify GID or numerical ID),
 * title, status, vendor, tags (comma or pipe separated),
 * price, compare_at_price
 *
 * @param {string} csvText
 * @returns {Array<object>} Array of parsed row objects
 */
export function parseCSV(csvText) {
  if (!csvText || typeof csvText !== "string") return [];

  const rows = [];
  let currentRow = [];
  let currentField = "";
  let inQuotes = false;

  const normalized = csvText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  for (let i = 0; i < normalized.length; i++) {
    const char = normalized[i];
    const nextChar = normalized[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        // Escaped quote: "" -> "
        currentField += '"';
        i++;
      } else {
        // Toggle quote state
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      // End of field
      currentRow.push(currentField.trim());
      currentField = "";
    } else if (char === "\n" && !inQuotes) {
      // End of row
      currentRow.push(currentField.trim());
      if (currentRow.some((val) => val.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = "";
    } else {
      currentField += char;
    }
  }

  // Last field/row if not terminated by newline
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((val) => val.length > 0)) {
      rows.push(currentRow);
    }
  }

  if (rows.length < 2) return [];

  // Normalize headers (lowercase, trimmed, strip quotes/spaces)
  const headers = rows[0].map((h) =>
    h.toLowerCase().replace(/['"]/g, "").trim()
  );

  const parsedItems = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    const item = {};
    for (let c = 0; c < headers.length; c++) {
      const header = headers[c];
      const val = row[c] !== undefined ? row[c] : "";
      item[header] = val;
    }
    parsedItems.push(item);
  }

  return parsedItems;
}

/**
 * Parse a JSONL (Newline Delimited JSON) string into an array of objects.
 *
 * @param {string} jsonlText
 * @returns {Array<object>}
 */
export function parseJSONL(jsonlText) {
  if (!jsonlText || typeof jsonlText !== "string") return [];

  const lines = jsonlText.split(/\r?\n/);
  const items = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === "object") {
        items.push(obj);
      }
    } catch (err) {
      console.warn(`[parseJSONL] Failed to parse line ${i + 1}:`, err.message);
    }
  }

  return items;
}

/**
 * Normalizes an imported row from CSV or JSONL into a structured Shopify batch instruction.
 * Resolves product ID, tags, price, status, title, vendor.
 *
 * @param {object} raw
 * @returns {object|null}
 */
export function normalizeImportedItem(raw) {
  if (!raw || typeof raw !== "object") return null;

  // Resolve product ID (handle GID or raw numerical ID)
  let rawId =
    raw.id ||
    raw.product_id ||
    raw["product id"] ||
    raw.productId ||
    raw.gid ||
    "";
  rawId = String(rawId).trim();
  if (!rawId) return null;

  const id = rawId.startsWith("gid://shopify/Product/")
    ? rawId
    : `gid://shopify/Product/${rawId}`;

  const item = { id };

  // Status
  const status = (raw.status || "").toUpperCase();
  if (["ACTIVE", "DRAFT", "ARCHIVED"].includes(status)) {
    item.status = status;
  }

  // Title
  if (raw.title && String(raw.title).trim()) {
    item.title = String(raw.title).trim();
  }

  // Vendor
  if (raw.vendor !== undefined && String(raw.vendor).trim()) {
    item.vendor = String(raw.vendor).trim();
  }

  // Tags (can be comma-separated or pipe-separated in CSV)
  if (raw.tags !== undefined) {
    if (Array.isArray(raw.tags)) {
      item.tags = raw.tags.map((t) => String(t).trim()).filter(Boolean);
    } else {
      const tagStr = String(raw.tags);
      item.tags = tagStr
        .split(/[,|]/)
        .map((t) => t.trim())
        .filter(Boolean);
    }
  }

  // Price adjustment or fixed price
  const priceVal = raw.price !== undefined && raw.price !== "" ? parseFloat(raw.price) : null;
  if (priceVal !== null && !isNaN(priceVal) && priceVal >= 0) {
    item.price = priceVal;
  }

  const comparePriceVal =
    raw.compare_at_price !== undefined && raw.compare_at_price !== ""
      ? parseFloat(raw.compare_at_price)
      : null;
  if (comparePriceVal !== null && !isNaN(comparePriceVal) && comparePriceVal >= 0) {
    item.compareAtPrice = comparePriceVal;
  }

  return item;
}
