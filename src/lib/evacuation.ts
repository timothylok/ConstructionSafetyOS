import { and, asc, desc, eq, gt, isNull, lte, or } from "drizzle-orm";
import type { Db } from "@/db";
import {
  attendances, auditLogs, companyMemberships, evacuationPeople, evacuations, smsMessages, users,
} from "@/db/schema";
import { audit, ForbiddenError, isUuid, requireSiteAccess } from "./access";
import { sendEmail } from "./email";
import { normaliseNzMobile } from "./passport";
import { sendSms } from "./sms";

export type EvacType = "fire" | "earthquake" | "gas" | "other";
export type MusterStatus = "unknown" | "accounted" | "missing" | "off_site";

export function evacuationMessage(opts: { siteName: string; type: EvacType; isDrill: boolean; assemblyPoint: string | null }) {
  const prefix = opts.isDrill ? "DRILL: " : "";
  const where = opts.assemblyPoint ? `Go to assembly point: ${opts.assemblyPoint}.` : "Go to the assembly point.";
  return `${prefix}EVACUATE ${opts.siteName} now (${opts.type}). ${where} Reply SAFE when you are there.`;
}

export async function activeEvacuation(db: Db, siteId: string) {
  const [row] = await db.select().from(evacuations).where(and(eq(evacuations.siteId, siteId), isNull(evacuations.endedAt))).orderBy(desc(evacuations.startedAt)).limit(1);
  return row ?? null;
}

/**
 * Snapshots everyone signed in right now and queues one SMS each. Never blocked by billing or certs.
 * `startedAt` lets an offline client record when the manager actually pressed the button.
 */
export async function startEvacuation(
  db: Db, managerId: string, siteId: string, opts: { type: EvacType; isDrill?: boolean; startedAt?: Date },
) {
  const site = await requireSiteAccess(db, managerId, siteId);
  const existing = await activeEvacuation(db, siteId);
  if (existing) return { evacuation: existing, created: false };
  // who was on site at the moment the manager pressed the button (an offline start may sync much later)
  const startedAt = opts.startedAt ?? new Date();
  const present = await db.select().from(attendances).where(and(
    eq(attendances.siteId, siteId), lte(attendances.inAt, startedAt), or(isNull(attendances.outAt), gt(attendances.outAt, startedAt)),
  ));
  const message = evacuationMessage({ siteName: site.name, type: opts.type, isDrill: !!opts.isDrill, assemblyPoint: site.assemblyPoint });
  const evacuation = await db.transaction(async (tx) => {
    const [evac] = await tx.insert(evacuations).values({
      siteId, companyId: site.companyId, type: opts.type, isDrill: !!opts.isDrill,
      assemblyPoint: site.assemblyPoint, startedBy: managerId, startedAt,
    }).returning();
    if (present.length) {
      await tx.insert(evacuationPeople).values(present.map((a) => ({
        evacuationId: evac.id, userId: a.userId, nameSnapshot: a.nameSnapshot,
        employerSnapshot: a.employerSnapshot, mobileSnapshot: a.mobileSnapshot,
      })));
      await tx.insert(smsMessages).values(present.filter((a) => a.mobileSnapshot).map((a) => ({
        evacuationId: evac.id, userId: a.userId, toNumber: a.mobileSnapshot!, body: message,
      })));
    }
    await tx.insert(auditLogs).values({
      companyId: site.companyId, actorUserId: managerId, action: opts.isDrill ? "evacuation.start_drill" : "evacuation.start",
      entity: "evacuation", entityId: evac.id, meta: { headcount: present.length, type: opts.type },
    });
    return evac;
  });
  return { evacuation, created: true };
}

