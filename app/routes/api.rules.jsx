import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getStoreSubscription } from "../services/subscription.server";
import { computeNextRunAt } from "../services/automation.server";

/**
 * Route: /api/rules
 * GET: List automation rules for the authenticated store
 * POST: Create a new event-driven automation rule (Plus tier)
 * PATCH: Toggle rule enabled state
 * DELETE: Delete an automation rule
 */
export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const rules = await prisma.automationRule.findMany({
    where: { shop: session.shop },
    orderBy: { createdAt: "desc" },
  });
  return Response.json({ rules });
};

export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (request.method === "DELETE") {
    const { id } = body;
    if (!id) return Response.json({ error: "Rule ID is required" }, { status: 400 });
    await prisma.automationRule.deleteMany({ where: { id, shop } });
    return Response.json({ success: true });
  }

  if (request.method === "PATCH") {
    const { id, enabled } = body;
    if (!id) return Response.json({ error: "Rule ID is required" }, { status: 400 });
    await prisma.automationRule.updateMany({
      where: { id, shop },
      data: { enabled: Boolean(enabled) },
    });
    return Response.json({ success: true });
  }

  if (request.method === "POST") {
    const { subscription, plan } = await getStoreSubscription(shop);

    if (!plan.allowAutomatedRecurringRules) {
      return Response.json(
        {
          error: "Automated event-driven rules require the Scale (Plus) plan.",
          code: "FEATURE_NOT_PERMITTED",
          currentTier: subscription.tier,
        },
        { status: 403 }
      );
    }

    const {
      name,
      trigger = "PRODUCT_UPDATE",
      scheduleInterval = "DAILY",
      conditionField,
      conditionOperator = "EQUALS",
      conditionValue = "",
      actionType,
      actionValue = "",
    } = body;

    if (!name?.trim() || !conditionField || !actionType || !actionValue?.trim()) {
      return Response.json(
        { error: "Rule name, condition, action type, and action value are required." },
        { status: 400 }
      );
    }

    const isRecurring = trigger === "RECURRING";
    const normalizedInterval = isRecurring ? scheduleInterval || "DAILY" : null;

    const rule = await prisma.automationRule.create({
      data: {
        shop,
        name: name.trim(),
        enabled: true,
        trigger: isRecurring ? "RECURRING" : "PRODUCT_UPDATE",
        scheduleInterval: normalizedInterval,
        nextRunAt: isRecurring ? computeNextRunAt(normalizedInterval) : null,
        conditionField,
        conditionOperator,
        conditionValue: String(conditionValue ?? "").trim() || null,
        actionType,
        actionValue: actionValue.trim(),
      },
    });

    return Response.json({ success: true, rule });
  }

  return Response.json({ error: "Method not allowed" }, { status: 405 });
};

