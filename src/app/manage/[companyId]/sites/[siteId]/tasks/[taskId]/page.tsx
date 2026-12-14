import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { ForbiddenError } from "@/lib/access";
import { formatNz } from "@/lib/time";
import { requireUser } from "@/lib/session";
import { commentOnTask, deleteTask, listWorkers, reopenTask, siteTask, taskStatus, updateTask } from "@/lib/tasks";

const SAVED: Record<string, string> = {
  comment: "Comment saved.",
  updated: "Task updated.",
  reopened: "Sent back to the worker.",
};

export default async function ReviewTask({
  params, searchParams,
}: { params: Promise<{ companyId: string; siteId: string; taskId: string }>; searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { companyId, siteId, taskId } = await params;
  const sp = await searchParams;
  const list = `/manage/${companyId}/sites/${siteId}/tasks`;
  const here = `${list}/${taskId}`;
  const user = await requireUser(here);
  const db = await getDb();
  let row;
  try {
    row = await siteTask(db, user.id, taskId);
    if (row.task.siteId !== siteId || row.task.companyId !== companyId) throw new ForbiddenError();
  } catch (e) { if (e instanceof ForbiddenError) notFound(); throw e; }
  const { task, workerEmail, workerName } = row;
  const workers = task.startedAt ? [] : await listWorkers(db, user.id, siteId);


  async function save(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    const comment = z.string().trim().min(1).max(2000).safeParse(formData.get("comment"));
    if (!comment.success) redirect(`${here}?error=${encodeURIComponent("Write a comment first")}`);
    try { await commentOnTask(await getDb(), u.id, taskId, comment.data); }
    catch (e) { redirect(`${here}?error=${encodeURIComponent(e instanceof Error ? e.message : "Failed")}`); }
    redirect(`${here}?saved=comment`);
  }

  async function sendBack(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    const comment = z.string().trim().min(1).max(2000).safeParse(formData.get("comment"));
    if (!comment.success) redirect(`${here}?error=${encodeURIComponent("Say what needs fixing before sending it back")}`);
    try { await reopenTask(await getDb(), u.id, taskId, comment.data); }
    catch (e) { redirect(`${here}?error=${encodeURIComponent(e instanceof Error ? e.message : "Failed")}`); }
    redirect(`${here}?saved=reopened`);
  }

  async function edit(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    const input = z.object({
      workerUserId: z.string().uuid(),
      title: z.string().trim().min(2).max(120),
      description: z.string().trim().min(1).max(2000),
    }).safeParse(Object.fromEntries(formData));
    if (!input.success) redirect(`${here}?error=${encodeURIComponent("Choose a worker and fill in the title and description")}`);
    try { await updateTask(await getDb(), u.id, taskId, input.data); }
    catch (e) { redirect(`${here}?error=${encodeURIComponent(e instanceof Error ? e.message : "Failed")}`); }
    redirect(`${here}?saved=updated`);
  }

  async function remove() {
    "use server";
    const u = await requireUser(here);
    try { await deleteTask(await getDb(), u.id, taskId); }
    catch (e) { redirect(`${here}?error=${encodeURIComponent(e instanceof Error ? e.message : "Failed")}`); }
    redirect(`${list}?done=deleted`);
  }

  return (
    <main className="mx-auto w-full max-w-3xl p-6 flex flex-col gap-6">
      <Link href={list} className="muted">&larr; Tasks</Link>
      <h1 className="text-3xl font-extrabold">{task.title}</h1>
      <p className="muted">{workerName ?? workerEmail} · {taskStatus(task)}</p>
      {sp.error && <p role="alert" className="badge-bad">{sp.error}</p>}
      {sp.saved && SAVED[sp.saved] && <p role="status" className="badge-ok">{SAVED[sp.saved]}</p>}

      {task.startedAt ? (
        <section className="card"><p className="whitespace-pre-wrap">{task.description}</p></section>
      ) : (
        <form action={edit} className="card flex flex-col gap-3">
          <h2 className="text-xl font-bold">Edit task</h2>
          <p className="muted">You can change or delete a task until the worker starts it.</p>
          <select name="workerUserId" required defaultValue={task.workerUserId} className="input" aria-label="Worker">
            {workers.map((w) => <option key={w.userId} value={w.userId}>{w.name ? `${w.name} (${w.email})` : w.email}</option>)}
          </select>
          <input name="title" required minLength={2} maxLength={120} defaultValue={task.title} aria-label="Task title" className="input" />
          <textarea name="description" required maxLength={2000} rows={4} defaultValue={task.description} aria-label="Task description" className="input" />
          <div className="flex gap-3 flex-wrap">
            <button className="btn btn-primary" type="submit">Save changes</button>
            <button className="btn btn-danger" type="submit" formAction={remove} formNoValidate>Delete task</button>
          </div>
        </form>
      )}

      <ul className="card flex flex-col gap-1">
        <li>Assigned: {formatNz(task.createdAt)}</li>
        <li>Started: {task.startedAt ? formatNz(task.startedAt) : "not yet"}</li>
        <li>Finished: {task.finishedAt ? formatNz(task.finishedAt) : "not yet"}</li>
      </ul>

      <div className="grid gap-4 sm:grid-cols-2">
        <section className="card flex flex-col gap-2">
          <h2 className="text-xl font-bold">Before</h2>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {task.beforePhotoKey ? <img src={`/api/files/${task.beforePhotoKey}`} alt="Before photo" className="w-full rounded-lg" /> : <p className="muted">No photo yet.</p>}
        </section>
        <section className="card flex flex-col gap-2">
          <h2 className="text-xl font-bold">Job done</h2>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {task.afterPhotoKey ? <img src={`/api/files/${task.afterPhotoKey}`} alt="Job done photo" className="w-full rounded-lg" /> : <p className="muted">No photo yet.</p>}
        </section>
      </div>

      {task.finishedAt ? (
        <form action={save} className="card flex flex-col gap-3">
          <label className="label" htmlFor="comment">Manager comment</label>
          <textarea id="comment" name="comment" required maxLength={2000} rows={4} defaultValue={task.managerComment ?? ""} className="input" />
          {task.commentedAt && <p className="muted">Last saved {formatNz(task.commentedAt)}</p>}
          <div className="flex gap-3 flex-wrap">
            <button className="btn btn-primary" type="submit">Save comment</button>
            <button className="btn" type="submit" formAction={sendBack}>Send back for rework</button>
          </div>
          <p className="muted">Sending back needs a comment saying what to fix. The worker then uploads a new job done photo.</p>
        </form>
      ) : task.managerComment ? (
        <section className="card">
          <h2 className="text-xl font-bold">Sent back with this comment</h2>
          <p className="whitespace-pre-wrap">{task.managerComment}</p>
        </section>
      ) : (
        <p className="muted">You can comment once the worker has finished the task.</p>
      )}
    </main>
  );
}
