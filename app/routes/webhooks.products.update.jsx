import { authenticate } from "../shopify.server";
import { getProductsByIds } from "../services/products.server";
import { evaluateProductRules } from "../services/automation.server";

export const action = async ({ request }) => {
  const { admin, shop, topic, payload } = await authenticate.webhook(request);

  console.log(`Received ${topic} Event for ${shop}`);

  try {
    // Support both standard products/update payload (payload.admin_graphql_api_id / payload.id)
    // and Shopify Event subscription payload (payload.product.id)
    const rawId =
      payload?.product?.id ||
      payload?.admin_graphql_api_id ||
      (payload?.id ? `gid://shopify/Product/${payload.id}` : null);

    if (admin && rawId) {
      const products = await getProductsByIds(admin, [rawId]);
      const product = products[0];
      if (product) {
        await evaluateProductRules(admin, shop, product);
      }
    }
  } catch (err) {
    console.error(`[Webhook] Error evaluating automation rules for ${shop}:`, err);
  }

  return new Response(null, { status: 200 });
};
