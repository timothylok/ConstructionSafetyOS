import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { attendances } from "@/db/schema";
import { assignSiteManager, createCompany, createSite, ForbiddenError } from "@/lib/access";
import {
  headcountByEmployer, managerSignIn, managerSignOut, onSiteList, openAttendance, resolveSiteByToken, runAutoSignOut, signIn, signOut,
} from "@/lib/attendance";
import { addCert, upsertProfile } from "@/lib/passport";
import { ensureSystemCertTypes, listCertTypes, setSiteRequiredCerts } from "@/lib/certs";
import { nextCutoffAfter, zonedToInstant } from "@/lib/time";
import { outbox } from "@/lib/email";
import { freshDb, makeUser } from "./helpers";

describe("time zone cut-offs (Pacific/Auckland)", () => {
  it("converts NZDT wall time to UTC", () => {
    expect(zonedToInstant(2026, 12, 2, 18, 0, "Pacific/Auckland").toISOString()).toBe("2026-12-02T05:00:00.000Z");
    expect(zonedToInstant(2026, 7, 2, 18, 0, "Pacific/Auckland").toISOString()).toBe("2026-07-02T06:00:00.000Z"); // NZST +12
  });

  it("picks the same-day cut-off when signed in before it, next day when after", () => {
    const before = new Date("2026-12-02T00:00:00Z"); // 13:00 NZDT
    expect(nextCutoffAfter(before, "Pacific/Auckland", "18:00").toISOString()).toBe("2026-12-02T05:00:00.000Z");
    const after = new Date("2026-12-02T08:00:00Z"); // 21:00 NZDT
    expect(nextCutoffAfter(after, "Pacific/Auckland", "18:00").toISOString()).toBe("2026-12-03T05:00:00.000Z");
  });
});