/** Sends queued SMS one by one. A failure on one number never stops the rest; admins are alerted if any failed. */
export async function dispatchEvacuationSms(db: Db, evacuationId: string) {
  const queued = await db.select().from(smsMessages).where(and(eq(smsMessages.evacuationId, evacuationId), eq(smsMessages.status, "queued")));
  let sent = 0;
  let failed = 0;
  for (const m of queued) {
    try {
      const { providerId } = await sendSms({ to: m.toNumber, body: m.body });
      await db.update(smsMessages).set({ status: "sent", providerId }).where(eq(smsMessages.id, m.id));
      sent++;
    } catch {
      await db.update(smsMessages).set({ status: "failed" }).where(eq(smsMessages.id, m.id));
      failed++;
    }
  }
  if (failed > 0) {
    if (!isUuid(evacuationId)) throw new ForbiddenError("Evacuation not found");
  const [evac] = await db.select().from(evacuations).where(eq(evacuations.id, evacuationId));
    const admins = await db
      .select({ email: users.email })
      .from(companyMemberships)
      .innerJoin(users, eq(users.id, companyMemberships.userId))
      .where(and(eq(companyMemberships.companyId, evac.companyId), eq(companyMemberships.role, "admin")));
    for (const a of admins) {
      await sendEmail({ to: a.email, subject: "Evacuation SMS partly failed", text: `${failed} of ${sent + failed} evacuation text messages failed to send. Check the mustering screen.` });
    }
  }
  return { sent, failed };
}

/**
 * Marks a person. Last write wins by `at` (the time the mark was made, which may be earlier than
 * now for marks queued offline), so replaying an old offline mark cannot overwrite a newer one.
 */
export async function markPerson(
  db: Db, managerId: string | null, evacuationId: string, userId: string,
  status: MusterStatus, opts: { at?: Date; source?: "manager" | "sms" | "system" } = {},
) {
  if (!isUuid(evacuationId)) throw new ForbiddenError("Evacuation not found");
  const [evac] = await db.select().from(evacuations).where(eq(evacuations.id, evacuationId));
  if (!evac) throw new Error("Evacuation not found");
  if (managerId) await requireSiteAccess(db, managerId, evac.siteId);
  const at = opts.at ?? new Date();
  const [person] = await db.select().from(evacuationPeople).where(and(eq(evacuationPeople.evacuationId, evacuationId), eq(evacuationPeople.userId, userId)));
  if (!person) throw new Error("Person was not on site when the evacuation started");
  if (person.markedAt && person.markedAt.getTime() > at.getTime()) return { applied: false, person };
  const [updated] = await db.update(evacuationPeople).set({
    status, markedAt: at, markedBy: managerId, source: opts.source ?? "manager",
  }).where(eq(evacuationPeople.id, person.id)).returning();
  await audit(db, {
    companyId: evac.companyId, actorUserId: managerId, action: "evacuation.mark", entity: "evacuation", entityId: evacuationId,
    meta: { workerId: userId, status, source: opts.source ?? "manager", at: at.toISOString() },
  });
  return { applied: true, person: updated };
}

/** Inbound "SAFE" reply from the worker's phone. */
export async function handleInboundSms(db: Db, fromRaw: string, body: string) {
  if (!/^\s*safe\b/i.test(body)) return { handled: false };
  const from = normaliseNzMobile(fromRaw) ?? fromRaw;
  const candidates = await db
    .select({ p: evacuationPeople })
    .from(evacuationPeople)
    .innerJoin(evacuations, eq(evacuations.id, evacuationPeople.evacuationId))
    .where(and(eq(evacuationPeople.mobileSnapshot, from), isNull(evacuations.endedAt)))
    .orderBy(desc(evacuations.startedAt))
    .limit(1);
  if (!candidates.length) return { handled: false };
  const { p } = candidates[0];
  await markPerson(db, null, p.evacuationId, p.userId, "accounted", { source: "sms" });
  return { handled: true, evacuationId: p.evacuationId };
}

export async function endEvacuation(db: Db, managerId: string, evacuationId: string, endedAt = new Date()) {
  if (!isUuid(evacuationId)) throw new ForbiddenError("Evacuation not found");
  const [evac] = await db.select().from(evacuations).where(eq(evacuations.id, evacuationId));
  if (!evac) throw new Error("Evacuation not found");
  await requireSiteAccess(db, managerId, evac.siteId);
  if (evac.endedAt) return evac;
  const [row] = await db.update(evacuations).set({ endedAt }).where(eq(evacuations.id, evacuationId)).returning();
  await audit(db, { companyId: evac.companyId, actorUserId: managerId, action: "evacuation.end", entity: "evacuation", entityId: evacuationId });
  return row;
}

