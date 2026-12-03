import {
  GET_PRODUCTS_PAGINATED_QUERY,
  GET_PRODUCTS_BY_IDS_QUERY,
  GET_PRODUCT_METAFIELDS_BY_IDS_QUERY,
  GET_PRODUCTS_COUNT_QUERY,
  GET_PRODUCT_BY_INVENTORY_ITEM_QUERY,
} from "../graphql/queries";

/**
 * Fetch a paginated list of products supporting search filters and forward/backward pagination
 *
 * @param {object} admin - Authenticated Shopify admin client from authenticate.admin(request)
 * @param {object} options
 * @param {number} [options.limit=25] - Number of items to fetch (max 250)
 * @param {string} [options.after] - End cursor of previous page (for next page)
 * @param {string} [options.before] - Start cursor of current page (for previous page)
 * @param {string} [options.query] - Shopify search query (e.g. "status:active tag:summer")
 * @param {string} [options.sortKey="TITLE"] - ProductSortKeys (TITLE, CREATED_AT, UPDATED_AT, etc.)
 * @param {boolean} [options.reverse=false] - Reverse sort order
 */
export async function getPaginatedProducts(admin, options = {}) {
  const {
    limit = 25,
    after = null,
    before = null,
    query = null,
    sortKey = "TITLE",
    reverse = false,
  } = options;

  // Setup cursor pagination variables
  const variables = {
    query,
    sortKey,
    reverse,
  };

  if (before) {
    variables.last = limit;
    variables.before = before;
  } else {
    variables.first = limit;
    variables.after = after;
  }

  const response = await admin.graphql(GET_PRODUCTS_PAGINATED_QUERY, {
    variables,
  });

  const json = await response.json();

  if (json.errors && json.errors.length > 0) {
    throw new Error(
      `GraphQL error fetching products: ${json.errors.map((e) => e.message).join(", ")}`
    );
  }

  const data = json.data?.products;

  return {
    products: data?.edges?.map((edge) => edge.node) || [],
    pageInfo: data?.pageInfo || {
      hasNextPage: false,
      hasPreviousPage: false,
      startCursor: null,
      endCursor: null,
    },
  };
}

/**
 * Fetch a list of specific products by their IDs (useful for pre-batch snapshots)
 *
 * @param {object} admin - Authenticated Shopify admin client
 * @param {Array<string>} ids - Array of GraphQL IDs ['gid://shopify/Product/123']
 */
export async function getProductsByIds(admin, ids) {
  if (!ids || ids.length === 0) return [];
  const results = [];

  for (let i = 0; i < ids.length; i += 250) {
    const chunk = ids.slice(i, i + 250);
    const response = await admin.graphql(GET_PRODUCTS_BY_IDS_QUERY, {
      variables: { ids: chunk },
    });

    const json = await response.json();
    if (json.errors?.length) {
      throw new Error(
        `Failed to fetch products: ${json.errors.map((e) => e.message).join(", ")}`
      );
    }
    if (json.data?.nodes) {
      results.push(...json.data.nodes.filter(Boolean));
    }
  }

  return results;
}

/**
 * Fetch a specific metafield (namespace + key) for a list of product IDs (chunked by 250)
 *
 * @param {object} admin
 * @param {Array<string>} ids
 * @param {string} namespace
 * @param {string} key
 * @returns {Promise<Map<string, object|null>>}
 */
export async function getProductMetafieldsByIds(admin, ids, namespace, key) {
  const map = new Map();
  if (!ids || ids.length === 0 || !namespace || !key) return map;

  for (let i = 0; i < ids.length; i += 250) {
    const chunk = ids.slice(i, i + 250);
    const response = await admin.graphql(GET_PRODUCT_METAFIELDS_BY_IDS_QUERY, {
      variables: { ids: chunk, namespace, key },
    });
    const json = await response.json();
    for (const node of json.data?.nodes || []) {
      if (node?.id) {
        map.set(node.id, node.metafield || null);
      }
    }
  }

  return map;
}

/**
 * Fetch total product count matching a query
 *
 * @param {object} admin
 * @param {string} [query]
 */
export async function getProductsCount(admin, query = null) {
  try {
    const response = await admin.graphql(GET_PRODUCTS_COUNT_QUERY, {
      variables: { query },
    });
    const json = await response.json();
    return json.data?.productsCount?.count ?? 0;
  } catch (err) {
    console.error("Failed to fetch products count:", err);
    return 0;
  }
}

/**
 * Fetch all matching product IDs for storewide operations (up to 250 per page)
 *
 * @param {object} admin
 * @param {string} [query]
 * @param {number} [limit=250]
 */
export async function getAllMatchingProductIds(admin, query = null, limit = 250) {
  const ids = [];
  let hasNext = true;
  let cursor = null;

  while (hasNext && ids.length < limit) {
    const response = await admin.graphql(GET_PRODUCTS_PAGINATED_QUERY, {
      variables: {
        first: Math.min(50, limit - ids.length),
        after: cursor,
        query,
      },
    });

    const json = await response.json();
    const data = json.data?.products;
    const edges = data?.edges || [];

    for (const edge of edges) {
      if (edge.node?.id) ids.push(edge.node.id);
    }

    hasNext = data?.pageInfo?.hasNextPage && ids.length < limit;
    cursor = data?.pageInfo?.endCursor;
  }

  return ids;
}

/**
 * Resolve the parent Product GID for a given Shopify InventoryItem ID
 *
 * @param {object} admin
 * @param {string|number} inventoryItemId
 * @returns {Promise<string|null>}
 */
export async function getProductIdByInventoryItemId(admin, inventoryItemId) {
  if (!inventoryItemId) return null;
  const gid = String(inventoryItemId).startsWith("gid://shopify/InventoryItem/")
    ? String(inventoryItemId)
    : `gid://shopify/InventoryItem/${inventoryItemId}`;

  try {
    const response = await admin.graphql(GET_PRODUCT_BY_INVENTORY_ITEM_QUERY, {
      variables: { id: gid },
    });
    const json = await response.json();
    return json.data?.inventoryItem?.variant?.product?.id || null;
  } catch (err) {
    console.error("Failed to resolve product from inventoryItem:", err);
    return null;
  }
}
