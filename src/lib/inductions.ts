import { and, asc, count, desc, eq, isNotNull, isNull, or } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import {
  inductionAttempts, inductionCompletions, inductions, inductionSections, inductionVersions, quizQuestions,
} from "@/db/schema";
import { audit, ForbiddenError, isUuid, requireCompanyAdmin } from "./access";
import { linkWorkerToCompany } from "./passport";

export const contentSchema = z.object({
  passMark: z.number().int().min(0).max(100),
  expiryMonths: z.number().int().min(1).max(120).nullable(),
  declaration: z.string().trim().min(5).max(1000),
  sections: z.array(z.object({
    title: z.string().trim().min(1).max(120),
    body: z.string().trim().min(1).max(10000),
    mediaUrl: z.string().url().optional(),
  })).min(1),
  questions: z.array(z.object({
    prompt: z.string().trim().min(1).max(500),
    options: z.array(z.string().trim().min(1).max(200)).min(2).max(6),
    correctIndex: z.number().int().min(0),
  }).refine((q) => q.correctIndex < q.options.length, "correctIndex out of range")),
});
export type InductionContent = z.infer<typeof contentSchema>;

async function loadInduction(db: Db, inductionId: string) {
  if (!isUuid(inductionId)) throw new ForbiddenError("Induction not found");
  const [row] = await db.select().from(inductions).where(eq(inductions.id, inductionId));
  if (!row) throw new ForbiddenError("Induction not found");
  return row;
}

async function loadVersion(db: Db, versionId: string) {
  if (!isUuid(versionId)) throw new ForbiddenError("Version not found");
  const [v] = await db.select().from(inductionVersions).where(eq(inductionVersions.id, versionId));
  if (!v) throw new ForbiddenError("Version not found");
  const ind = await loadInduction(db, v.inductionId);
  return { version: v, induction: ind };
}

export async function createInduction(db: Db, userId: string, companyId: string, input: { title: string; siteId?: string }) {
  await requireCompanyAdmin(db, userId, companyId);
  return db.transaction(async (tx) => {
    const [ind] = await tx.insert(inductions).values({ companyId, siteId: input.siteId ?? null, title: input.title }).returning();
    const [version] = await tx
      .insert(inductionVersions)
      .values({ inductionId: ind.id, version: 1, declaration: "I have read and understood this site induction." })
      .returning();
    return { induction: ind, version };
  });
}

/** Replaces all content of a draft (unpublished) version. Published versions are immutable. */
export async function saveDraftContent(db: Db, userId: string, versionId: string, raw: InductionContent) {
  const content = contentSchema.parse(raw);
  const { version, induction } = await loadVersion(db, versionId);
  await requireCompanyAdmin(db, userId, induction.companyId);
  if (version.publishedAt) throw new Error("Published versions cannot be edited. Create a new draft.");
  await db.transaction(async (tx) => {
    await tx.update(inductionVersions).set({
      passMark: content.passMark, expiryMonths: content.expiryMonths, declaration: content.declaration,
    }).where(eq(inductionVersions.id, versionId));
    await tx.delete(inductionSections).where(eq(inductionSections.versionId, versionId));
    await tx.delete(quizQuestions).where(eq(quizQuestions.versionId, versionId));
    await tx.insert(inductionSections).values(content.sections.map((s, i) => ({ versionId, position: i, ...s })));
    if (content.questions.length) {
      await tx.insert(quizQuestions).values(content.questions.map((q, i) => ({ versionId, position: i, ...q })));
    }
  });
}

export async function publishVersion(db: Db, userId: string, versionId: string, opts: { requiresReinduction: boolean }) {
  const { version, induction } = await loadVersion(db, versionId);
  await requireCompanyAdmin(db, userId, induction.companyId);
  if (version.publishedAt) return version;
  const [{ n }] = await db.select({ n: count() }).from(inductionSections).where(eq(inductionSections.versionId, versionId));
  if (n === 0) throw new Error("Add at least one section before publishing");
  const [row] = await db
    .update(inductionVersions)
    .set({ publishedAt: new Date(), requiresReinduction: opts.requiresReinduction })
    .where(eq(inductionVersions.id, versionId))
    .returning();
  await audit(db, { companyId: induction.companyId, actorUserId: userId, action: "induction.publish", entity: "induction_version", entityId: versionId, meta: { version: row.version, requiresReinduction: opts.requiresReinduction } });
  return row;
}

/** Copies the latest version into a new draft so a published version is never mutated. */
export async function newDraftFromLatest(db: Db, userId: string, inductionId: string) {
  const ind = await loadInduction(db, inductionId);
  await requireCompanyAdmin(db, userId, ind.companyId);
  const [latest] = await db.select().from(inductionVersions).where(eq(inductionVersions.inductionId, inductionId)).orderBy(desc(inductionVersions.version)).limit(1);
  if (!latest.publishedAt) return latest; // already a draft
  return db.transaction(async (tx) => {
    const [draft] = await tx.insert(inductionVersions).values({
      inductionId, version: latest.version + 1, passMark: latest.passMark, expiryMonths: latest.expiryMonths,
      declaration: latest.declaration,
    }).returning();
    const sections = await tx.select().from(inductionSections).where(eq(inductionSections.versionId, latest.id)).orderBy(asc(inductionSections.position));
    const questions = await tx.select().from(quizQuestions).where(eq(quizQuestions.versionId, latest.id)).orderBy(asc(quizQuestions.position));
    if (sections.length) await tx.insert(inductionSections).values(sections.map((s) => ({ versionId: draft.id, position: s.position, title: s.title, body: s.body, mediaUrl: s.mediaUrl })));
    if (questions.length) await tx.insert(quizQuestions).values(questions.map((q) => ({ versionId: draft.id, position: q.position, prompt: q.prompt, options: q.options, correctIndex: q.correctIndex })));
    return draft;
  });
}

