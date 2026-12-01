import { and, asc, eq, gte, isNull, lte } from "drizzle-orm";
import type { Db } from "@/db";
import { attendances, scheduledJobRuns, sites, users } from "@/db/schema";
import { audit, requireSiteAccess } from "./access";
import { certWarningsFor } from "./certs";
import { sendEmail } from "./email";
import { getProfile, isProfileComplete, linkWorkerToCompany } from "./passport";
import { nextCutoffAfter } from "./time";

type Method = "qr" | "kiosk" | "manual" | "auto";

export async function resolveSiteByToken(db: Db, token: string) {
  const [site] = await db.select().from(sites).where(and(eq(sites.qrToken, token), eq(sites.active, true)));
  return site ?? null;
}

export async function openAttendance(db: Db, userId: string) {
  const [row] = await db.select().from(attendances).where(and(eq(attendances.userId, userId), isNull(attendances.outAt)));
  return row ?? null;
}

/**
 * Signs a worker in. Idempotent for the same site. Signing in elsewhere closes the open
 * attendance (flagged). Cert problems add warnings but never block entry.
 */
export async function signIn(db: Db, input: { userId: string; siteId: string; method: Method; actorId?: string; reason?: string }) {
  const [site] = await db.select().from(sites).where(eq(sites.id, input.siteId));
  if (!site) throw new Error("Site not found");
  const profile = await getProfile(db, input.userId);
  if (!isProfileComplete(profile) || !profile) throw new Error("Profile incomplete");

  const open = await openAttendance(db, input.userId);
  if (open && open.siteId === site.id) return { attendance: open, alreadyIn: true };

  const warnings = (await certWarningsFor(db, input.userId, site.id)).map((w) => `${w.name}: ${w.problem}`);
  const now = new Date();
  const attendance = await db.transaction(async (tx) => {
    if (open) {
      await tx.update(attendances).set({
        outAt: now, methodOut: "auto", flags: [...open.flags, "closed_by_signin_elsewhere"],
      }).where(eq(attendances.id, open.id));
    }
    const [row] = await tx.insert(attendances).values({
      userId: input.userId, siteId: site.id, companyId: site.companyId,
      nameSnapshot: profile.name, employerSnapshot: profile.defaultEmployer, mobileSnapshot: profile.mobile, tradeSnapshot: profile.trade,
      inAt: now, methodIn: input.method, warnings,
    }).returning();
    return row;
  });
  await linkWorkerToCompany(db, site.companyId, input.userId);
  if (input.method === "manual") {
    await audit(db, { companyId: site.companyId, actorUserId: input.actorId, action: "attendance.manual_in", entity: "attendance", entityId: attendance.id, meta: { reason: input.reason, workerId: input.userId } });
  }
  return { attendance, alreadyIn: false };
}

export async function signOut(db: Db, input: { userId: string; method: Method; actorId?: string; reason?: string }) {
  const open = await openAttendance(db, input.userId);
  if (!open) return null;
  const outAt = new Date();
  const [row] = await db.update(attendances).set({ outAt, methodOut: input.method }).where(eq(attendances.id, open.id)).returning();
  if (input.method === "manual") {
    await audit(db, { companyId: open.companyId, actorUserId: input.actorId, action: "attendance.manual_out", entity: "attendance", entityId: open.id, meta: { reason: input.reason, workerId: input.userId } });
  }
  return { attendance: row, durationMs: outAt.getTime() - open.inAt.getTime() };
}

/** Live list for site managers: everyone currently signed in. */
export async function onSiteList(db: Db, managerId: string, siteId: string) {
  await requireSiteAccess(db, managerId, siteId);
  return db.select().from(attendances).where(and(eq(attendances.siteId, siteId), isNull(attendances.outAt))).orderBy(asc(attendances.inAt));
}

export function headcountByEmployer(rows: { employerSnapshot: string | null }[]) {
  const map = new Map<string, number>();
  for (const r of rows) map.set(r.employerSnapshot ?? "Unknown", (map.get(r.employerSnapshot ?? "Unknown") ?? 0) + 1);
  return [...map.entries()].map(([employer, count]) => ({ employer, count })).sort((a, b) => b.count - a.count);
}

export async function managerSignIn(db: Db, managerId: string, siteId: string, workerId: string, reason: string) {
  await requireSiteAccess(db, managerId, siteId);
  if (!reason.trim()) throw new Error("A reason is required");
  return signIn(db, { userId: workerId, siteId, method: "manual", actorId: managerId, reason });
}

export async function managerSignOut(db: Db, managerId: string, attendanceId: string, reason: string) {
  const [att] = await db.select().from(attendances).where(eq(attendances.id, attendanceId));
  if (!att) throw new Error("Attendance not found");
  await requireSiteAccess(db, managerId, att.siteId);
  if (!reason.trim()) throw new Error("A reason is required");
  return signOut(db, { userId: att.userId, method: "manual", actorId: managerId, reason });
}

/**
 * Closes open attendances whose site cut-off has passed. The close time is the cut-off
 * itself, so a missed run later still records the right time on site.
 */
export async function runAutoSignOut(db: Db, now = new Date()) {
  const [run] = await db.insert(scheduledJobRuns).values({ job: "auto_signout" }).returning();
  try {
    const open = await db
      .select({ a: attendances, site: sites })
      .from(attendances)
      .innerJoin(sites, eq(sites.id, attendances.siteId))
      .where(isNull(attendances.outAt));
    const closed: string[] = [];
    for (const { a, site } of open) {
      const cutoff = nextCutoffAfter(a.inAt, site.timezone, site.cutoffTime);
      if (now.getTime() < cutoff.getTime()) continue;
      const [row] = await db.update(attendances).set({
        outAt: cutoff, methodOut: "auto", flags: [...a.flags, "auto_signed_out"],
      }).where(and(eq(attendances.id, a.id), isNull(attendances.outAt))).returning();
      if (!row) continue;
      closed.push(a.id);
      const [u] = await db.select().from(users).where(eq(users.id, a.userId));
      if (u) {
        await sendEmail({
          to: u.email,
          subject: `You were signed out of ${site.name}`,
          text: `You did not sign out of ${site.name}, so SiteOS signed you out automatically at the end-of-day cut-off. Please sign out when you leave next time.`,
        });
      }
    }
    await db.update(scheduledJobRuns).set({ finishedAt: new Date(), status: "ok", detail: { closed: closed.length } }).where(eq(scheduledJobRuns.id, run.id));
    return closed;
  } catch (e) {
    await db.update(scheduledJobRuns).set({ finishedAt: new Date(), status: "failed", detail: { error: String(e) } }).where(eq(scheduledJobRuns.id, run.id));
    throw e;
  }
}

/** Attendance history for reports. */
export async function attendanceBetween(db: Db, companyId: string, from: Date, to: Date, siteId?: string) {
  const conds = [eq(attendances.companyId, companyId), gte(attendances.inAt, from), lte(attendances.inAt, to)];
  if (siteId) conds.push(eq(attendances.siteId, siteId));
  return db.select().from(attendances).where(and(...conds)).orderBy(asc(attendances.inAt));
}

