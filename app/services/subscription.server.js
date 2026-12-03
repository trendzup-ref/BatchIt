import prisma from "../db.server";
import { SUBSCRIPTION_TIERS, getPlan } from "./plans";

/**
 * Retrieves the store's current subscription from Neon PostgreSQL.
 * If no record exists, automatically initializes a FREE tier record.
 * Handles monthly billing period resets if the billing cycle has rolled over.
 *
 * @param {string} shop - The shop domain (e.g. store.myshopify.com)
 * @returns {Promise<{ subscription: object, plan: object }>}
 */
export async function getStoreSubscription(shop) {
  let subscription = await prisma.storeSubscription.findUnique({
    where: { shop },
  });

  const now = new Date();

  // Create default FREE tier subscription if none exists yet
  if (!subscription) {
    const nextPeriodEnd = new Date();
    nextPeriodEnd.setDate(nextPeriodEnd.getDate() + 30);

    subscription = await prisma.storeSubscription.create({
      data: {
        shop,
        tier: SUBSCRIPTION_TIERS.FREE,
        monthlyJobsCount: 0,
        billingPeriodEnd: nextPeriodEnd,
      },
    });
  } else if (subscription.billingPeriodEnd && subscription.billingPeriodEnd < now) {
    // Reset monthly quota if 30-day period ended
    const nextPeriodEnd = new Date();
    nextPeriodEnd.setDate(nextPeriodEnd.getDate() + 30);

    subscription = await prisma.storeSubscription.update({
      where: { shop },
      data: {
        monthlyJobsCount: 0,
        billingPeriodEnd: nextPeriodEnd,
      },
    });
  }

  const plan = getPlan(subscription.tier);

  return { subscription, plan };
}

/**
 * Increments the monthly jobs counter for the store
 *
 * @param {string} shop
 */
export async function incrementJobQuota(shop) {
  return prisma.storeSubscription.update({
    where: { shop },
    data: {
      monthlyJobsCount: {
        increment: 1,
      },
    },
  });
}
