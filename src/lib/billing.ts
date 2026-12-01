import { createHmac, timingSafeEqual } from "node:crypto";
import { and, count, countDistinct, eq, gte } from "drizzle-orm";
import type { Db } from "@/db";
import { attendances, companies, sites, subscriptions } from "@/db/schema";

export type Plan = "starter" | "pro" | "business";
/** Placeholder limits. Prices live in Stripe, not here. */
export const PLAN_LIMITS: Record<Plan, { sites: number; activeWorkers: number }> = {
  starter: { sites: 1, activeWorkers: 25 },
  pro: { sites: 5, activeWorkers: 150 },
  business: { sites: Infinity, activeWorkers: Infinity },
};

export interface BillingState {
  plan: Plan;
  status: string;
  lapsed: boolean;
  limits: { sites: number; activeWorkers: number };
  usage: { sites: number; activeWorkers: number };
  overLimit: boolean;
  trialEndsAt: Date | null;
}

/**
 * Trials get Pro limits. A trial that has ended without a paid subscription, or a cancelled /
 * unpaid one, is "lapsed". Lapsed and over-limit only ever block creating NEW SITES: sign-in,
 * sign-out and evacuation are never gated by billing.
 */
export async function billingState(db: Db, companyId: string, now = new Date()): Promise<BillingState> {
  const [company] = await db.select().from(companies).where(eq(companies.id, companyId));
  const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.companyId, companyId));
  const status = sub?.status ?? "trialing";
  const trialing = status === "trialing";
  const trialOver = trialing && !!company?.trialEndsAt && company.trialEndsAt < now;
  const paid = ["active", "past_due"].includes(status);
  const lapsed = trialOver || (!trialing && !paid);
  const plan: Plan = trialing ? "pro" : ((sub?.plan as Plan) ?? "starter");
  const limits = PLAN_LIMITS[plan];
  const since = new Date(now.getTime() - 30 * 24 * 3600 * 1000);
  const [{ n: siteCount }] = await db.select({ n: count() }).from(sites).where(and(eq(sites.companyId, companyId), eq(sites.active, true)));
  const [{ n: workers }] = await db.select({ n: countDistinct(attendances.userId) }).from(attendances).where(and(eq(attendances.companyId, companyId), gte(attendances.inAt, since)));
  return {
    plan, status, lapsed, limits, usage: { sites: siteCount, activeWorkers: workers },
    overLimit: siteCount > limits.sites || workers > limits.activeWorkers, trialEndsAt: company?.trialEndsAt ?? null,
  };
}

export async function assertCanAddSite(db: Db, companyId: string) {
  const s = await billingState(db, companyId);
  if (s.lapsed) throw new Error("Your trial or subscription has ended. Subscribe to add sites. Existing sites keep working.");
  if (s.usage.sites >= s.limits.sites) throw new Error(`Your ${s.plan} plan allows ${s.limits.sites} site(s). Upgrade to add more.`);
}

// ---- Stripe (REST, no SDK) ----

const STRIPE = "https://api.stripe.com/v1";

async function stripePost(path: string, params: Record<string, string>) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error("Billing is not configured yet");
  const res = await fetch(`${STRIPE}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
  if (!res.ok) throw new Error(`Stripe error ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

export function priceIdFor(plan: Plan): string | undefined {
  return { starter: process.env.STRIPE_PRICE_STARTER, pro: process.env.STRIPE_PRICE_PRO, business: process.env.STRIPE_PRICE_BUSINESS }[plan];
}

export async function createCheckoutUrl(db: Db, companyId: string, plan: Plan, baseUrl: string) {
  const price = priceIdFor(plan);
  if (!price) throw new Error("Billing is not configured yet");
  const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.companyId, companyId));
  const params: Record<string, string> = {
    mode: "subscription", "line_items[0][price]": price, "line_items[0][quantity]": "1",
    success_url: `${baseUrl}/admin/${companyId}/billing?ok=1`, cancel_url: `${baseUrl}/admin/${companyId}/billing`,
    client_reference_id: companyId, "subscription_data[metadata][companyId]": companyId, "subscription_data[metadata][plan]": plan,
  };
  if (sub?.stripeCustomerId) params.customer = sub.stripeCustomerId;
  return (await stripePost("/checkout/sessions", params)).url as string;
}

export async function createPortalUrl(db: Db, companyId: string, baseUrl: string) {
  const [sub] = await db.select().from(subscriptions).where(eq(subscriptions.companyId, companyId));
  if (!sub?.stripeCustomerId) throw new Error("No subscription yet");
  return (await stripePost("/billing_portal/sessions", { customer: sub.stripeCustomerId, return_url: `${baseUrl}/admin/${companyId}/billing` })).url as string;
}

/** Stripe-Signature: `t=<unix>,v1=<hex hmac sha256 of "t.payload">`. 5 minute tolerance. */
export function verifyStripeSignature(payload: string, header: string | null, secret: string, now = Date.now()): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = parts.t;
  if (!t || !parts.v1) return false;
  if (Math.abs(now / 1000 - Number(t)) > 300) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex"));
  const given = Buffer.from(parts.v1);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

interface StripeEvent {
  type: string;
  data: { object: Record<string, unknown> & { metadata?: Record<string, string> } };
}

/** Keeps our subscription row in step with Stripe. Unknown events are ignored. */
export async function applyStripeEvent(db: Db, event: StripeEvent) {
  const o = event.data.object;
  if (event.type === "checkout.session.completed") {
    const companyId = o.client_reference_id as string | undefined;
    if (!companyId) return;
    await db.insert(subscriptions).values({ companyId, stripeCustomerId: o.customer as string, stripeSubscriptionId: o.subscription as string, status: "active", plan: "starter" })
      .onConflictDoUpdate({ target: subscriptions.companyId, set: { stripeCustomerId: o.customer as string, stripeSubscriptionId: o.subscription as string, status: "active", updatedAt: new Date() } });
    return;
  }
  if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    const companyId = o.metadata?.companyId;
    if (!companyId) return;
    const plan = (["starter", "pro", "business"].includes(o.metadata?.plan ?? "") ? o.metadata!.plan : "starter") as Plan;
    const status = event.type === "customer.subscription.deleted" ? "canceled" : String(o.status);
    const end = typeof o.current_period_end === "number" ? new Date(o.current_period_end * 1000) : null;
    await db.insert(subscriptions).values({ companyId, plan, status, currentPeriodEnd: end, stripeCustomerId: o.customer as string, stripeSubscriptionId: o.id as string })
      .onConflictDoUpdate({ target: subscriptions.companyId, set: { plan, status, currentPeriodEnd: end, updatedAt: new Date() } });
  }
}
