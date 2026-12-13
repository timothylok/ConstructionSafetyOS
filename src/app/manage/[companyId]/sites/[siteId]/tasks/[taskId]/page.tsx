import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { ForbiddenError } from "@/lib/access";
import { formatNz } from "@/lib/time";
import { requireUser } from "@/lib/session";
import { commentOnTask, siteTask, taskStatus } from "@/lib/tasks";

export default async function ReviewTask({
  params, searchParams,
}: { params: Promise<{ companyId: string; siteId: string; taskId: string }>; searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { companyId, siteId, taskId } = await params;
  const sp = await searchParams;
  const list = `/manage/${companyId}/sites/${siteId}/tasks`;
  const here = `${list}/${taskId}`;
  const user = await requireUser(here);
  let row;
  try {
    row = await siteTask(await getDb(), user.id, taskId);
    if (row.task.siteId !== siteId || row.task.companyId !== companyId) throw new ForbiddenError();
  } catch (e) { if (e instanceof ForbiddenError) notFound(); throw e; }
  const { task, workerEmail } = row;

  async function save(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    const comment = z.string().trim().min(1).max(2000).safeParse(formData.get("comment"));
    if (!comment.success) redirect(`${here}?error=${encodeURIComponent("Write a comment first")}`);
    try { await commentOnTask(await getDb(), u.id, taskId, comment.data); }
    catch (e) { redirect(`${here}?error=${encodeURIComponent(e instanceof Error ? e.message : "Failed")}`); }
    redirect(`${here}?saved=1`);
  }

  return (
    <main className="mx-auto w-full max-w-3xl p-6 flex flex-col gap-6">
      <Link href={list} className="muted">&larr; Tasks</Link>
      <h1 className="text-3xl font-extrabold">{task.title}</h1>
      <p className="muted">{workerEmail} · {taskStatus(task)}</p>
      {sp.error && <p role="alert" className="badge-bad">{sp.error}</p>}
      {sp.saved && <p role="status" className="badge-ok">Comment saved.</p>}

      <section className="card"><p className="whitespace-pre-wrap">{task.description}</p></section>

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
          <button className="btn btn-primary" type="submit">Save comment</button>
        </form>
      ) : (
        <p className="muted">You can comment once the worker has finished the task.</p>
      )}
    </main>
  );
}
