import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import type { Db } from "@/db";
import { assignSiteManager, createCompany, createSite, ForbiddenError } from "@/lib/access";
import { kioskPunch, kioskSearch, verifyManagerPin } from "@/lib/kiosk";
import { linkWorkerToCompany, setKioskPin, upsertProfile } from "@/lib/passport";
import { openAttendance } from "@/lib/attendance";
import { resetRateLimit, rateLimit } from "@/lib/ratelimit";
import { freshDb, makeUser } from "./helpers";

let db: Db;
let admin: { id: string }, mgr: { id: string }, w: { id: string }, stranger: { id: string }, nopin: { id: string };
let site: { id: string };

beforeAll(async () => {
  db = await freshDb();
  admin = await makeUser(db, "a@k.test");
  mgr = await makeUser(db, "m@k.test");
  w = await makeUser(db, "w@k.test");
  nopin = await makeUser(db, "n@k.test");
  stranger = await makeUser(db, "s@k.test");
  const company = await createCompany(db, admin.id, "K");
  site = await createSite(db, admin.id, company.id, { name: "Gate" });
  await assignSiteManager(db, admin.id, site.id, mgr.id);
  const p = { mobile: "021 123 4567", defaultEmployer: "E", emergencyName: "x", emergencyPhone: "022" };
  await upsertProfile(db, w.id, { name: "Wiremu Kiosk", ...p });
  await upsertProfile(db, nopin.id, { name: "Nina NoPin", ...p });
  await upsertProfile(db, stranger.id, { name: "Wiremu Stranger", ...p });
  await upsertProfile(db, mgr.id, { name: "Mia Manager", ...p });
  for (const u of [w, nopin]) await linkWorkerToCompany(db, company.id, u.id);
  await setKioskPin(db, w.id, "1234");
  await setKioskPin(db, mgr.id, "9999");
});

beforeEach(() => resetRateLimit());

describe("kiosk", () => {
  it("searches only workers linked to the company and needs site access", async () => {
    expect((await kioskSearch(db, mgr.id, site.id, "wire")).map((r) => r.name)).toEqual(["Wiremu Kiosk"]);
    expect(await kioskSearch(db, mgr.id, site.id, "w")).toEqual([]);
    await expect(kioskSearch(db, stranger.id, site.id, "wire")).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("rejects wrong PIN and missing PIN", async () => {
    expect(await kioskPunch(db, mgr.id, site.id, w.id, "0000")).toEqual({ ok: false, reason: "bad_pin" });
    expect(await kioskPunch(db, mgr.id, site.id, nopin.id, "1234")).toEqual({ ok: false, reason: "no_pin" });
    expect(await kioskPunch(db, mgr.id, site.id, stranger.id, "1234")).toEqual({ ok: false, reason: "unknown_worker" });
  });

  it("toggles in and out with the correct PIN", async () => {
    const a = await kioskPunch(db, mgr.id, site.id, w.id, "1234");
    expect(a).toMatchObject({ ok: true, action: "in", name: "Wiremu Kiosk" });
    expect((await openAttendance(db, w.id))?.methodIn).toBe("kiosk");
    const b = await kioskPunch(db, mgr.id, site.id, w.id, "1234");
    expect(b).toMatchObject({ ok: true, action: "out" });
    expect(await openAttendance(db, w.id)).toBeNull();
  });

  it("locks after repeated wrong PINs", async () => {
    for (let i = 0; i < 5; i++) await kioskPunch(db, mgr.id, site.id, w.id, "0000");
    expect(await kioskPunch(db, mgr.id, site.id, w.id, "1234")).toEqual({ ok: false, reason: "locked" });
  });

  it("manager PIN gates leaving kiosk mode", async () => {
    expect(await verifyManagerPin(db, mgr.id, "9999")).toBe(true);
    expect(await verifyManagerPin(db, mgr.id, "1111")).toBe(false);
  });

  it("rate limiter window expires", () => {
    expect(rateLimit("k", 1, 1000, 0)).toBe(true);
    expect(rateLimit("k", 1, 1000, 500)).toBe(false);
    expect(rateLimit("k", 1, 1000, 1500)).toBe(true);
  });
});
