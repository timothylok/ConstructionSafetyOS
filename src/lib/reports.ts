import { and, desc, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { auditLogs, users } from "@/db/schema";
import { requireCompanyAdmin, requireSiteAccess, getMembership, ForbiddenError } from "./access";
import { attendanceBetween } from "./attendance";

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Attendance for a company (or one site) and date range. Admins see all sites; managers only their own. */
export async function attendanceReport(db: Db, userId: string, companyId: string, from: Date, to: Date, siteId?: string) {
  const m = await getMembership(db, userId, companyId);
  if (!m) throw new ForbiddenError();
  if (siteId) await requireSiteAccess(db, userId, siteId);
  else await requireCompanyAdmin(db, userId, companyId);
  return attendanceBetween(db, companyId, from, to, siteId);
}

export type AttendanceRow = Awaited<ReturnType<typeof attendanceBetween>>[number];

export function attendanceCsv(rows: AttendanceRow[]): string {
  const head = ["Name", "Employer", "Trade", "Site ID", "In", "Out", "Hours", "Method in", "Method out", "Flags", "Warnings"];
  const lines = [head.join(",")];
  for (const r of rows) {
    const hours = r.outAt ? ((r.outAt.getTime() - r.inAt.getTime()) / 3600000).toFixed(2) : "";
    lines.push([r.nameSnapshot, r.employerSnapshot, r.tradeSnapshot, r.siteId, r.inAt.toISOString(), r.outAt?.toISOString(), hours, r.methodIn, r.methodOut, r.flags.join("; "), r.warnings.join("; ")].map(cell).join(","));
  }
  return lines.join("\n") + "\n";
}

/** Hours per worker (closed attendances only). */
export function hoursByWorker(rows: AttendanceRow[]) {
  const map = new Map<string, { name: string; employer: string | null; hours: number; days: Set<string> }>();
  for (const r of rows) {
    if (!r.outAt) continue;
    const e = map.get(r.userId) ?? { name: r.nameSnapshot, employer: r.employerSnapshot, hours: 0, days: new Set<string>() };
    e.hours += (r.outAt.getTime() - r.inAt.getTime()) / 3600000;
    e.days.add(r.inAt.toISOString().slice(0, 10));
    map.set(r.userId, e);
  }
  return [...map.values()].map((e) => ({ name: e.name, employer: e.employer, hours: Math.round(e.hours * 100) / 100, days: e.days.size })).sort((a, b) => b.hours - a.hours);
}

export async function auditLog(db: Db, userId: string, companyId: string, limit = 200) {
  await requireCompanyAdmin(db, userId, companyId);
  return db
    .select({ id: auditLogs.id, action: auditLogs.action, entity: auditLogs.entity, entityId: auditLogs.entityId, meta: auditLogs.meta, createdAt: auditLogs.createdAt, actor: users.email })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorUserId))
    .where(and(eq(auditLogs.companyId, companyId)))
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit);
}