describe("attendance", () => {
  let db: Db;
  let admin: { id: string }, mgr: { id: string }, w1: { id: string }, w2: { id: string }, outsider: { id: string };
  let company: { id: string };
  let siteA: { id: string; qrToken: string }, siteB: { id: string };

  const profile = (name: string, employer: string) => ({
    name, mobile: "+64211234567", defaultEmployer: employer, emergencyName: "E", emergencyPhone: "0220000000",
  });

  beforeAll(async () => {
    db = await freshDb();
    await ensureSystemCertTypes(db);
    admin = await makeUser(db, "admin@a.test");
    mgr = await makeUser(db, "mgr@a.test");
    w1 = await makeUser(db, "w1@a.test");
    w2 = await makeUser(db, "w2@a.test");
    outsider = await makeUser(db, "out@x.test");
    company = await createCompany(db, admin.id, "A");
    siteA = await createSite(db, admin.id, company.id, { name: "A" });
    siteB = await createSite(db, admin.id, company.id, { name: "B" });
    await assignSiteManager(db, admin.id, siteA.id, mgr.id);
    await upsertProfile(db, w1.id, profile("Worker One", "Sparky Ltd"));
    await upsertProfile(db, w2.id, profile("Worker Two", "Sparky Ltd"));
  });

  it("resolves only active sites by token", async () => {
    expect((await resolveSiteByToken(db, siteA.qrToken))?.id).toBe(siteA.id);
    expect(await resolveSiteByToken(db, "bogus")).toBeNull();
  });

  it("refuses sign-in with an incomplete profile", async () => {
    await expect(signIn(db, { userId: outsider.id, siteId: siteA.id, method: "qr" })).rejects.toThrow(/Profile/);
  });

  it("signs in, is idempotent, and signs out with duration", async () => {
    const first = await signIn(db, { userId: w1.id, siteId: siteA.id, method: "qr" });
    expect(first.alreadyIn).toBe(false);
    expect(first.attendance.nameSnapshot).toBe("Worker One");
    expect((await signIn(db, { userId: w1.id, siteId: siteA.id, method: "qr" })).alreadyIn).toBe(true);
    const out = await signOut(db, { userId: w1.id, method: "qr" });
    expect(out?.durationMs).toBeGreaterThanOrEqual(0);
    expect(await openAttendance(db, w1.id)).toBeNull();
    expect(await signOut(db, { userId: w1.id, method: "qr" })).toBeNull();
  });

  it("signing in at another site closes the first and flags it", async () => {
    const a = await signIn(db, { userId: w1.id, siteId: siteA.id, method: "qr" });
    await signIn(db, { userId: w1.id, siteId: siteB.id, method: "qr" });
    const [closed] = await db.select().from(attendances).where(eq(attendances.id, a.attendance.id));
    expect(closed.outAt).not.toBeNull();
    expect(closed.flags).toContain("closed_by_signin_elsewhere");
    expect((await openAttendance(db, w1.id))?.siteId).toBe(siteB.id);
    await signOut(db, { userId: w1.id, method: "qr" });
  });

  it("missing certs warn but do not block entry", async () => {
    const types = await listCertTypes(db, company.id);
    const heights = types.find((t) => t.name === "Working at Heights")!;
    await setSiteRequiredCerts(db, admin.id, siteA.id, [heights.id]);
    const { attendance } = await signIn(db, { userId: w2.id, siteId: siteA.id, method: "qr" });
    expect(attendance.warnings).toEqual(["Working at Heights: missing"]);
    await signOut(db, { userId: w2.id, method: "qr" });
    await addCert(db, w2.id, { certTypeId: heights.id, expiresOn: "2099-01-01" });
    const again = await signIn(db, { userId: w2.id, siteId: siteA.id, method: "qr" });
    expect(again.attendance.warnings).toEqual([]);
  });

  it("live list is limited to managers with site access and totals by employer", async () => {
    const list = await onSiteList(db, mgr.id, siteA.id);
    expect(list.map((r) => r.nameSnapshot)).toEqual(["Worker Two"]);
    await expect(onSiteList(db, mgr.id, siteB.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(onSiteList(db, outsider.id, siteA.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(headcountByEmployer(list)).toEqual([{ employer: "Sparky Ltd", count: 1 }]);
  });

  it("manual sign-in/out require a reason, access and are audited", async () => {
    await signOut(db, { userId: w2.id, method: "qr" });
    await expect(managerSignIn(db, mgr.id, siteA.id, w2.id, " ")).rejects.toThrow(/reason/);
    await expect(managerSignIn(db, outsider.id, siteA.id, w2.id, "x")).rejects.toBeInstanceOf(ForbiddenError);
    const r = await managerSignIn(db, mgr.id, siteA.id, w2.id, "Phone dead");
    expect(r.attendance.methodIn).toBe("manual");
    await managerSignOut(db, mgr.id, r.attendance.id, "Left early");
    expect(await openAttendance(db, w2.id)).toBeNull();
  });

  it("auto sign-out closes at the cut-off, not at run time, and emails the worker", async () => {
    const { attendance } = await signIn(db, { userId: w1.id, siteId: siteA.id, method: "qr" });
    const signedInAt = new Date("2026-12-02T00:00:00Z"); // 13:00 NZDT
    await db.update(attendances).set({ inAt: signedInAt }).where(eq(attendances.id, attendance.id));

    expect(await runAutoSignOut(db, new Date("2026-12-02T04:59:00Z"))).toEqual([]); // before 18:00 NZDT
    outbox.length = 0;
    const closed = await runAutoSignOut(db, new Date("2026-12-02T09:00:00Z")); // job ran late
    expect(closed).toEqual([attendance.id]);
    const [row] = await db.select().from(attendances).where(eq(attendances.id, attendance.id));
    expect(row.outAt!.toISOString()).toBe("2026-12-02T05:00:00.000Z");
    expect(row.methodOut).toBe("auto");
    expect(row.flags).toContain("auto_signed_out");
    expect(outbox.at(-1)?.to).toBe("w1@a.test");
    expect(await runAutoSignOut(db, new Date("2026-12-02T09:15:00Z"))).toEqual([]); // idempotent
  });
});
