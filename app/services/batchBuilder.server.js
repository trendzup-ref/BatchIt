/**
 * Shared helpers to build Shopify mutation payloads and bulk operation templates
 * for both synchronous (smallBatch) and asynchronous (bigBatch) execution.
 */

/**
 * Resolves dynamic placeholders like {{title}}, {{vendor}}, {{price}}, {{sku}}, {{tags}}, {{status}}
 * against a Shopify product snapshot.
 */
function resolveMetafieldTemplate(template, product) {
  if (!template) return "";
  const firstVariant = product?.variants?.nodes?.[0] || {};
  const replacements = {
    "{{title}}": product?.title || "",
    "{{vendor}}": product?.vendor || "",
    "{{status}}": product?.status || "",
    "{{tags}}": Array.isArray(product?.tags) ? product.tags.join(", ") : "",
    "{{price}}": firstVariant.price || "0.00",
    "{{compare_at_price}}": firstVariant.compareAtPrice || "",
    "{{sku}}": firstVariant.sku || "",
  };

  let output = String(template);
  for (const [token, val] of Object.entries(replacements)) {
    output = output.replaceAll(token, val);
  }
  return output;
}

/**
 * Builds mutation inputs for a list of products given their current snapshots and requested changes.
 *
 * @param {Array<string>} productIds
 * @param {Array<object>} currentProducts - Snapshots from getProductsByIds
 * @param {object} changes
 * @param {string} jobType
 * @param {Map<string, object|null>} [metafieldSnapshotMap]
 * @returns {Array<object>}
 */
export function buildMutationInputs(
  productIds,
  currentProducts,
  changes = {},
  jobType = "CUSTOM",
  metafieldSnapshotMap = null
) {
  const isPriceJob = jobType === "PRICE_UPDATE" || Boolean(changes.priceAdjustment);
  const isComparePriceJob = Boolean(changes.compareAtPriceAdjustment);
  const isSkuJob = Boolean(changes.skuAdjustment);
  const isMetafieldJob = jobType === "METAFIELD_UPDATE" || Boolean(changes.metafieldUpdate);

  return productIds.map((id) => {
    const original = currentProducts.find((p) => p.id === id);

    // Scenario M: Metafield Set / Template / Append / Delete
    if (isMetafieldJob && changes.metafieldUpdate) {
      const {
        mode = "SET",
        namespace = "custom",
        key = "",
        type = "single_line_text_field",
        value = "",
        separator = ", ",
      } = changes.metafieldUpdate;

      if (mode === "DELETE") {
        return {
          productId: id,
          metafieldDelete: {
            ownerId: id,
            namespace: namespace.trim(),
            key: key.trim(),
          },
        };
      }

      let resolvedValue = String(value ?? "");
      if (mode === "TEMPLATE") {
        resolvedValue = resolveMetafieldTemplate(resolvedValue, original);
      } else if (mode === "APPEND") {
        const existingMf = metafieldSnapshotMap?.get(id);
        const existingVal = existingMf?.value ? String(existingMf.value) : "";
        const addition = resolveMetafieldTemplate(resolvedValue, original);
        resolvedValue = existingVal ? `${existingVal}${separator}${addition}` : addition;
      }

      return {
        productId: id,
        metafieldSet: {
          ownerId: id,
          namespace: namespace.trim(),
          key: key.trim(),
          type,
          value: resolvedValue,
        },
      };
    }

    // Scenario B1: Compare-at-Price Adjustment
    if (isComparePriceJob && original?.variants?.nodes) {
      const adj = changes.compareAtPriceAdjustment || {};
      const mode = adj.mode || "COPY_PRICE"; // "COPY_PRICE" | "PERCENT" | "FIXED" | "CLEAR"
      const adjValue = parseFloat(adj.value || "0");
      const roundTo = adj.roundTo;

      const updatedVariants = original.variants.nodes.map((v) => {
        if (mode === "CLEAR") {
          return { id: v.id, compareAtPrice: null };
        }

        let newComparePrice = parseFloat(v.price || "0");
        if (mode === "COPY_PRICE") {
          newComparePrice = parseFloat(v.price || "0");
        } else if (mode === "FIXED") {
          newComparePrice = Math.max(0, adjValue);
        } else if (mode === "PERCENT") {
          const base = v.compareAtPrice ? parseFloat(v.compareAtPrice) : parseFloat(v.price || "0");
          newComparePrice = Math.max(0, base + base * (adjValue / 100));
        }

        if (mode !== "COPY_PRICE") {
          if (roundTo === "0.99") {
            newComparePrice = Math.floor(newComparePrice) + 0.99;
          } else if (roundTo === "0.00") {
            newComparePrice = Math.round(newComparePrice);
          }
        }

        return {
          id: v.id,
          compareAtPrice: newComparePrice.toFixed(2),
        };
      });

      return {
        productId: id,
        variants: updatedVariants,
      };
    }

    // Scenario B2: SKU Adjustment
    if (isSkuJob && original?.variants?.nodes) {
      const skuAdj = changes.skuAdjustment || {};
      const mode = skuAdj.mode || "PREFIX"; // "PREFIX" | "SUFFIX" | "REPLACE" | "SET" | "CLEAR"
      const value = skuAdj.value ?? "";
      const findText = skuAdj.findText ?? "";
      const replaceText = skuAdj.replaceText ?? "";
      const variantCount = original.variants.nodes.length;

      const updatedVariants = original.variants.nodes.map((v, idx) => {
        const currentSku = v.sku || "";
        let newSku = currentSku;

        if (mode === "PREFIX") {
          newSku = `${value}${currentSku}`;
        } else if (mode === "SUFFIX") {
          newSku = `${currentSku}${value}`;
        } else if (mode === "REPLACE") {
          newSku = findText ? currentSku.replaceAll(findText, replaceText) : currentSku;
        } else if (mode === "SET") {
          newSku = variantCount > 1 ? `${value}-${idx + 1}` : value;
        } else if (mode === "CLEAR") {
          newSku = "";
        }

        return {
          id: v.id,
          inventoryItem: {
            sku: newSku,
          },
        };
      });

      return {
        productId: id,
        variants: updatedVariants,
      };
    }

    // Scenario B: Price Adjustment
    if (isPriceJob && original?.variants?.nodes) {
      const adjustment = changes.priceAdjustment || {};
      const adjType = adjustment.type || "PERCENT"; // "PERCENT" | "FIXED" | "FIXED_SET"
      const adjValue = parseFloat(adjustment.value || "0");
      const roundTo = adjustment.roundTo; // e.g. "0.99" | "0.00"

      const updatedVariants = original.variants.nodes.map((v) => {
        const currentPrice = parseFloat(v.price || "0");
        let newPrice = currentPrice;

        if (adjType === "PERCENT") {
          newPrice = currentPrice + currentPrice * (adjValue / 100);
        } else if (adjType === "FIXED") {
          newPrice = currentPrice + adjValue;
        } else if (adjType === "FIXED_SET") {
          newPrice = adjValue;
        }

        newPrice = Math.max(0, newPrice);

        if (roundTo === "0.99") {
          newPrice = Math.floor(newPrice) + 0.99;
        } else if (roundTo === "0.00") {
          newPrice = Math.round(newPrice);
        }

        return {
          id: v.id,
          price: newPrice.toFixed(2),
        };
      });

      return {
        productId: id,
        variants: updatedVariants,
      };
    }

    // Scenario C: Standard Product Updates (tags, status, title, vendor, text replace)
    const input = { id };

    if (changes.status) {
      input.status = changes.status;
    }

    if (changes.title) {
      input.title = changes.title;
    }

    if (changes.vendor) {
      input.vendor = changes.vendor;
    }

    // Text Find & Replace (Title & Description)
    if (changes.textReplace) {
      const { findText = "", replaceText = "", targetField = "TITLE" } = changes.textReplace;

      if (findText) {
        if ((targetField === "TITLE" || targetField === "BOTH") && original?.title) {
          input.title = original.title.replaceAll(findText, replaceText);
        }
        if ((targetField === "DESCRIPTION" || targetField === "BOTH") && original?.descriptionHtml) {
          input.descriptionHtml = original.descriptionHtml.replaceAll(findText, replaceText);
        }
      }
    }

    if (changes.tagsToAdd || changes.tagsToRemove) {
      const existingTags = original ? [...original.tags] : [];
      let updatedTags = existingTags;

      if (changes.tagsToAdd) {
        updatedTags = Array.from(new Set([...updatedTags, ...changes.tagsToAdd]));
      }
      if (changes.tagsToRemove) {
        updatedTags = updatedTags.filter((t) => !changes.tagsToRemove.includes(t));
      }
      input.tags = updatedTags;
    }

    return input;
  });
}

