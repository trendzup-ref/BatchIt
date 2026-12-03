import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getStoreSubscription } from "../services/subscription.server";
import { compileFilterConditions } from "../services/filterBuilder";

/**
 * Route: /api/presets
 * GET: List saved filter presets for the authenticated store
 * POST: Save a new multi-condition filter preset (Pro & Plus tiers)
 * DELETE: Delete a saved filter preset by id
 */
export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const presets = await prisma.savedFilterPreset.findMany({
    where: { shop: session.shop },
    orderBy: { createdAt: "desc" },
  });
  return Response.json({ presets });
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
    if (!id) {
      return Response.json({ error: "Preset ID is required" }, { status: 400 });
    }

    await prisma.savedFilterPreset.deleteMany({
      where: { id, shop },
    });

    return Response.json({ success: true });
  }

  if (request.method === "POST") {
    const { subscription, plan } = await getStoreSubscription(shop);

    if (plan.filteringMode === "MANUAL") {
      return Response.json(
        {
          error: "Saved filter presets require the Growth (Pro) or Scale (Plus) plan.",
          code: "FEATURE_NOT_PERMITTED",
          currentTier: subscription.tier,
        },
        { status: 403 }
      );
    }

    const { name, conditions = [], query: rawQuery } = body;
    const compiledQuery = (rawQuery || compileFilterConditions(conditions)).trim();

    if (!name || !name.trim()) {
      return Response.json({ error: "Preset name is required" }, { status: 400 });
    }
    if (!compiledQuery) {
      return Response.json({ error: "At least one valid filter condition is required" }, { status: 400 });
    }

    const preset = await prisma.savedFilterPreset.create({
      data: {
        shop,
        name: name.trim(),
        conditions,
        query: compiledQuery,
      },
    });

    return Response.json({ success: true, preset });
  }

  return Response.json({ error: "Method not allowed" }, { status: 405 });
};

