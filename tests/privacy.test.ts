import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { attendances, evacuations, users, workerCerts } from "@/db/schema";
import { assignSiteManager, createCompany, createSite, ForbiddenError } from "@/lib/access";
import { signIn, signOut } from "@/lib/attendance";
import { acceptConsent, currentNotice, hasConsented, publishCompanyNotice } from "@/lib/consent";
import { ensureSystemCertTypes, listCertTypes } from "@/lib/certs";
import { outbox } from "@/lib/email";
import { startEvacuation } from "@/lib/evacuation";
import { runCertExpiryReminders, runRetentionPurge } from "@/lib/jobs";
import { addCert, getProfile, upsertProfile } from "@/lib/passport";
import { deleteWorkerAccount, exportWorkerData, setRetentionYears } from "@/lib/privacy";
import { attendanceCsv, attendanceReport, auditLog, hoursByWorker } from "@/lib/reports";
import { freshDb, makeUser } from "./helpers";

let db: Db;
let admin: { id: string }, mgr: { id: string }, w: { id: string };
let company: { id: string };
let site: { id: string };

beforeAll(async () => {
  db = await freshDb();
  await ensureSystemCertTypes(db);
  admin = await makeUser(db, "admin@p.test");
  mgr = await makeUser(db, "mgr@p.test");
  w = await makeUser(db, "w@p.test");
  company = await createCompany(db, admin.id, "P");
  site = await createSite(db, admin.id, company.id, { name: "S" });
  await assignSiteManager(db, admin.id, site.id, mgr.id);
  await upsertProfile(db, w.id, { name: "Wai Worker", mobile: "021 999 0000", defaultEmployer: "Acme", emergencyName: "E", emergencyPhone: "022" });
});

describe("consent", () => {
  it("is per company and per notice version", async () => {
    expect(await hasConsented(db, w.id, company.id)).toBe(false);
    await acceptConsent(db, w.id, company.id);
    expect(await hasConsented(db, w.id, company.id)).toBe(true);
    await publishCompanyNotice(db, admin.id, company.id, "New notice text");
    expect((await currentNotice(db, company.id)).body).toBe("New notice text");
    expect(await hasConsented(db, w.id, company.id)).toBe(false); // must accept the new version
    await expect(publishCompanyNotice(db, mgr.id, company.id, "x")).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("cert expiry reminders", () => {
  it("emails at 30 days, 7 days and today, and only once per day", async () => {
    const types = await listCertTypes(db, company.id);
    const now = new Date("2026-12-01T00:00:00Z");
    const d = (n: number) => new Date(now.getTime() + n * 86400000).toISOString().slice(0, 10);
    await addCert(db, w.id, { certTypeId: types[0].id, expiresOn: d(30) });
    await addCert(db, w.id, { certTypeId: types[1].id, expiresOn: d(7) });
    await addCert(db, w.id, { certTypeId: types[2].id, expiresOn: d(0) });
    await addCert(db, w.id, { certTypeId: types[3].id, expiresOn: d(12) });
    outbox.length = 0;
    expect(await runCertExpiryReminders(db, now)).toEqual({ skipped: false, sent: 3 });
    expect(outbox.some((m) => m.subject.includes("in 7 days"))).toBe(true);
    expect(outbox.some((m) => m.subject.includes("today"))).toBe(true);
    expect(outbox.some((m) => m.subject.includes("in 30 days"))).toBe(true);
    expect((await runCertExpiryReminders(db, now)).skipped).toBe(true);
    await db.delete(workerCerts).where(eq(workerCerts.userId, w.id));
  });
});

describe("retention", () => {
  it("purges old records only, per company setting", async () => {
    await signIn(db, { userId: w.id, siteId: site.id, method: "qr" });
    await startEvacuation(db, mgr.id, site.id, { type: "fire", isDrill: true });
    const old = new Date(Date.now() - 8 * 365.25 * 86400000);
    await signOut(db, { userId: w.id, method: "qr" });
    await db.insert(attendances).values({ userId: w.id, siteId: site.id, companyId: company.id, nameSnapshot: "Old", inAt: old, outAt: old, methodIn: "qr", methodOut: "qr" });
    await db.insert(evacuations).values({ siteId: site.id, companyId: company.id, type: "fire", startedBy: mgr.id, startedAt: old });
    const r = await runRetentionPurge(db);
    expect(r).toEqual({ attendanceDeleted: 1, evacuationsDeleted: 1 });
    expect((await db.select().from(attendances)).length).toBe(1);
    expect((await db.select().from(evacuations)).length).toBe(1); // recent evacuation kept

    await expect(setRetentionYears(db, mgr.id, company.id, 2)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(setRetentionYears(db, admin.id, company.id, 0)).rejects.toThrow();
    await setRetentionYears(db, admin.id, company.id, 1);
  });
});

describe("worker data rights", () => {
  it("exports their data without the PIN hash", async () => {
    const data = await exportWorkerData(db, w.id);
    expect(data.account.email).toBe("w@p.test");
    expect(data.profile?.name).toBe("Wai Worker");
    expect(JSON.stringify(data)).not.toContain("kioskPinHash\":\"");
    expect(data.attendance.length).toBeGreaterThan(0);
  });

  it("admins cannot delete themselves until they hand over", async () => {
    await expect(deleteWorkerAccount(db, admin.id)).rejects.toThrow(/admin/);
  });

  it("deleting anonymises the passport but keeps the company's attendance snapshot", async () => {
    await addCert(db, w.id, { certTypeId: (await listCertTypes(db, company.id))[0].id, expiresOn: "2030-01-01", blobKey: "a".repeat(32) + ".jpg" });
    const keys = await deleteWorkerAccount(db, w.id);
    expect(keys).toEqual(["a".repeat(32) + ".jpg"]);
    const p = await getProfile(db, w.id);
    expect(p?.name).toBe("Deleted worker");
    expect(p?.mobile).toBe("");
    const [u] = await db.select().from(users).where(eq(users.id, w.id));
    expect(u.email).toMatch(/@deleted\.invalid$/);
    expect((await db.select().from(attendances).where(eq(attendances.userId, w.id))).some((a) => a.nameSnapshot === "Wai Worker")).toBe(true);
    expect(await db.select().from(workerCerts).where(eq(workerCerts.userId, w.id))).toEqual([]);
  });
});

describe("reports and audit", () => {
  it("scopes reports by role and exports CSV", async () => {
    const from = new Date(Date.now() - 86400000), to = new Date(Date.now() + 86400000);
    const rows = await attendanceReport(db, admin.id, company.id, from, to);
    expect(rows.length).toBeGreaterThan(0);
    await expect(attendanceReport(db, mgr.id, company.id, from, to)).rejects.toBeInstanceOf(ForbiddenError); // company-wide is admin only
    expect((await attendanceReport(db, mgr.id, company.id, from, to, site.id)).length).toBe(rows.length);
    expect(attendanceCsv(rows).split("\n")[0]).toContain("Name,Employer");
    expect(hoursByWorker(rows)[0].name).toBe("Wai Worker");
  });

  it("audit log is admin only and records sensitive actions", async () => {
    const log = await auditLog(db, admin.id, company.id);
    const actions = log.map((l) => l.action);
    expect(actions).toContain("company.create");
    expect(actions).toContain("site.create");
    expect(actions).toContain("consent.publish");
    expect(actions).toContain("evacuation.start_drill");
    expect(actions).toContain("company.retention");
    await expect(auditLog(db, mgr.id, company.id)).rejects.toBeInstanceOf(ForbiddenError);
  });
});
