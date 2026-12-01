import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import {
  attendances, companyMemberships, consents, inductionCompletions, magicLinks, siteManagers, users, workerCerts, workerProfiles,
} from "@/db/schema";
import { audit, requireCompanyAdmin } from "./access";
import { companies } from "@/db/schema";

export const DELETED_EMAIL_DOMAIN = "deleted.invalid";

/** Everything we hold about a worker, for their own download. */
export async function exportWorkerData(db: Db, userId: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  const [profile] = await db.select().from(workerProfiles).where(eq(workerProfiles.userId, userId));
  const [certs, attendance, inductions, consentRows] = await Promise.all([
    db.select().from(workerCerts).where(eq(workerCerts.userId, userId)),
    db.select().from(attendances).where(eq(attendances.userId, userId)),
    db.select().from(inductionCompletions).where(eq(inductionCompletions.userId, userId)),
    db.select().from(consents).where(eq(consents.userId, userId)),
  ]);
  if (profile) delete (profile as { kioskPinHash?: unknown }).kioskPinHash;
  return {
    exportedAt: new Date().toISOString(),
    account: { email: user?.email },
    profile, certificates: certs, attendance,
    inductions: inductions.map((i) => ({ ...i, signatureData: i.signatureData ? "(stored)" : null })),
    consents: consentRows,
  };
}

/**
 * Anonymises the worker. Company attendance records keep their name snapshot because the site
 * operator must retain site records for the retention period; the account, passport, certificates
 * and files are removed. Company admins must hand over admin rights first.
 */
export async function deleteWorkerAccount(db: Db, userId: string) {
  const mine = await db.select().from(companyMemberships).where(eq(companyMemberships.userId, userId));
  if (mine.some((m) => m.role === "admin")) throw new Error("Transfer or remove your company admin role before deleting your account");
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) return [] as string[];
  const certs = await db.select().from(workerCerts).where(eq(workerCerts.userId, userId));
  await db.transaction(async (tx) => {
    await tx.delete(workerCerts).where(eq(workerCerts.userId, userId));
    await tx.delete(siteManagers).where(eq(siteManagers.userId, userId));
    await tx.delete(companyMemberships).where(eq(companyMemberships.userId, userId));
    await tx.delete(magicLinks).where(eq(magicLinks.email, user.email));
    await tx.update(workerProfiles).set({
      name: "Deleted worker", mobile: "", trade: null, defaultEmployer: null, emergencyName: null, emergencyPhone: null,
      photoKey: null, kioskPinHash: null, anonymisedAt: new Date(), updatedAt: new Date(),
    }).where(eq(workerProfiles.userId, userId));
    await tx.update(users).set({ email: `${userId}@${DELETED_EMAIL_DOMAIN}` }).where(eq(users.id, userId));
  });
  await audit(db, { actorUserId: userId, action: "worker.delete_account", entity: "user", entityId: userId });
  return certs.map((c) => c.blobKey).filter((k): k is string => !!k); // caller removes the files
}

export async function setRetentionYears(db: Db, userId: string, companyId: string, years: number) {
  await requireCompanyAdmin(db, userId, companyId);
  if (!Number.isInteger(years) || years < 1 || years > 20) throw new Error("Retention must be 1 to 20 years");
  await db.update(companies).set({ retentionYears: years }).where(eq(companies.id, companyId));
  await audit(db, { companyId, actorUserId: userId, action: "company.retention", entity: "company", entityId: companyId, meta: { years } });
}
