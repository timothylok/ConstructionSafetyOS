import { describe, it, expect, beforeAll } from "vitest";
import type { Db } from "@/db";
import { assignSiteManager, createCompany, createSite, ForbiddenError } from "@/lib/access";
import { signInWithPassword, signUpWithPassword } from "@/lib/auth";
import {
  MAX_TASK_PHOTO_BYTES, addWorker, canViewTaskPhoto, commentOnTask, createTask, finishTask,
  listWorkers, myTask, myTasks, siteTask, siteTasks, startTask,
} from "@/lib/tasks";
import { freshDb, makeUser } from "./helpers";

let db: Db;
let admin: { id: string }, mgr: { id: string }, otherMgr: { id: string }, otherAdmin: { id: string };
let site: { id: string }, otherSite: { id: string }, siteNoMgr: { id: string };
let workerId: string, task: { id: string };
const photo = (size = 1000) => ({ buffer: Buffer.alloc(size, 1), type: "image/jpeg" });

beforeAll(async () => {
  db = await freshDb();
  admin = await makeUser(db, "admin@t.test");
  mgr = await makeUser(db, "mgr@t.test");
  otherMgr = await makeUser(db, "other-mgr@t.test");
  otherAdmin = await makeUser(db, "other-admin@t.test");
  const company = await createCompany(db, admin.id, "T Co");
  const otherCompany = await createCompany(db, otherAdmin.id, "Other Co");
  site = await createSite(db, admin.id, company.id, { name: "S1" });
  siteNoMgr = await createSite(db, admin.id, company.id, { name: "S2" });
  otherSite = await createSite(db, otherAdmin.id, otherCompany.id, { name: "O1" });
  await assignSiteManager(db, admin.id, site.id, mgr.id);
  await assignSiteManager(db, otherAdmin.id, otherSite.id, otherMgr.id);
  workerId = (await addWorker(db, mgr.id, site.id, "  New.Worker@T.test ", "temp-pass-1")).userId;
  task = await createTask(db, mgr.id, site.id, { workerUserId: workerId, title: "Fix gate", description: "Replace the hinge" });
});

describe("adding workers", () => {
  it("creates an account the worker can sign in to with the temporary password", async () => {
    expect((await signInWithPassword(db, "new.worker@t.test", "temp-pass-1"))?.id).toBe(workerId);
    expect((await listWorkers(db, mgr.id, site.id)).map((w) => w.email)).toContain("new.worker@t.test");
  });

  it("never changes the password of an existing account, only links it", async () => {
    await signUpWithPassword(db, "existing@t.test", "their-own-password");
    const r = await addWorker(db, mgr.id, site.id, "existing@t.test", "manager-chosen");
    expect(r.created).toBe(false);
    expect(await signInWithPassword(db, "existing@t.test", "manager-chosen")).toBeNull();
    expect(await signInWithPassword(db, "existing@t.test", "their-own-password")).not.toBeNull();
  });

  it("rejects a short temporary password and managers of other sites", async () => {
    await expect(addWorker(db, mgr.id, site.id, "short@t.test", "abc")).rejects.toThrow(/at least/);
    await expect(addWorker(db, otherMgr.id, site.id, "x@t.test", "long-enough-1")).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe("task flow", () => {
  it("cannot assign to a worker outside the company", async () => {
    const stranger = await makeUser(db, "stranger@t.test");
    await expect(createTask(db, mgr.id, site.id, { workerUserId: stranger.id, title: "x", description: "y" })).rejects.toThrow(/not part of/);
  });

  it("must be started before finishing, and photos are checked", async () => {
    await expect(finishTask(db, workerId, task.id, photo())).rejects.toThrow(/Start the task/);
    await expect(startTask(db, workerId, task.id, photo(MAX_TASK_PHOTO_BYTES + 1))).rejects.toThrow(/max 4.4 MB/);
    await expect(startTask(db, workerId, task.id, { buffer: Buffer.alloc(10), type: "application/pdf" })).rejects.toThrow(/JPG, PNG or WebP/);
    expect((await myTask(db, workerId, task.id))!.task.startedAt).toBeNull();
  });

  it("logs timestamps for each step and cannot repeat a step", async () => {
    const started = await startTask(db, workerId, task.id, photo());
    expect(started.startedAt).toBeInstanceOf(Date);
    expect(started.beforePhotoKey).toBeTruthy();
    await expect(startTask(db, workerId, task.id, photo())).rejects.toThrow(/already started/);
    await expect(commentOnTask(db, mgr.id, task.id, "too early")).rejects.toThrow(/not finished/);
    const finished = await finishTask(db, workerId, task.id, photo());
    expect(finished.finishedAt!.getTime()).toBeGreaterThanOrEqual(finished.startedAt!.getTime());
    expect(finished.afterPhotoKey).toBeTruthy();
    await expect(finishTask(db, workerId, task.id, photo())).rejects.toThrow(/already finished/);
  });

  it("manager can comment on a finished task and the comment is recorded", async () => {
    const t = await commentOnTask(db, mgr.id, task.id, "Looks good");
    expect(t.managerComment).toBe("Looks good");
    expect(t.commentedBy).toBe(mgr.id);
    expect(t.commentedAt).toBeInstanceOf(Date);
  });
});

describe("access", () => {
  it("only the assigned worker sees a task or can act on it", async () => {
    const other = await makeUser(db, "other-worker@t.test");
    expect(await myTasks(db, other.id)).toHaveLength(0);
    expect(await myTask(db, other.id, task.id)).toBeNull();
    await expect(startTask(db, other.id, task.id, photo())).rejects.toBeInstanceOf(ForbiddenError);
    expect(await myTasks(db, workerId)).toHaveLength(1);
  });

  it("managers see tasks for their sites only; admin sees all company sites", async () => {
    expect(await siteTasks(db, mgr.id, site.id)).toHaveLength(1);
    expect(await siteTasks(db, admin.id, site.id)).toHaveLength(1);
    await expect(siteTasks(db, otherMgr.id, site.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(siteTask(db, otherAdmin.id, task.id)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(commentOnTask(db, otherMgr.id, task.id, "hi")).rejects.toBeInstanceOf(ForbiddenError);
    // a manager assigned to a different site of the same company has no access either
    const mgr2 = await makeUser(db, "mgr2@t.test");
    await assignSiteManager(db, admin.id, siteNoMgr.id, mgr2.id);
    await expect(siteTask(db, mgr2.id, task.id)).rejects.toBeInstanceOf(ForbiddenError);
    void otherSite;
  });

  it("task photos are visible to the worker and site managers only", async () => {
    const t = (await myTask(db, workerId, task.id))!.task;
    for (const key of [t.beforePhotoKey!, t.afterPhotoKey!]) {
      expect(await canViewTaskPhoto(db, workerId, key)).toBe(true);
      expect(await canViewTaskPhoto(db, mgr.id, key)).toBe(true);
      expect(await canViewTaskPhoto(db, admin.id, key)).toBe(true);
      expect(await canViewTaskPhoto(db, otherMgr.id, key)).toBe(false);
      expect(await canViewTaskPhoto(db, otherAdmin.id, key)).toBe(false);
    }
    expect(await canViewTaskPhoto(db, workerId, "0".repeat(32) + ".jpg")).toBe(false);
  });
});
