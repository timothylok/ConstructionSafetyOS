import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { companyWorkerLinks, sites, tasks, users, workerProfiles } from "@/db/schema";
import { ForbiddenError, audit, isUuid, requireSiteAccess } from "./access";
import { MIN_PASSWORD_LENGTH, normaliseEmail, signUpWithPassword } from "./auth";
import { linkWorkerToCompany } from "./passport";
import { saveUpload } from "./storage";
import { sendEmail } from "./email";

export const MAX_TASK_PHOTO_BYTES = 4_400_000; // under Vercel's 4.5 MB request body cap, with room for the form fields
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export type Task = typeof tasks.$inferSelect;
export const taskStatus = (t: Pick<Task, "startedAt" | "finishedAt">) =>
  t.finishedAt ? "finished" : t.startedAt ? "started" : "assigned";

function validatePhoto(photo: { buffer: Buffer; type: string }) {
  if (!PHOTO_TYPES.has(photo.type)) throw new Error("Upload a JPG, PNG or WebP photo");
  if (photo.buffer.length === 0) throw new Error("Photo is empty");
  if (photo.buffer.length > MAX_TASK_PHOTO_BYTES) throw new Error("Photo is too large (max 4.4 MB)");
}

/**
 * Adds a worker to the site's company. A brand-new email gets the temporary password the manager
 * chose. An email that already has an account is only linked: a manager can never set or reset
 * someone else's password.
 */
export async function addWorker(db: Db, actorId: string, siteId: string, rawEmail: string, tempPassword: string, name?: string) {
  const site = await requireSiteAccess(db, actorId, siteId);
  const email = normaliseEmail(rawEmail);
  const [existing] = await db.select().from(users).where(eq(users.email, email));
  let userId = existing?.id;
  if (!existing) {
    if (tempPassword.length < MIN_PASSWORD_LENGTH) throw new Error(`Temporary password must be at least ${MIN_PASSWORD_LENGTH} characters`);
    userId = (await signUpWithPassword(db, email, tempPassword))!.id;
    // only a brand-new account gets the manager's name; an existing one keeps what it has
    if (name?.trim()) await db.update(users).set({ displayName: name.trim() }).where(eq(users.id, userId));
  }
  await linkWorkerToCompany(db, site.companyId, userId!);
  await audit(db, { companyId: site.companyId, actorUserId: actorId, action: "worker.add", entity: "user", entityId: userId!, meta: { created: !existing } });
  return { userId: userId!, created: !existing };
}

export async function listWorkers(db: Db, actorId: string, siteId: string) {
  const site = await requireSiteAccess(db, actorId, siteId);
  return db
    .select({ userId: users.id, email: users.email, name: sql<string | null>`coalesce(${users.displayName}, ${workerProfiles.name})` })
    .from(companyWorkerLinks)
    .innerJoin(users, eq(users.id, companyWorkerLinks.userId))
    .leftJoin(workerProfiles, eq(workerProfiles.userId, users.id))
    .where(eq(companyWorkerLinks.companyId, site.companyId));
}

export async function createTask(
  db: Db, actorId: string, siteId: string, input: { workerUserId: string; title: string; description: string },
) {
  const site = await requireSiteAccess(db, actorId, siteId);
  const [link] = await db
    .select()
    .from(companyWorkerLinks)
    .where(and(eq(companyWorkerLinks.companyId, site.companyId), eq(companyWorkerLinks.userId, input.workerUserId)));
  if (!link) throw new Error("That worker is not part of this company");
  const [task] = await db
    .insert(tasks)
    .values({ companyId: site.companyId, siteId, workerUserId: input.workerUserId, createdBy: actorId, title: input.title, description: input.description })
    .returning();
  await audit(db, { companyId: site.companyId, actorUserId: actorId, action: "task.create", entity: "task", entityId: task.id });
  return task;
}

/** Worker side. Only the assigned worker can see a task. */
export async function myTasks(db: Db, userId: string) {
  return db
    .select({ task: tasks, siteName: sites.name })
    .from(tasks)
    .innerJoin(sites, eq(sites.id, tasks.siteId))
    .where(eq(tasks.workerUserId, userId))
    .orderBy(desc(tasks.createdAt));
}

