import { describe, it, expect, beforeAll } from "vitest";
import type { Db } from "@/db";
import { createCompany, createSite, ForbiddenError } from "@/lib/access";
import {
  completionRegister, createInduction, getVersionContent, gradeQuiz, hasValidCompletion, inductionForSite,
  newDraftFromLatest, publishVersion, saveDraftContent, submitInduction, type InductionContent,
} from "@/lib/inductions";
import { freshDb, makeUser } from "./helpers";

const content: InductionContent = {
  passMark: 50,
  expiryMonths: 12,
  declaration: "I have read and understood this induction.",
  sections: [{ title: "Emergency", body: "Assembly point is the car park." }],
  questions: [
    { prompt: "Where is the assembly point?", options: ["Car park", "Roof"], correctIndex: 0 },
    { prompt: "Hard hats?", options: ["Optional", "Always"], correctIndex: 1 },
  ],
};

let db: Db;
let admin: { id: string }, worker: { id: string }, outsider: { id: string };
let company: { id: string };
let site: { id: string };

beforeAll(async () => {
  db = await freshDb();
  admin = await makeUser(db, "a@a.test");
  worker = await makeUser(db, "w@a.test");
  outsider = await makeUser(db, "o@a.test");
  company = await createCompany(db, admin.id, "A");
  site = await createSite(db, admin.id, company.id, { name: "S" });
});

describe("quiz grading", () => {
  it("scores by percentage", () => {
    expect(gradeQuiz(content.questions, [0, 1])).toBe(100);
    expect(gradeQuiz(content.questions, [0, 0])).toBe(50);
    expect(gradeQuiz(content.questions, [])).toBe(0);
    expect(gradeQuiz([], [])).toBe(100);
  });
});

describe("induction lifecycle", () => {
  let inductionId: string;
  let v1: string;

  it("only admins can create; drafts are editable, published versions are not", async () => {
    await expect(createInduction(db, outsider.id, company.id, { title: "x" })).rejects.toBeInstanceOf(ForbiddenError);
    const { induction, version } = await createInduction(db, admin.id, company.id, { title: "Site induction" });
    inductionId = induction.id;
    v1 = version.id;
    await expect(publishVersion(db, admin.id, v1, { requiresReinduction: true })).rejects.toThrow(/section/);
    await saveDraftContent(db, admin.id, v1, content);
    await publishVersion(db, admin.id, v1, { requiresReinduction: true });
    await expect(saveDraftContent(db, admin.id, v1, content)).rejects.toThrow(/Published/);
  });

  it("applies to the site and a failed quiz does not complete", async () => {
    const found = await inductionForSite(db, company.id, site.id);
    expect(found?.version.id).toBe(v1);
    const fail = await submitInduction(db, worker.id, v1, { answers: [1, 0], signedName: "W" });
    expect(fail.passed).toBe(false);
    expect(await hasValidCompletion(db, worker.id, company.id, inductionId)).toBe(false);
  });

  it("passing records a signed completion with attempt count and expiry", async () => {
    const ok = await submitInduction(db, worker.id, v1, { answers: [0, 1], signedName: "Wendy Worker", signatureData: "data:image/png;base64,AAAA" });
    expect(ok.passed).toBe(true);
    if (ok.passed) {
      expect(ok.attempts).toBe(2);
      expect(ok.completion.expiresAt).toBeTruthy();
    }
    expect(await hasValidCompletion(db, worker.id, company.id, inductionId)).toBe(true);
    expect((await completionRegister(db, admin.id, company.id))).toHaveLength(1);
    await expect(completionRegister(db, outsider.id, company.id)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("a new version that requires re-induction invalidates old completions", async () => {
    const draft = await newDraftFromLatest(db, admin.id, inductionId);
    expect(draft.version).toBe(2);
    const copied = await getVersionContent(db, draft.id);
    expect(copied.sections).toHaveLength(1);
    expect(copied.questions).toHaveLength(2);
    await publishVersion(db, admin.id, draft.id, { requiresReinduction: true });
    expect(await hasValidCompletion(db, worker.id, company.id, inductionId)).toBe(false);
  });

  it("a minor version keeps the previous completion valid", async () => {
    const draft = await newDraftFromLatest(db, admin.id, inductionId);
    expect(draft.version).toBe(3);
    await publishVersion(db, admin.id, draft.id, { requiresReinduction: false });
    // worker completed v1, v2 required re-induction, so v1 does not carry over past v2
    expect(await hasValidCompletion(db, worker.id, company.id, inductionId)).toBe(false);
    const v3 = draft.id;
    const ok = await submitInduction(db, worker.id, v3, { answers: [0, 1], signedName: "Wendy" });
    expect(ok.passed).toBe(true);
    const d4 = await newDraftFromLatest(db, admin.id, inductionId);
    await publishVersion(db, admin.id, d4.id, { requiresReinduction: false });
    expect(await hasValidCompletion(db, worker.id, company.id, inductionId)).toBe(true);
  });

  it("expired completions are not valid", async () => {
    const future = new Date(Date.now() + 2 * 365 * 24 * 3600 * 1000);
    expect(await hasValidCompletion(db, worker.id, company.id, inductionId, future)).toBe(false);
  });

  it("site-specific induction takes precedence over company-wide", async () => {
    const { induction, version } = await createInduction(db, admin.id, company.id, { title: "Site only", siteId: site.id });
    await saveDraftContent(db, admin.id, version.id, content);
    await publishVersion(db, admin.id, version.id, { requiresReinduction: true });
    const found = await inductionForSite(db, company.id, site.id);
    expect(found?.induction.id).toBe(induction.id);
  });
});
