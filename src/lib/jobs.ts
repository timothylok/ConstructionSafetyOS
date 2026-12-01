import { and, eq, lt, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { attendances, companies, evacuations, scheduledJobRuns, users, workerCerts, certTypes } from "@/db/schema";
import { sendEmail } from "./email";

const DAY = 24 * 3600 * 1000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Emails workers whose certificate expires in 30 days, 7 days, or today. Runs at most once per calendar day. */
export async function runCertExpiryReminders(db: Db, now = new Date()) {
  const today = ymd(now);
  const done = await db.select().from(scheduledJobRuns)
    .where(and(eq(scheduledJobRuns.job, "cert_expiry"), eq(scheduledJobRuns.status, "ok"), sql`${scheduledJobRuns.detail}->>'date' = ${today}`));
  if (done.length) return { skipped: true, sent: 0 };

  const targets = [0, 7, 30].map((n) => ({ n, date: ymd(new Date(now.getTime() + n * DAY)) }));
  let sent = 0;
  for (const t of targets) {
    const rows = await db
      .select({ email: users.email, cert: certTypes.name, expiresOn: workerCerts.expiresOn })
      .from(workerCerts)
      .innerJoin(users, eq(users.id, workerCerts.userId))
      .innerJoin(certTypes, eq(certTypes.id, workerCerts.certTypeId))
      .where(eq(workerCerts.expiresOn, t.date));
    for (const r of rows) {
      const when = t.n === 0 ? "today" : `in ${t.n} days`;
      await sendEmail({
        to: r.email,
        subject: `Your ${r.cert} expires ${when}`,
        text: `Your ${r.cert} certificate expires ${when} (${r.expiresOn}). Upload the renewed certificate in your SiteOS passport so you stay compliant on site.`,
      });
      sent++;
    }
  }
  await db.insert(scheduledJobRuns).values({ job: "cert_expiry", finishedAt: new Date(), status: "ok", detail: { date: today, sent } });
  return { skipped: false, sent };
}

/** Deletes attendance and evacuation records older than each company's retention period. */
export async function runRetentionPurge(db: Db, now = new Date()) {
  const all = await db.select().from(companies);
  let attendanceDeleted = 0;
  let evacuationsDeleted = 0;
  for (const c of all) {
    const cutoff = new Date(now.getTime() - c.retentionYears * 365.25 * DAY);
    const a = await db.delete(attendances).where(and(eq(attendances.companyId, c.id), lt(attendances.inAt, cutoff))).returning({ id: attendances.id });
    const e = await db.delete(evacuations).where(and(eq(evacuations.companyId, c.id), lt(evacuations.startedAt, cutoff))).returning({ id: evacuations.id });
    attendanceDeleted += a.length;
    evacuationsDeleted += e.length;
  }
  await db.insert(scheduledJobRuns).values({ job: "retention", finishedAt: new Date(), status: "ok", detail: { attendanceDeleted, evacuationsDeleted } });
  return { attendanceDeleted, evacuationsDeleted };
}
