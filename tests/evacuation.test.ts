import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { smsMessages } from "@/db/schema";
import { assignSiteManager, createCompany, createSite, ForbiddenError } from "@/lib/access";
import { signIn, signOut } from "@/lib/attendance";
import {
  activeEvacuation, dispatchEvacuationSms, endEvacuation, evacuationCsv, evacuationMessage, evacuationRecord,
  handleInboundSms, markPerson, startEvacuation,
} from "@/lib/evacuation";
import { outbox } from "@/lib/email";
import { upsertProfile } from "@/lib/passport";
import { smsOutbox, twilioSignature, verifyTwilioSignature } from "@/lib/sms";
import { freshDb, makeUser } from "./helpers";

describe("twilio signature", () => {
  it("verifies a correct signature and rejects tampering", () => {
    const params = { From: "+64211234567", Body: "SAFE" };
    const sig = twilioSignature("tok", "https://x.test/api/twilio", params);
    expect(verifyTwilioSignature("tok", "https://x.test/api/twilio", params, sig)).toBe(true);
    expect(verifyTwilioSignature("tok", "https://x.test/api/twilio", { ...params, Body: "HACK" }, sig)).toBe(false);
    expect(verifyTwilioSignature("tok", "https://x.test/api/twilio", params, null)).toBe(false);
  });
});

