import {
  PRODUCT_UPDATE_MUTATION,
  PRODUCT_VARIANTS_BULK_UPDATE_MUTATION,
  METAFIELDS_SET_MUTATION,
  METAFIELDS_DELETE_MUTATION,
} from "../graphql/mutations";

/**
 * Updates a single product's core details (tags, status, title, vendor, etc.)
 *
 * @param {object} admin - Shopify Admin GraphQL client (from authenticate.admin(request))
 * @param {object} input - ProductInput object { id: "gid://shopify/Product/...", tags, status, ... }
 */
export async function updateProduct(admin, input) {
  const response = await admin.graphql(PRODUCT_UPDATE_MUTATION, {
    variables: { input },
  });

  const json = await response.json();
  const result = json.data?.productUpdate;

  if (result?.userErrors && result.userErrors.length > 0) {
    throw new Error(
      `Failed to update product: ${result.userErrors.map((e) => e.message).join(", ")}`
    );
  }

  return result?.product;
}

/**
 * Updates multiple variants for a given product (prices, compare-at prices, etc.)
 *
 * @param {object} admin - Shopify Admin GraphQL client
 * @param {string} productId - "gid://shopify/Product/123456"
 * @param {Array<object>} variants - Array of variant inputs [{ id, price, compareAtPrice }]
 */
export async function updateProductVariants(admin, productId, variants) {
  const response = await admin.graphql(PRODUCT_VARIANTS_BULK_UPDATE_MUTATION, {
    variables: {
      productId,
      variants,
    },
  });

  const json = await response.json();
  const result = json.data?.productVariantsBulkUpdate;

  if (result?.userErrors && result.userErrors.length > 0) {
    throw new Error(
      `Failed to update variants: ${result.userErrors.map((e) => e.message).join(", ")}`
    );
  }

  return result?.productVariants;
}

/**
 * Sets a metafield on a product or variant.
 *
 * @param {object} admin
 * @param {object} metafield - { ownerId, namespace, key, type, value }
 */
export async function setMetafield(admin, metafield) {
  const response = await admin.graphql(METAFIELDS_SET_MUTATION, {
    variables: { metafields: [metafield] },
  });
  const json = await response.json();
  const result = json.data?.metafieldsSet;

  if (result?.userErrors && result.userErrors.length > 0) {
    throw new Error(
      `Failed to set metafield: ${result.userErrors.map((e) => e.message).join(", ")}`
    );
  }

  return result?.metafields;
}

/**
 * Deletes a metafield from a product or variant.
 *
 * @param {object} admin
 * @param {object} identifier - { ownerId, namespace, key }
 */
export async function deleteMetafield(admin, identifier) {
  const response = await admin.graphql(METAFIELDS_DELETE_MUTATION, {
    variables: { metafields: [identifier] },
  });
  const json = await response.json();
  const result = json.data?.metafieldsDelete;

  if (result?.userErrors && result.userErrors.length > 0) {
    throw new Error(
      `Failed to delete metafield: ${result.userErrors.map((e) => e.message).join(", ")}`
    );
  }

  return result?.deletedMetafields;
}

/**
 * Process a small batch (1-50 items) sequentially or in controlled concurrency.
 * Supports standard ProductInput items, variant price updates, and inventory adjustments.
 *
 * @param {object} admin - Shopify Admin GraphQL client
 * @param {Array<object>} items - List of product update inputs or variant price objects
 * @param {function} [onProgress] - Optional callback(item, index, total)
 */
export async function processSmallBatch(admin, items, onProgress) {
  const results = {
    successful: [],
    failed: [],
  };

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    try {
      let updated;
      if (item.metafieldSet) {
        updated = await setMetafield(admin, item.metafieldSet);
      } else if (item.metafieldDelete) {
        updated = await deleteMetafield(admin, item.metafieldDelete);
      } else if (item.variants && item.productId) {
        // Variant price update
        updated = await updateProductVariants(admin, item.productId, item.variants);
      } else {
        // Standard product update
        updated = await updateProduct(admin, item);
      }
      results.successful.push({ id: item.id || item.productId, data: updated });
      if (onProgress) onProgress(item, i + 1, items.length);
    } catch (err) {
      results.failed.push({
        id: item.id || item.productId,
        error: err.message,
      });
    }
  }

  return results;
}
