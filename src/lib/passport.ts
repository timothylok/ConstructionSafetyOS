import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Db } from "@/db";
import { certTypes, companyWorkerLinks, workerCerts, workerProfiles } from "@/db/schema";
import { getMembership } from "./access";

/** NZ mobiles: 02x… or +642x… → +642x…. Returns null if not a plausible NZ mobile. */
export function normaliseNzMobile(raw: string): string | null {
  const digits = raw.replace(/[\s\-()]/g, "");
  let national: string;
  if (digits.startsWith("+64")) national = digits.slice(3);
  else if (digits.startsWith("0064")) national = digits.slice(4);
  else if (digits.startsWith("64")) national = digits.slice(2);
  else if (digits.startsWith("0")) national = digits.slice(1);
  else return null;
  if (!/^2\d{7,9}$/.test(national)) return null;
  return `+64${national}`;
}

export const profileSchema = z.object({
  name: z.string().trim().min(2).max(120),
  mobile: z.string().transform((v, ctx) => {
    const n = normaliseNzMobile(v);
    if (!n) ctx.addIssue({ code: "custom", message: "Enter a NZ mobile, e.g. 021 123 4567" });
    return n ?? "";
  }),
  trade: z.string().trim().max(80).optional(),
  defaultEmployer: z.string().trim().max(120).optional(),
  emergencyName: z.string().trim().max(120).optional(),
  emergencyPhone: z.string().trim().max(40).optional(),
});
export type ProfileInput = z.infer<typeof profileSchema>;

export async function getProfile(db: Db, userId: string) {
  const [p] = await db.select().from(workerProfiles).where(eq(workerProfiles.userId, userId));
  return p ?? null;
}

/** Complete enough to sign in: name, mobile (for evacuation SMS), employer and emergency contact. */
export function isProfileComplete(p: Awaited<ReturnType<typeof getProfile>>) {
  return !!(p && !p.anonymisedAt && p.name && p.mobile && p.defaultEmployer && p.emergencyName && p.emergencyPhone);
}

export async function upsertProfile(db: Db, userId: string, input: ProfileInput) {
  const mobile = normaliseNzMobile(input.mobile);
  if (!mobile) throw new Error("Invalid NZ mobile number");
  const values = { ...input, mobile, updatedAt: new Date() };
  const [row] = await db
    .insert(workerProfiles)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: workerProfiles.userId, set: values })
    .returning();
  return row;
}

export const certSchema = z.object({
  certTypeId: z.string().uuid(),
  number: z.string().trim().max(60).optional(),
  expiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  blobKey: z.string().optional(),
});

export async function addCert(db: Db, userId: string, input: z.infer<typeof certSchema>) {
  const [row] = await db.insert(workerCerts).values({ userId, ...input }).returning();
  return row;
}

export async function listCerts(db: Db, userId: string) {
  return db
    .select({
      id: workerCerts.id,
      certTypeId: workerCerts.certTypeId,
      name: certTypes.name,
      number: workerCerts.number,
      expiresOn: workerCerts.expiresOn,
      blobKey: workerCerts.blobKey,
    })
    .from(workerCerts)
    .innerJoin(certTypes, eq(certTypes.id, workerCerts.certTypeId))
    .where(eq(workerCerts.userId, userId))
    .orderBy(desc(workerCerts.createdAt));
}

export async function deleteCert(db: Db, userId: string, certId: string) {
  await db.delete(workerCerts).where(and(eq(workerCerts.id, certId), eq(workerCerts.userId, userId)));
}

export async function linkWorkerToCompany(db: Db, companyId: string, userId: string) {
  await db.insert(companyWorkerLinks).values({ companyId, userId }).onConflictDoNothing();
}

/**
 * Passport visibility: a worker always sees their own. A company admin or site manager
 * sees it only once the worker has a link to that company (first sign-in or induction start).
 */
export async function canViewPassport(db: Db, viewerId: string, workerId: string, companyId: string) {
  if (viewerId === workerId) return true;
  const m = await getMembership(db, viewerId, companyId);
  if (!m) return false;
  const [link] = await db
    .select()
    .from(companyWorkerLinks)
    .where(and(eq(companyWorkerLinks.companyId, companyId), eq(companyWorkerLinks.userId, workerId)));
  return !!link;
}

const PIN = /^\d{4}$/;

export async function setKioskPin(db: Db, userId: string, pin: string) {
  if (!PIN.test(pin)) throw new Error("PIN must be 4 digits");
  const salt = randomBytes(8).toString("hex");
  const hash = scryptSync(pin, salt, 32).toString("hex");
  await db.update(workerProfiles).set({ kioskPinHash: `${salt}:${hash}` }).where(eq(workerProfiles.userId, userId));
}

export function checkPin(stored: string | null, pin: string): boolean {
  if (!stored || !PIN.test(pin)) return false;
  const [salt, hash] = stored.split(":");
  const candidate = scryptSync(pin, salt, 32);
  const expected = Buffer.from(hash, "hex");
  return expected.length === candidate.length && timingSafeEqual(candidate, expected);
}

/**
 * Who may open an uploaded certificate file: the owner, or a member (admin / site manager)
 * of any company the owner is linked to.
 */
export async function canViewFile(db: Db, viewerId: string, key: string) {
  const [cert] = await db.select().from(workerCerts).where(eq(workerCerts.blobKey, key));
  if (!cert) return false;
  if (cert.userId === viewerId) return true;
  const links = await db.select().from(companyWorkerLinks).where(eq(companyWorkerLinks.userId, cert.userId));
  for (const l of links) if (await getMembership(db, viewerId, l.companyId)) return true;
  return false;
}

/** Cert types a worker can pick from: shared ones plus custom ones from companies they are linked to. */
export async function certTypesForWorker(db: Db, userId: string) {
  const links = await db.select().from(companyWorkerLinks).where(eq(companyWorkerLinks.userId, userId));
  const ids = links.map((l) => l.companyId);
  return db
    .select()
    .from(certTypes)
    .where(ids.length ? or(isNull(certTypes.companyId), inArray(certTypes.companyId, ids)) : isNull(certTypes.companyId));
}
