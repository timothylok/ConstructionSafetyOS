import { and, eq, inArray, isNull, or } from "drizzle-orm";
import type { Db } from "@/db";
import { certTypes, siteRequiredCerts, workerCerts } from "@/db/schema";
import { audit, requireCompanyAdmin, requireSiteAccess } from "./access";

export const SYSTEM_CERT_NAMES = [
  "Site Safe Passport",
  "Working at Heights",
  "Confined Space",
  "First Aid",
  "Asbestos Awareness",
  "Temporary Traffic Management",
];

/** Idempotent: inserts the shared (company_id null) cert types if missing. */
export async function ensureSystemCertTypes(db: Db) {
  const existing = await db.select().from(certTypes).where(isNull(certTypes.companyId));
  const have = new Set(existing.map((c) => c.name));
  const missing = SYSTEM_CERT_NAMES.filter((n) => !have.has(n));
  if (missing.length) await db.insert(certTypes).values(missing.map((name) => ({ name })));
}

export async function listCertTypes(db: Db, companyId: string) {
  return db
    .select()
    .from(certTypes)
    .where(or(isNull(certTypes.companyId), eq(certTypes.companyId, companyId)));
}

export async function createCertType(db: Db, userId: string, companyId: string, name: string) {
  await requireCompanyAdmin(db, userId, companyId);
  const [row] = await db.insert(certTypes).values({ companyId, name }).returning();
  await audit(db, { companyId, actorUserId: userId, action: "cert_type.create", entity: "cert_type", entityId: row.id });
  return row;
}

export async function getRequiredCerts(db: Db, siteId: string) {
  return db
    .select({ id: certTypes.id, name: certTypes.name })
    .from(siteRequiredCerts)
    .innerJoin(certTypes, eq(certTypes.id, siteRequiredCerts.certTypeId))
    .where(eq(siteRequiredCerts.siteId, siteId));
}

/** Replaces the site's required cert list. Cert types must be system-wide or the site's own company's. */
export async function setSiteRequiredCerts(db: Db, userId: string, siteId: string, certTypeIds: string[]) {
  const site = await requireSiteAccess(db, userId, siteId);
  await requireCompanyAdmin(db, userId, site.companyId);
  const allowed = new Set((await listCertTypes(db, site.companyId)).map((c) => c.id));
  const ids = certTypeIds.filter((id) => allowed.has(id));
  await db.transaction(async (tx) => {
    await tx.delete(siteRequiredCerts).where(eq(siteRequiredCerts.siteId, siteId));
    if (ids.length) await tx.insert(siteRequiredCerts).values(ids.map((certTypeId) => ({ siteId, certTypeId })));
  });
  await audit(db, { companyId: site.companyId, actorUserId: userId, action: "site.required_certs", entity: "site", entityId: siteId, meta: { count: ids.length } });
}

export interface CertWarning {
  certTypeId: string;
  name: string;
  problem: "missing" | "expired";
}

/** Required certs the worker is missing or has expired for this site. Never blocks entry. */
export async function certWarningsFor(db: Db, userId: string, siteId: string, today = new Date()): Promise<CertWarning[]> {
  const required = await getRequiredCerts(db, siteId);
  if (required.length === 0) return [];
  const held = await db
    .select()
    .from(workerCerts)
    .where(and(eq(workerCerts.userId, userId), inArray(workerCerts.certTypeId, required.map((r) => r.id))));
  const todayStr = today.toISOString().slice(0, 10);
  const warnings: CertWarning[] = [];
  for (const r of required) {
    const mine = held.filter((h) => h.certTypeId === r.id);
    if (mine.length === 0) warnings.push({ certTypeId: r.id, name: r.name, problem: "missing" });
    else if (!mine.some((h) => !h.expiresOn || h.expiresOn >= todayStr)) {
      warnings.push({ certTypeId: r.id, name: r.name, problem: "expired" });
    }
  }
  return warnings;
}