export async function myTask(db: Db, userId: string, taskId: string) {
  if (!isUuid(taskId)) return null;
  const [row] = await db
    .select({ task: tasks, siteName: sites.name })
    .from(tasks)
    .innerJoin(sites, eq(sites.id, tasks.siteId))
    .where(and(eq(tasks.id, taskId), eq(tasks.workerUserId, userId)));
  return row ?? null;
}

async function ownTaskOrForbid(db: Db, userId: string, taskId: string) {
  const row = await myTask(db, userId, taskId);
  if (!row) throw new ForbiddenError("Task not found");
  return row.task;
}

export async function startTask(db: Db, userId: string, taskId: string, photo: { buffer: Buffer; type: string }) {
  const task = await ownTaskOrForbid(db, userId, taskId);
  if (task.startedAt) throw new Error("This task was already started");
  validatePhoto(photo);
  const key = await saveUpload(photo.buffer, photo.type);
  const [updated] = await db
    .update(tasks)
    .set({ beforePhotoKey: key, startedAt: new Date() })
    .where(and(eq(tasks.id, taskId), eq(tasks.workerUserId, userId)))
    .returning();
  await audit(db, { companyId: task.companyId, actorUserId: userId, action: "task.start", entity: "task", entityId: taskId });
  return updated;
}

export async function finishTask(db: Db, userId: string, taskId: string, photo: { buffer: Buffer; type: string }) {
  const task = await ownTaskOrForbid(db, userId, taskId);
  if (!task.startedAt) throw new Error("Start the task before finishing it");
  if (task.finishedAt) throw new Error("This task was already finished");
  validatePhoto(photo);
  const key = await saveUpload(photo.buffer, photo.type);
  const [updated] = await db
    .update(tasks)
    .set({ afterPhotoKey: key, finishedAt: new Date() })
    .where(and(eq(tasks.id, taskId), eq(tasks.workerUserId, userId)))
    .returning();
  await audit(db, { companyId: task.companyId, actorUserId: userId, action: "task.finish", entity: "task", entityId: taskId });
  await notifyFinished(db, task);
  return updated;
}

/** Tells whoever assigned the task that it is finished. A failed email must never stop the worker finishing. */
async function notifyFinished(db: Db, task: Task) {
  try {
    const [creator] = await db.select().from(users).where(eq(users.id, task.createdBy));
    const [worker] = await db.select().from(users).where(eq(users.id, task.workerUserId));
    if (!creator || !worker) return;
    const base = process.env.NEXT_PUBLIC_APP_URL ?? "";
    await sendEmail({
      to: creator.email,
      subject: `Task finished: ${task.title}`,
      text: `${worker.displayName ?? worker.email} finished "${task.title}".\n\nReview the photos: ${base}/manage/${task.companyId}/sites/${task.siteId}/tasks/${task.id}`,
    });
  } catch {
    console.error("task finished email failed");
  }
}

/** Manager side. Company admin or a manager assigned to the task's site. */
export async function siteTasks(
  db: Db, actorId: string, siteId: string, filter: { status?: "assigned" | "started" | "finished"; workerUserId?: string } = {},
) {
  await requireSiteAccess(db, actorId, siteId);
  const where = [eq(tasks.siteId, siteId)];
  if (filter.workerUserId) where.push(eq(tasks.workerUserId, filter.workerUserId));
  if (filter.status === "assigned") where.push(isNull(tasks.startedAt));
  if (filter.status === "started") where.push(isNotNull(tasks.startedAt), isNull(tasks.finishedAt));
  if (filter.status === "finished") where.push(isNotNull(tasks.finishedAt));
  return db
    .select({ task: tasks, workerEmail: users.email, workerName: users.displayName })
    .from(tasks)
    .innerJoin(users, eq(users.id, tasks.workerUserId))
    .where(and(...where))
    .orderBy(desc(tasks.createdAt));
}

