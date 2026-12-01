import { describe, it, expect, beforeAll } from "vitest";
import type { Db } from "@/db";
import { assignSiteManager, createCompany, createSite } from "@/lib/access";
import { certWarningsFor, ensureSystemCertTypes, listCertTypes, setSiteRequiredCerts } from "@/lib/certs";
import {
  addCert, canViewPassport, checkPin, isProfileComplete, linkWorkerToCompany, normaliseNzMobile,
  profileSchema, setKioskPin, getProfile, upsertProfile,
} from "@/lib/passport";
import { freshDb, makeUser } from "./helpers";

describe("normaliseNzMobile", () => {
  it.each([
    ["021 123 4567", "+64211234567"],
    ["+64 21 123 4567", "+64211234567"],
    ["0064211234567", "+64211234567"],
    ["027-555-1234", "+64275551234"],
  ])("%s -> %s", (input, out) => expect(normaliseNzMobile(input)).toBe(out));

  it.each(["09 123 4567", "12345", "+61412345678", ""])("rejects %s", (input) =>
    expect(normaliseNzMobile(input)).toBeNull());
});

describe("passport", () => {
  let db: Db;
  let admin: { id: string }, worker: { id: string }, other: { id: string };
  let companyA: { id: string }, companyB: { id: string };
  let site: { id: string };

  beforeAll(async () => {
    db = await freshDb();
    await ensureSystemCertTypes(db);
    admin = await makeUser(db, "admin@a.test");
    const adminB = await makeUser(db, "admin@b.test");
    worker = await makeUser(db, "w@x.test");
    other = await makeUser(db, "o@x.test");
    companyA = await createCompany(db, admin.id, "A");
    companyB = await createCompany(db, adminB.id, "B");
    site = await createSite(db, admin.id, companyA.id, { name: "S" });
    await assignSiteManager(db, admin.id, site.id, other.id);
  });

  it("validates and saves a profile; completeness requires emergency contact", async () => {
    const parsed = profileSchema.parse({ name: "Sam Builder", mobile: "021 123 4567", defaultEmployer: "Sparky Ltd" });
    expect(parsed.mobile).toBe("+64211234567");
    await upsertProfile(db, worker.id, parsed);
    expect(isProfileComplete(await getProfile(db, worker.id))).toBe(false);
    await upsertProfile(db, worker.id, { ...parsed, emergencyName: "Pat", emergencyPhone: "022 000 0000" });
    expect(isProfileComplete(await getProfile(db, worker.id))).toBe(true);
    expect(profileSchema.safeParse({ name: "Sam", mobile: "bad" }).success).toBe(false);
  });

  it("company sees a passport only after the worker is linked to it", async () => {
    expect(await canViewPassport(db, admin.id, worker.id, companyA.id)).toBe(false);
    await linkWorkerToCompany(db, companyA.id, worker.id);
    expect(await canViewPassport(db, admin.id, worker.id, companyA.id)).toBe(true);
    expect(await canViewPassport(db, other.id, worker.id, companyA.id)).toBe(true); // site manager of A
    expect(await canViewPassport(db, admin.id, worker.id, companyB.id)).toBe(false); // wrong company
    expect(await canViewPassport(db, worker.id, worker.id, companyB.id)).toBe(true); // self
  });

  it("warns on missing and expired required certs, never throws", async () => {
    const types = await listCertTypes(db, companyA.id);
    const heights = types.find((t) => t.name === "Working at Heights")!;
    const sitesafe = types.find((t) => t.name === "Site Safe Passport")!;
    await setSiteRequiredCerts(db, admin.id, site.id, [heights.id, sitesafe.id]);

    let w = await certWarningsFor(db, worker.id, site.id);
    expect(w.map((x) => x.problem).sort()).toEqual(["missing", "missing"]);

    await addCert(db, worker.id, { certTypeId: heights.id, expiresOn: "2020-01-01" });
    await addCert(db, worker.id, { certTypeId: sitesafe.id, expiresOn: "2099-01-01" });
    w = await certWarningsFor(db, worker.id, site.id);
    expect(w).toEqual([{ certTypeId: heights.id, name: "Working at Heights", problem: "expired" }]);

    await addCert(db, worker.id, { certTypeId: heights.id, expiresOn: "2099-01-01" });
    expect(await certWarningsFor(db, worker.id, site.id)).toEqual([]);
  });

  it("ignores cert types from another company when setting site requirements", async () => {
    const adminB = await makeUser(db, "admin2@b.test");
    const cB = await createCompany(db, adminB.id, "B2");
    const { createCertType } = await import("@/lib/certs");
    const foreign = await createCertType(db, adminB.id, cB.id, "Foreign cert");
    await setSiteRequiredCerts(db, admin.id, site.id, [foreign.id]);
    expect(await certWarningsFor(db, worker.id, site.id)).toEqual([]);
  });

  it("kiosk PIN hashes and verifies", async () => {
    await setKioskPin(db, worker.id, "4821");
    const p = await getProfile(db, worker.id);
    expect(p!.kioskPinHash).not.toContain("4821");
    expect(checkPin(p!.kioskPinHash, "4821")).toBe(true);
    expect(checkPin(p!.kioskPinHash, "1234")).toBe(false);
    expect(checkPin(null, "4821")).toBe(false);
    await expect(setKioskPin(db, worker.id, "12")).rejects.toThrow();
  });
});
