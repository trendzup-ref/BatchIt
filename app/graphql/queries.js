/**
 * GraphQL queries for product fetching, filtering, and bulk exports
 */

// --- 1. Cursor-Paginated Product Query for Merchant UI ---
export const GET_PRODUCTS_PAGINATED_QUERY = `#graphql
  query GetProductsPaginated(
    $first: Int
    $last: Int
    $after: String
    $before: String
    $query: String
    $sortKey: ProductSortKeys
    $reverse: Boolean
  ) {
    products(
      first: $first
      last: $last
      after: $after
      before: $before
      query: $query
      sortKey: $sortKey
      reverse: $reverse
    ) {
      pageInfo {
        hasNextPage
        hasPreviousPage
        startCursor
        endCursor
      }
      edges {
        cursor
        node {
          id
          title
          handle
          status
          vendor
          productType
          tags
          totalInventory
          featuredImage {
            id
            url
            altText
          }
          variants(first: 20) {
            nodes {
              id
              title
              price
              compareAtPrice
              inventoryQuantity
              sku
            }
          }
        }
      }
    }
  }
`;

// --- 2. Query Specific Products by ID (for batch verification & snapshotting) ---
export const GET_PRODUCTS_BY_IDS_QUERY = `#graphql
  query GetProductsByIds($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product {
        id
        title
        descriptionHtml
        status
        tags
        vendor
        totalInventory
        variants(first: 50) {
          nodes {
            id
            title
            sku
            price
            compareAtPrice
            inventoryItem {
              id
              inventoryLevels(first: 20) {
                nodes {
                  location {
                    id
                  }
                  quantities(names: ["available"]) {
                    quantity
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;

// --- 3. Query Specific Product Metafield by IDs (for metafield rollback snapshots) ---
export const GET_PRODUCT_METAFIELDS_BY_IDS_QUERY = `#graphql
  query GetProductMetafieldsByIds($ids: [ID!]!, $namespace: String!, $key: String!) {
    nodes(ids: $ids) {
      ... on Product {
        id
        metafield(namespace: $namespace, key: $key) {
          id
          namespace
          key
          type
          value
        }
      }
    }
  }
`;

// --- 4. Products Count Query ---
export const GET_PRODUCTS_COUNT_QUERY = `#graphql
  query GetProductsCount($query: String) {
    productsCount(query: $query) {
      count
    }
  }
`;

// --- 5. Resolve Parent Product ID from InventoryItem ID (for inventory_levels/update webhook) ---
export const GET_PRODUCT_BY_INVENTORY_ITEM_QUERY = `#graphql
  query GetProductByInventoryItem($id: ID!) {
    inventoryItem(id: $id) {
      id
      variant {
        id
        product {
          id
        }
      }
    }
  }
`;