export async function siteTask(db: Db, actorId: string, taskId: string) {
  if (!isUuid(taskId)) throw new ForbiddenError("Task not found");
  const [row] = await db
    .select({ task: tasks, workerEmail: users.email, workerName: users.displayName })
    .from(tasks)
    .innerJoin(users, eq(users.id, tasks.workerUserId))
    .where(eq(tasks.id, taskId));
  if (!row) throw new ForbiddenError("Task not found");
  await requireSiteAccess(db, actorId, row.task.siteId);
  return row;
}

export async function commentOnTask(db: Db, actorId: string, taskId: string, comment: string) {
  const { task } = await siteTask(db, actorId, taskId);
  if (!task.finishedAt) throw new Error("The task is not finished yet");
  const [updated] = await db
    .update(tasks)
    .set({ managerComment: comment, commentedBy: actorId, commentedAt: new Date() })
    .where(eq(tasks.id, taskId))
    .returning();
  await audit(db, { companyId: task.companyId, actorUserId: actorId, action: "task.comment", entity: "task", entityId: taskId });
  return updated;
}

/** A task can be edited, reassigned or deleted only until the worker starts it. */
export async function updateTask(
  db: Db, actorId: string, taskId: string, input: { workerUserId: string; title: string; description: string },
) {
  const { task } = await siteTask(db, actorId, taskId);
  if (task.startedAt) throw new Error("This task has been started, so it can no longer be changed");
  const [link] = await db
    .select()
    .from(companyWorkerLinks)
    .where(and(eq(companyWorkerLinks.companyId, task.companyId), eq(companyWorkerLinks.userId, input.workerUserId)));
  if (!link) throw new Error("That worker is not part of this company");
  const [updated] = await db.update(tasks).set(input).where(and(eq(tasks.id, taskId), isNull(tasks.startedAt))).returning();
  if (!updated) throw new Error("This task has been started, so it can no longer be changed");
  await audit(db, {
    companyId: task.companyId, actorUserId: actorId, action: "task.update", entity: "task", entityId: taskId,
    meta: { reassigned: task.workerUserId !== input.workerUserId },
  });
  return updated;
}

export async function deleteTask(db: Db, actorId: string, taskId: string) {
  const { task } = await siteTask(db, actorId, taskId);
  const deleted = await db.delete(tasks).where(and(eq(tasks.id, taskId), isNull(tasks.startedAt))).returning();
  if (deleted.length === 0) throw new Error("This task has been started, so it can no longer be deleted");
  await audit(db, { companyId: task.companyId, actorUserId: actorId, action: "task.delete", entity: "task", entityId: taskId });
}

/** Sends a finished task back: the manager's comment explains why, the worker uploads a new job done photo. */
export async function reopenTask(db: Db, actorId: string, taskId: string, comment: string) {
  const { task } = await siteTask(db, actorId, taskId);
  if (!task.finishedAt) throw new Error("Only a finished task can be sent back");
  if (!comment.trim()) throw new Error("Say what needs fixing");
  const [updated] = await db
    .update(tasks)
    .set({ afterPhotoKey: null, finishedAt: null, managerComment: comment.trim(), commentedBy: actorId, commentedAt: new Date() })
    .where(and(eq(tasks.id, taskId), isNotNull(tasks.finishedAt)))
    .returning();
  if (!updated) throw new Error("Only a finished task can be sent back");
  await audit(db, {
    companyId: task.companyId, actorUserId: actorId, action: "task.reopen", entity: "task", entityId: taskId,
    meta: { previousFinishedAt: task.finishedAt.toISOString(), previousAfterPhotoKey: task.afterPhotoKey },
  });
  return updated;
}

/** Task photos are visible to the assigned worker and to managers with access to the task's site. */
export async function canViewTaskPhoto(db: Db, viewerId: string, key: string) {
  const [row] = await db.select().from(tasks).where(eq(tasks.beforePhotoKey, key));
  const task = row ?? (await db.select().from(tasks).where(eq(tasks.afterPhotoKey, key)))[0];
  if (!task) return false;
  if (task.workerUserId === viewerId) return true;
  try {
    await requireSiteAccess(db, viewerId, task.siteId);
    return true;
  } catch (e) {
    if (e instanceof ForbiddenError) return false;
    throw e;
  }
}
