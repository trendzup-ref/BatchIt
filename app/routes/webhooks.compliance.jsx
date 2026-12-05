import { authenticate } from "../shopify.server";
import prisma from "../db.server";

/**
 * Mandatory Shopify GDPR / Privacy Compliance Webhooks:
 * - customers/data_request
 * - customers/redact
 * - shop/redact
 *
 * `authenticate.webhook(request)` verifies the Shopify HMAC signature
 * and throws a 401 Response if invalid.
 */
export const action = async ({ request }) => {
  const { topic, shop } = await authenticate.webhook(request);

  if (topic === "SHOP_REDACT" && shop) {
    await prisma.$transaction([
      prisma.batchJob.deleteMany({ where: { shop } }),
      prisma.savedFilterPreset.deleteMany({ where: { shop } }),
      prisma.automationRule.deleteMany({ where: { shop } }),
      prisma.storeSubscription.deleteMany({ where: { shop } }),
      prisma.session.deleteMany({ where: { shop } }),
    ]);
  }

  // BatchIt does not store customer PII (only store/product/job data).
  // For CUSTOMERS_DATA_REQUEST and CUSTOMERS_REDACT, acknowledge with 200 OK.
  return new Response(null, { status: 200 });
};
