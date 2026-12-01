import { describe, it, expect, beforeAll } from "vitest";
import type { Db } from "@/db";
import {
  createCompany, createSite, listSites, listMyCompanies, assignSiteManager,
  requireSiteAccess, rotateQrToken, updateSite, ForbiddenError,
} from "@/lib/access";
import { freshDb, makeUser } from "./helpers";

let db: Db;
let adminA: { id: string }, adminB: { id: string }, mgrA: { id: string }, stranger: { id: string };
let companyA: { id: string }, companyB: { id: string };
let siteA1: { id: string; qrToken: string }, siteA2: { id: string }, siteB1: { id: string };

beforeAll(async () => {
  db = await freshDb();
  adminA = await makeUser(db, "a@a.test");
  adminB = await makeUser(db, "b@b.test");
  mgrA = await makeUser(db, "m@a.test");
  stranger = await makeUser(db, "s@x.test");
  companyA = await createCompany(db, adminA.id, "Company A");
  companyB = await createCompany(db, adminB.id, "Company B");
  siteA1 = await createSite(db, adminA.id, companyA.id, { name: "A1" });
  siteA2 = await createSite(db, adminA.id, companyA.id, { name: "A2" });
  siteB1 = await createSite(db, adminB.id, companyB.id, { name: "B1" });
  await assignSiteManager(db, adminA.id, siteA1.id, mgrA.id);
});

describe("tenant isolation", () => {
  it("admin sees only their own company's sites", async () => {
    const mine = await listSites(db, adminA.id, companyA.id);
    expect(mine.map((s) => s.name).sort()).toEqual(["A1", "A2"]);
    await expect(listSites(db, adminA.id, companyB.id)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("admin of company B cannot read or modify company A sites", async () => {
    await expect(requireSiteAccess(db, adminB.id, siteA1.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(updateSite(db, adminB.id, siteA1.id, { name: "hacked" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rotateQrToken(db, adminB.id, siteA1.id)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("non-member cannot create sites in a company", async () => {
    await expect(createSite(db, stranger.id, companyA.id, { name: "x" })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("site manager sees only assigned sites and cannot admin", async () => {
    const visible = await listSites(db, mgrA.id, companyA.id);
    expect(visible.map((s) => s.name)).toEqual(["A1"]);
    await expect(requireSiteAccess(db, mgrA.id, siteA2.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createSite(db, mgrA.id, companyA.id, { name: "y" })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rotateQrToken(db, mgrA.id, siteA1.id)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("rotating the QR token changes it", async () => {
    const before = siteA1.qrToken;
    const after = await rotateQrToken(db, adminA.id, siteA1.id);
    expect(after.qrToken).not.toBe(before);
    expect(after.qrToken.length).toBeGreaterThanOrEqual(20);
  });

  it("listMyCompanies is scoped to the user", async () => {
    expect((await listMyCompanies(db, adminA.id)).map((c) => c.id)).toEqual([companyA.id]);
    expect(await listMyCompanies(db, stranger.id)).toEqual([]);
    expect(siteB1.id).toBeTruthy();
  });
});