/**
 * Formats mutationInputs into JSONL rows and selects the matching Shopify Bulk Operation GraphQL mutation.
 *
 * @param {Array<object>} mutationInputs
 * @returns {{ bulkMutation: string, jsonlRows: Array<object> }}
 */
export function buildBulkOperationPayload(mutationInputs) {
  const first = mutationInputs[0] || {};

  if (first.metafieldSet) {
    const bulkMutation = `mutation call($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields { id namespace key value }
        userErrors { field message code }
      }
    }`;
    const jsonlRows = mutationInputs
      .filter((m) => m.metafieldSet?.namespace && m.metafieldSet?.key)
      .map((m) => ({ metafields: [m.metafieldSet] }));
    return { bulkMutation, jsonlRows };
  }

  if (first.metafieldDelete) {
    const bulkMutation = `mutation call($metafields: [MetafieldIdentifierInput!]!) {
      metafieldsDelete(metafields: $metafields) {
        deletedMetafields { ownerId namespace key }
        userErrors { field message }
      }
    }`;
    const jsonlRows = mutationInputs
      .filter((m) => m.metafieldDelete?.namespace && m.metafieldDelete?.key)
      .map((m) => ({ metafields: [m.metafieldDelete] }));
    return { bulkMutation, jsonlRows };
  }

  if (first.variants && first.productId) {
    const bulkMutation = `mutation call($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) {
        product { id title }
        userErrors { message field }
      }
    }`;
    const jsonlRows = mutationInputs.map((m) => ({
      productId: m.productId,
      variants: m.variants,
    }));
    return { bulkMutation, jsonlRows };
  }

  const bulkMutation = `mutation call($input: ProductInput!) {
    productUpdate(input: $input) {
      product { id title }
      userErrors { message field }
    }
  }`;
  const jsonlRows = mutationInputs.map((input) => ({ input }));
  return { bulkMutation, jsonlRows };
}

