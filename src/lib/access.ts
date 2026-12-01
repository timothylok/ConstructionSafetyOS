import { and, eq, inArray } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import type { Db } from "@/db";
import { assertCanAddSite } from "./billing";
import {
  companies, companyMemberships, sites, siteManagers, subscriptions, auditLogs,
} from "@/db/schema";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export class ForbiddenError extends Error {
  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export type CompanyRole = "admin" | "site_manager";

export function newQrToken(): string {
  return randomBytes(18).toString("base64url");
}

export async function audit(
  db: Db,
  entry: { companyId?: string | null; actorUserId?: string | null; action: string; entity?: string; entityId?: string; meta?: Record<string, unknown> },
) {
  await db.insert(auditLogs).values({
    companyId: entry.companyId ?? null,
    actorUserId: entry.actorUserId ?? null,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId,
    meta: entry.meta,
  });
}

export async function getMembership(db: Db, userId: string, companyId: string) {
  if (!isUuid(companyId)) return null;
  const [m] = await db
    .select()
    .from(companyMemberships)
    .where(and(eq(companyMemberships.userId, userId), eq(companyMemberships.companyId, companyId)));
  return m ?? null;
}

export async function requireCompanyAdmin(db: Db, userId: string, companyId: string) {
  const m = await getMembership(db, userId, companyId);
  if (!m || m.role !== "admin") throw new ForbiddenError("Company admin only");
  return m;
}

/** Admin of the site's company, or a manager assigned to that site. */
export async function requireSiteAccess(db: Db, userId: string, siteId: string) {
  if (!isUuid(siteId)) throw new ForbiddenError("Site not found");
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
  if (!site) throw new ForbiddenError("Site not found");
  const m = await getMembership(db, userId, site.companyId);
  if (!m) throw new ForbiddenError();
  if (m.role === "admin") return site;
  const [assigned] = await db
    .select()
    .from(siteManagers)
    .where(and(eq(siteManagers.siteId, siteId), eq(siteManagers.userId, userId)));
  if (!assigned) throw new ForbiddenError();
  return site;
}

export async function listMyCompanies(db: Db, userId: string) {
  return db
    .select({ id: companies.id, name: companies.name, role: companyMemberships.role })
    .from(companyMemberships)
    .innerJoin(companies, eq(companies.id, companyMemberships.companyId))
    .where(eq(companyMemberships.userId, userId));
}

export async function createCompany(db: Db, userId: string, name: string) {
  const trialEndsAt = new Date(Date.now() + 14 * 24 * 3600 * 1000);
  return db.transaction(async (tx) => {
    const [company] = await tx.insert(companies).values({ name, trialEndsAt }).returning();
    await tx.insert(companyMemberships).values({ userId, companyId: company.id, role: "admin" });
    await tx.insert(subscriptions).values({ companyId: company.id, status: "trialing", currentPeriodEnd: trialEndsAt });
    await tx.insert(auditLogs).values({ companyId: company.id, actorUserId: userId, action: "company.create", entity: "company", entityId: company.id });
    return company;
  });
}

/** Sites the user may see within a company (all for admin, assigned for manager). */
export async function listSites(db: Db, userId: string, companyId: string) {
  const m = await getMembership(db, userId, companyId);
  if (!m) throw new ForbiddenError();
  if (m.role === "admin") {
    return db.select().from(sites).where(eq(sites.companyId, companyId));
  }
  const assigned = await db.select({ siteId: siteManagers.siteId }).from(siteManagers).where(eq(siteManagers.userId, userId));
  const ids = assigned.map((a) => a.siteId);
  if (ids.length === 0) return [];
  return db.select().from(sites).where(and(eq(sites.companyId, companyId), inArray(sites.id, ids)));
}

export interface SiteInput {
  name: string;
  address?: string;
  cutoffTime?: string;
  assemblyPoint?: string;
}

export async function createSite(db: Db, userId: string, companyId: string, input: SiteInput) {
  await requireCompanyAdmin(db, userId, companyId);
  await assertCanAddSite(db, companyId); // soft limit: only ever blocks creating new sites
  const [site] = await db
    .insert(sites)
    .values({ companyId, qrToken: newQrToken(), ...input })
    .returning();
  await audit(db, { companyId, actorUserId: userId, action: "site.create", entity: "site", entityId: site.id });
  return site;
}

export async function updateSite(db: Db, userId: string, siteId: string, input: Partial<SiteInput> & { active?: boolean }) {
  const site = await requireSiteAccess(db, userId, siteId);
  await requireCompanyAdmin(db, userId, site.companyId);
  const [updated] = await db.update(sites).set(input).where(eq(sites.id, siteId)).returning();
  await audit(db, { companyId: site.companyId, actorUserId: userId, action: "site.update", entity: "site", entityId: siteId });
  return updated;
}

/** Rotating invalidates every printed poster. */
export async function rotateQrToken(db: Db, userId: string, siteId: string) {
  const site = await requireSiteAccess(db, userId, siteId);
  await requireCompanyAdmin(db, userId, site.companyId);
  const [updated] = await db.update(sites).set({ qrToken: newQrToken() }).where(eq(sites.id, siteId)).returning();
  await audit(db, { companyId: site.companyId, actorUserId: userId, action: "site.qr_rotate", entity: "site", entityId: siteId });
  return updated;
}

export async function assignSiteManager(db: Db, userId: string, siteId: string, managerUserId: string) {
  const site = await requireSiteAccess(db, userId, siteId);
  await requireCompanyAdmin(db, userId, site.companyId);
  const existing = await getMembership(db, managerUserId, site.companyId);
  if (!existing) {
    await db.insert(companyMemberships).values({ userId: managerUserId, companyId: site.companyId, role: "site_manager" });
  }
  await db.insert(siteManagers).values({ siteId, userId: managerUserId }).onConflictDoNothing();
  await audit(db, { companyId: site.companyId, actorUserId: userId, action: "site.assign_manager", entity: "site", entityId: siteId, meta: { managerUserId } });
}