export async function evacuationRecord(db: Db, managerId: string, evacuationId: string) {
  if (!isUuid(evacuationId)) throw new ForbiddenError("Evacuation not found");
  const [evac] = await db.select().from(evacuations).where(eq(evacuations.id, evacuationId));
  if (!evac) throw new Error("Evacuation not found");
  const site = await requireSiteAccess(db, managerId, evac.siteId);
  const [people, sms, [starter]] = await Promise.all([
    db.select().from(evacuationPeople).where(eq(evacuationPeople.evacuationId, evacuationId)).orderBy(asc(evacuationPeople.nameSnapshot)),
    db.select().from(smsMessages).where(eq(smsMessages.evacuationId, evacuationId)),
    db.select({ email: users.email }).from(users).where(eq(users.id, evac.startedBy)),
  ]);
  const counts = { accounted: 0, missing: 0, off_site: 0, unknown: 0 };
  for (const p of people) counts[p.status]++;
  return { evacuation: evac, site, people, sms, startedByEmail: starter?.email ?? "", counts };
}

export async function listEvacuations(db: Db, managerId: string, siteId: string) {
  await requireSiteAccess(db, managerId, siteId);
  return db.select().from(evacuations).where(eq(evacuations.siteId, siteId)).orderBy(desc(evacuations.startedAt));
}

const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function evacuationCsv(r: Awaited<ReturnType<typeof evacuationRecord>>): string {
  const smsByUser = new Map(r.sms.map((m) => [m.userId, m.status]));
  const head = ["Site", r.site.name, "Type", r.evacuation.type, "Drill", r.evacuation.isDrill ? "yes" : "no", "Started", r.evacuation.startedAt.toISOString(), "Ended", r.evacuation.endedAt?.toISOString() ?? "", "Started by", r.startedByEmail];
  const rows = [head.map(csvCell).join(","), "", ["Name", "Employer", "Mobile", "Status", "Marked at", "Source", "SMS"].join(",")];
  for (const p of r.people) {
    rows.push([p.nameSnapshot, p.employerSnapshot, p.mobileSnapshot, p.status, p.markedAt?.toISOString(), p.source, smsByUser.get(p.userId)].map(csvCell).join(","));
  }
  return rows.join("\n") + "\n";
}


export type EvacOp =
  | { kind: "start"; type: EvacType; isDrill?: boolean; at: string }
  | { kind: "mark"; userId: string; status: MusterStatus; at: string }
  | { kind: "end"; at: string };

/**
 * Replays operations queued by a (possibly offline) client, in order. Idempotent enough to be
 * retried: starting while an evacuation is active reuses it, and stale marks lose to newer ones.
 */
export async function applyEvacuationOps(db: Db, managerId: string, siteId: string, ops: EvacOp[]) {
  await requireSiteAccess(db, managerId, siteId);
  let currentId: string | null = (await activeEvacuation(db, siteId))?.id ?? null;
  let startedNew: string | null = null;
  for (const op of ops) {
    if (op.kind === "start") {
      const r = await startEvacuation(db, managerId, siteId, { type: op.type, isDrill: op.isDrill, startedAt: new Date(op.at) });
      currentId = r.evacuation.id;
      if (r.created) startedNew = r.evacuation.id;
    } else if (op.kind === "mark" && currentId) {
      try { await markPerson(db, managerId, currentId, op.userId, op.status, { at: new Date(op.at) }); } catch { /* person not in snapshot: ignore */ }
    } else if (op.kind === "end" && currentId) {
      await endEvacuation(db, managerId, currentId, new Date(op.at));
      currentId = null;
    }
  }
  return { startedNew };
}

/** Current evacuation state for the muster screen (active one, else null). */
export async function musterState(db: Db, managerId: string, siteId: string) {
  await requireSiteAccess(db, managerId, siteId);
  const evac = await activeEvacuation(db, siteId);
  if (!evac) return null;
  const rec = await evacuationRecord(db, managerId, evac.id);
  return { evacuation: evac, people: rec.people.map((p) => ({ userId: p.userId, name: p.nameSnapshot, employer: p.employerSnapshot, mobile: p.mobileSnapshot, status: p.status, markedAt: p.markedAt?.toISOString() ?? null, source: p.source })), counts: rec.counts };
}
