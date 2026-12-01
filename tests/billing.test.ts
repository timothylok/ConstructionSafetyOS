import { describe, it, expect, beforeAll } from "vitest";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { companies, subscriptions } from "@/db/schema";
import { createCompany, createSite } from "@/lib/access";
import { signIn, signOut } from "@/lib/attendance";
import { applyStripeEvent, assertCanAddSite, billingState, verifyStripeSignature } from "@/lib/billing";
import { startEvacuation } from "@/lib/evacuation";
import { upsertProfile } from "@/lib/passport";
import { freshDb, makeUser } from "./helpers";

describe("stripe signature", () => {
  const secret = "whsec_test";
  const body = '{"type":"x"}';
  const sign = (t: number) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
  it("accepts valid, rejects tampered, stale or missing", () => {
    const now = 1_800_000_000_000;
    const t = now / 1000;
    expect(verifyStripeSignature(body, sign(t), secret, now)).toBe(true);
    expect(verifyStripeSignature(body + " ", sign(t), secret, now)).toBe(false);
    expect(verifyStripeSignature(body, sign(t - 1000), secret, now)).toBe(false);
    expect(verifyStripeSignature(body, null, secret, now)).toBe(false);
  });
});

describe("billing limits", () => {
  let db: Db;
  let admin: { id: string }, w: { id: string };
  let companyId: string;
  let siteId: string;

  beforeAll(async () => {
    db = await freshDb();
    admin = await makeUser(db, "a@b.test");
    w = await makeUser(db, "w@b.test");
    companyId = (await createCompany(db, admin.id, "B")).id;
    siteId = (await createSite(db, admin.id, companyId, { name: "S1" })).id;
    await upsertProfile(db, w.id, { name: "W", mobile: "021 000 1111", defaultEmployer: "E", emergencyName: "x", emergencyPhone: "1" });
  });

  it("trial gets pro limits and can add sites", async () => {
    const s = await billingState(db, companyId);
    expect(s).toMatchObject({ plan: "pro", status: "trialing", lapsed: false });
    await expect(assertCanAddSite(db, companyId)).resolves.toBeUndefined();
  });

  it("an ended trial is lapsed: blocks new sites but never sign-in, sign-out or evacuation", async () => {
    await db.update(companies).set({ trialEndsAt: new Date(Date.now() - 1000) }).where(eq(companies.id, companyId));
    expect((await billingState(db, companyId)).lapsed).toBe(true);
    await expect(createSite(db, admin.id, companyId, { name: "S2" })).rejects.toThrow(/Subscribe/);
    await expect(signIn(db, { userId: w.id, siteId, method: "qr" })).resolves.toBeTruthy();
    await expect(startEvacuation(db, admin.id, siteId, { type: "fire", isDrill: true })).resolves.toBeTruthy();
    await expect(signOut(db, { userId: w.id, method: "qr" })).resolves.toBeTruthy();
  });

  it("webhooks activate and cancel the subscription, and the plan limit applies", async () => {
    await applyStripeEvent(db, { type: "checkout.session.completed", data: { object: { client_reference_id: companyId, customer: "cus_1", subscription: "sub_1" } } });
    await applyStripeEvent(db, { type: "customer.subscription.updated", data: { object: { id: "sub_1", customer: "cus_1", status: "active", metadata: { companyId, plan: "starter" }, current_period_end: 1_900_000_000 } } });
    let s = await billingState(db, companyId);
    expect(s).toMatchObject({ plan: "starter", status: "active", lapsed: false });
    await expect(assertCanAddSite(db, companyId)).rejects.toThrow(/allows 1 site/);
    await applyStripeEvent(db, { type: "customer.subscription.updated", data: { object: { id: "sub_1", customer: "cus_1", status: "active", metadata: { companyId, plan: "business" } } } });
    await expect(assertCanAddSite(db, companyId)).resolves.toBeUndefined();
    await applyStripeEvent(db, { type: "customer.subscription.deleted", data: { object: { id: "sub_1", customer: "cus_1", metadata: { companyId, plan: "business" } } } });
    s = await billingState(db, companyId);
    expect(s.lapsed).toBe(true);
    expect((await db.select().from(subscriptions).where(eq(subscriptions.companyId, companyId)))[0].status).toBe("canceled");
  });
});
