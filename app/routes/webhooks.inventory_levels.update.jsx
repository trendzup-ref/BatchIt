import { authenticate } from "../shopify.server";
import {
  getProductIdByInventoryItemId,
  getProductsByIds,
} from "../services/products.server";
import { evaluateProductRules } from "../services/automation.server";

export const action = async ({ request }) => {
  const { admin, shop, topic, payload } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  try {
    const inventoryItemId = payload?.inventory_item_id;
    if (admin && inventoryItemId) {
      const productId = await getProductIdByInventoryItemId(admin, inventoryItemId);
      if (productId) {
        const products = await getProductsByIds(admin, [productId]);
        const product = products[0];
        if (product) {
          await evaluateProductRules(admin, shop, product);
        }
      }
    }
  } catch (err) {
    console.error(`[Webhook] Error evaluating inventory automation rules for ${shop}:`, err);
  }

  return new Response(null, { status: 200 });
};