export async function getVersionContent(db: Db, versionId: string) {
  const [sections, questions] = await Promise.all([
    db.select().from(inductionSections).where(eq(inductionSections.versionId, versionId)).orderBy(asc(inductionSections.position)),
    db.select().from(quizQuestions).where(eq(quizQuestions.versionId, versionId)).orderBy(asc(quizQuestions.position)),
  ]);
  return { sections, questions };
}

/** Latest published version of the induction that applies to a site (site-specific beats company-wide). */
export async function inductionForSite(db: Db, companyId: string, siteId: string) {
  const rows = await db
    .select({ induction: inductions, version: inductionVersions })
    .from(inductions)
    .innerJoin(inductionVersions, eq(inductionVersions.inductionId, inductions.id))
    .where(and(
      eq(inductions.companyId, companyId),
      or(eq(inductions.siteId, siteId), isNull(inductions.siteId)),
      isNotNull(inductionVersions.publishedAt),
    ))
    .orderBy(desc(inductionVersions.version));
  const byInduction = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!byInduction.has(r.induction.id)) byInduction.set(r.induction.id, r);
  const latest = [...byInduction.values()];
  return latest.find((r) => r.induction.siteId === siteId) ?? latest.find((r) => r.induction.siteId === null) ?? null;
}

/** Has a non-expired completion of the current version (or of an older one when the update was "minor"). */
export async function hasValidCompletion(db: Db, userId: string, companyId: string, inductionId: string, now = new Date()) {
  const current = await db
    .select().from(inductionVersions)
    .where(and(eq(inductionVersions.inductionId, inductionId), isNotNull(inductionVersions.publishedAt)))
    .orderBy(desc(inductionVersions.version));
  if (current.length === 0) return true; // nothing published, nothing to do
  const latest = current[0];
  const acceptable = new Set<string>([latest.id]);
  // walk back through "minor" updates: while a version does not require re-induction, the previous one still counts
  for (let i = 0; i < current.length - 1 && !current[i].requiresReinduction; i++) acceptable.add(current[i + 1].id);
  const done = await db
    .select().from(inductionCompletions)
    .where(and(eq(inductionCompletions.userId, userId), eq(inductionCompletions.companyId, companyId)));
  return done.some((c) => acceptable.has(c.versionId) && (!c.expiresAt || c.expiresAt > now));
}

export function gradeQuiz(questions: { correctIndex: number }[], answers: number[]): number {
  if (questions.length === 0) return 100;
  const right = questions.filter((q, i) => answers[i] === q.correctIndex).length;
  return Math.round((right / questions.length) * 100);
}

export interface SubmitInput {
  answers: number[];
  signedName: string;
  signatureData?: string; // PNG data URL from the drawn signature
  ip?: string;
  userAgent?: string;
}

/** Grades the quiz, records the attempt, and records the signed completion when passed. */
export async function submitInduction(db: Db, userId: string, versionId: string, input: SubmitInput) {
  const { version, induction } = await loadVersion(db, versionId);
  if (!version.publishedAt) throw new Error("Version is not published");
  const questions = await db.select().from(quizQuestions).where(eq(quizQuestions.versionId, versionId)).orderBy(asc(quizQuestions.position));
  const score = gradeQuiz(questions, input.answers);
  const passed = score >= version.passMark;
  await db.insert(inductionAttempts).values({ userId, versionId, score, passed });
  const [{ n: attempts }] = await db.select({ n: count() }).from(inductionAttempts).where(and(eq(inductionAttempts.userId, userId), eq(inductionAttempts.versionId, versionId)));
  if (!passed) return { passed: false as const, score, attempts };
  if (!input.signedName.trim()) throw new Error("A signature is required");
  const expiresAt = version.expiryMonths ? new Date(Date.now() + version.expiryMonths * 30.44 * 24 * 3600 * 1000) : null;
  const [completion] = await db.insert(inductionCompletions).values({
    userId, companyId: induction.companyId, versionId, score, attempts,
    signedName: input.signedName.trim(), signatureData: input.signatureData, ip: input.ip, userAgent: input.userAgent, expiresAt,
  }).returning();
  return { passed: true as const, score, attempts, completion };
}

/** Starting an induction creates the company link so managers can see the worker's passport. */
export async function startInduction(db: Db, userId: string, companyId: string) {
  await linkWorkerToCompany(db, companyId, userId);
}

export async function completionRegister(db: Db, userId: string, companyId: string) {
  await requireCompanyAdmin(db, userId, companyId);
  return db
    .select({
      userId: inductionCompletions.userId, signedName: inductionCompletions.signedName, signedAt: inductionCompletions.signedAt,
      score: inductionCompletions.score, attempts: inductionCompletions.attempts, expiresAt: inductionCompletions.expiresAt,
      version: inductionVersions.version, title: inductions.title,
    })
    .from(inductionCompletions)
    .innerJoin(inductionVersions, eq(inductionVersions.id, inductionCompletions.versionId))
    .innerJoin(inductions, eq(inductions.id, inductionVersions.inductionId))
    .where(eq(inductionCompletions.companyId, companyId))
    .orderBy(desc(inductionCompletions.signedAt));
}
