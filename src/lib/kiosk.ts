import { and, eq, ilike } from "drizzle-orm";
import type { Db } from "@/db";
import { companyWorkerLinks, workerProfiles } from "@/db/schema";
import { requireSiteAccess } from "./access";
import { openAttendance, signIn, signOut } from "./attendance";
import { checkPin, getProfile } from "./passport";
import { rateLimit } from "./ratelimit";

/** Workers already linked to the site's company whose name matches. Minimal fields only. */
export async function kioskSearch(db: Db, managerId: string, siteId: string, q: string) {
  const site = await requireSiteAccess(db, managerId, siteId);
  const term = q.trim().replace(/[%_\\]/g, "");
  if (term.length < 2) return [];
  return db
    .select({ userId: workerProfiles.userId, name: workerProfiles.name, employer: workerProfiles.defaultEmployer })
    .from(workerProfiles)
    .innerJoin(companyWorkerLinks, and(eq(companyWorkerLinks.userId, workerProfiles.userId), eq(companyWorkerLinks.companyId, site.companyId)))
    .where(ilike(workerProfiles.name, `%${term}%`))
    .limit(8);
}

export type KioskResult =
  | { ok: true; action: "in" | "out"; name: string; durationMs?: number }
  | { ok: false; reason: "no_pin" | "bad_pin" | "locked" | "unknown_worker" | "profile_incomplete" };

/** Worker taps their name and enters their 4-digit PIN: signs in if out, out if in. */
export async function kioskPunch(db: Db, managerId: string, siteId: string, workerId: string, pin: string): Promise<KioskResult> {
  const site = await requireSiteAccess(db, managerId, siteId);
  const [link] = await db.select().from(companyWorkerLinks).where(and(eq(companyWorkerLinks.companyId, site.companyId), eq(companyWorkerLinks.userId, workerId)));
  if (!link) return { ok: false, reason: "unknown_worker" };
  if (!rateLimit(`kiosk:${workerId}`, 5, 10 * 60 * 1000)) return { ok: false, reason: "locked" };
  const profile = await getProfile(db, workerId);
  if (!profile) return { ok: false, reason: "unknown_worker" };
  if (!profile.kioskPinHash) return { ok: false, reason: "no_pin" };
  if (!checkPin(profile.kioskPinHash, pin)) return { ok: false, reason: "bad_pin" };
  const open = await openAttendance(db, workerId);
  if (open && open.siteId === siteId) {
    const r = await signOut(db, { userId: workerId, method: "kiosk" });
    return { ok: true, action: "out", name: profile.name, durationMs: r?.durationMs };
  }
  try {
    await signIn(db, { userId: workerId, siteId, method: "kiosk" });
  } catch {
    return { ok: false, reason: "profile_incomplete" };
  }
  return { ok: true, action: "in", name: profile.name };
}

/** Manager's PIN to leave kiosk mode. */
export async function verifyManagerPin(db: Db, managerId: string, pin: string) {
  if (!rateLimit(`kiosk-exit:${managerId}`, 5, 10 * 60 * 1000)) return false;
  const profile = await getProfile(db, managerId);
  return checkPin(profile?.kioskPinHash ?? null, pin);
}