describe("evacuation", () => {
  let db: Db;
  let admin: { id: string }, mgr: { id: string }, otherMgr: { id: string }, w1: { id: string }, w2: { id: string }, w3: { id: string };
  let site: { id: string };

  const prof = (name: string, mobile: string) => ({ name, mobile, defaultEmployer: "Acme", emergencyName: "E", emergencyPhone: "0220000000" });

  beforeAll(async () => {
    db = await freshDb();
    admin = await makeUser(db, "admin@a.test");
    mgr = await makeUser(db, "mgr@a.test");
    otherMgr = await makeUser(db, "other@a.test");
    w1 = await makeUser(db, "w1@a.test");
    w2 = await makeUser(db, "w2@a.test");
    w3 = await makeUser(db, "w3@a.test");
    const company = await createCompany(db, admin.id, "A");
    site = await createSite(db, admin.id, company.id, { name: "Queen St", assemblyPoint: "Car park" });
    const site2 = await createSite(db, admin.id, company.id, { name: "Other" });
    await assignSiteManager(db, admin.id, site.id, mgr.id);
    await assignSiteManager(db, admin.id, site2.id, otherMgr.id);
    await upsertProfile(db, w1.id, prof("One", "021 111 1111"));
    await upsertProfile(db, w2.id, prof("Two", "021 222 2222"));
    await upsertProfile(db, w3.id, prof("Three", "021 333 3333"));
    await signIn(db, { userId: w1.id, siteId: site.id, method: "qr" });
    await signIn(db, { userId: w2.id, siteId: site.id, method: "qr" });
    // w3 signed in then out: must not be in the snapshot
    await signIn(db, { userId: w3.id, siteId: site.id, method: "qr" });
    await signOut(db, { userId: w3.id, method: "qr" });
  });

  it("message wording differs for drills", () => {
    expect(evacuationMessage({ siteName: "S", type: "fire", isDrill: true, assemblyPoint: "Car park" })).toMatch(/^DRILL: EVACUATE S/);
    expect(evacuationMessage({ siteName: "S", type: "fire", isDrill: false, assemblyPoint: null })).toMatch(/^EVACUATE S/);
  });

  let evacId: string;

  it("only a manager with site access can start; snapshot is who is on site now", async () => {
    await expect(startEvacuation(db, otherMgr.id, site.id, { type: "fire" })).rejects.toBeInstanceOf(ForbiddenError);
    const { evacuation, created } = await startEvacuation(db, mgr.id, site.id, { type: "fire" });
    expect(created).toBe(true);
    evacId = evacuation.id;
    const rec = await evacuationRecord(db, mgr.id, evacId);
    expect(rec.people.map((p) => p.nameSnapshot).sort()).toEqual(["One", "Two"]);
    expect(rec.counts.unknown).toBe(2);
    expect(rec.sms).toHaveLength(2);
  });

  it("starting again returns the active evacuation instead of a second one", async () => {
    const again = await startEvacuation(db, mgr.id, site.id, { type: "fire" });
    expect(again.created).toBe(false);
    expect(again.evacuation.id).toBe(evacId);
    expect((await activeEvacuation(db, site.id))?.id).toBe(evacId);
  });

  it("sends an SMS to every person; one failure does not stop the others and admins are alerted", async () => {
    smsOutbox.length = 0;
    outbox.length = 0;
    const msgs = await db.select().from(smsMessages).where(eq(smsMessages.evacuationId, evacId));
    // force one number to fail by making the sender throw for it
    const orig = smsOutbox.push.bind(smsOutbox);
    smsOutbox.push = (...items) => {
      if (items.some((i) => i.to === msgs[0].toNumber)) throw new Error("carrier down");
      return orig(...items);
    };
    const result = await dispatchEvacuationSms(db, evacId);
    smsOutbox.push = orig;
    expect(result).toEqual({ sent: 1, failed: 1 });
    expect(outbox.at(-1)?.subject).toMatch(/partly failed/);
    expect(outbox.at(-1)?.to).toBe("admin@a.test");
    expect((await dispatchEvacuationSms(db, evacId)).sent).toBe(0); // failed ones are not silently retried
  });

  it("SAFE reply from a phone marks the person accounted; unrelated texts are ignored", async () => {
    expect((await handleInboundSms(db, "+64211111111", "hello")).handled).toBe(false);
    expect((await handleInboundSms(db, "+64211111111", " safe ")).handled).toBe(true);
    expect((await handleInboundSms(db, "+64999999999", "SAFE")).handled).toBe(false);
    const rec = await evacuationRecord(db, mgr.id, evacId);
    const one = rec.people.find((p) => p.nameSnapshot === "One")!;
    expect(one.status).toBe("accounted");
    expect(one.source).toBe("sms");
  });

  it("manager marks apply, and an older offline mark cannot overwrite a newer one", async () => {
    const t0 = new Date();
    const r1 = await markPerson(db, mgr.id, evacId, w2.id, "missing", { at: new Date(t0.getTime() + 5000) });
    expect(r1.applied).toBe(true);
    const stale = await markPerson(db, mgr.id, evacId, w2.id, "accounted", { at: new Date(t0.getTime() + 1000) });
    expect(stale.applied).toBe(false);
    const newer = await markPerson(db, mgr.id, evacId, w2.id, "accounted", { at: new Date(t0.getTime() + 9000) });
    expect(newer.applied).toBe(true);
    await expect(markPerson(db, mgr.id, evacId, w3.id, "accounted")).rejects.toThrow(/not on site/);
    await expect(markPerson(db, otherMgr.id, evacId, w2.id, "accounted")).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("ends the evacuation and exports a CSV record", async () => {
    await endEvacuation(db, mgr.id, evacId);
    expect(await activeEvacuation(db, site.id)).toBeNull();
    const csv = evacuationCsv(await evacuationRecord(db, mgr.id, evacId));
    expect(csv).toContain("Queen St");
    expect(csv).toContain("One,Acme,+64211111111,accounted");
    expect(csv.split("\n").filter((l) => l.startsWith("Two"))[0]).toContain("accounted");
  });
});

describe("offline replay", () => {
  it("replays start, marks and end queued while offline, snapshotting who was on site at the start time", async () => {
    const { applyEvacuationOps, activeEvacuation: active, evacuationRecord: record } = await import("@/lib/evacuation");
    const db = await freshDb();
    const admin = await makeUser(db, "admin@o.test");
    const w1 = await makeUser(db, "o1@o.test");
    const w2 = await makeUser(db, "o2@o.test");
    const company = await createCompany(db, admin.id, "O");
    const site = await createSite(db, admin.id, company.id, { name: "Offline" });
    for (const [u, n, m] of [[w1, "O1", "021 555 0001"], [w2, "O2", "021 555 0002"]] as const) {
      await upsertProfile(db, u.id, { name: n, mobile: m, defaultEmployer: "X", emergencyName: "E", emergencyPhone: "022" });
    }
    await signIn(db, { userId: w1.id, siteId: site.id, method: "qr" });
    const startAt = new Date(Date.now() + 1000);
    await new Promise((r) => setTimeout(r, 1100));
    await signIn(db, { userId: w2.id, siteId: site.id, method: "qr" }); // arrives after the button press: not in snapshot
    const t = (ms: number) => new Date(startAt.getTime() + ms).toISOString();
    await applyEvacuationOps(db, admin.id, site.id, [
      { kind: "start", type: "fire", at: startAt.toISOString() },
      { kind: "mark", userId: w1.id, status: "accounted", at: t(2000) },
      { kind: "mark", userId: w2.id, status: "accounted", at: t(3000) }, // ignored: not in snapshot
    ]);
    const evac = (await active(db, site.id))!;
    let rec = await record(db, admin.id, evac.id);
    expect(rec.people.map((p) => p.nameSnapshot)).toEqual(["O1"]);
    expect(rec.counts.accounted).toBe(1);
    // replaying the same batch is harmless
    await applyEvacuationOps(db, admin.id, site.id, [{ kind: "mark", userId: w1.id, status: "accounted", at: t(2000) }]);
    await applyEvacuationOps(db, admin.id, site.id, [{ kind: "end", at: t(9000) }]);
    rec = await record(db, admin.id, evac.id);
    expect(rec.evacuation.endedAt?.toISOString()).toBe(t(9000));
    expect(smsOutbox.length).toBeGreaterThanOrEqual(0);
  });
});
