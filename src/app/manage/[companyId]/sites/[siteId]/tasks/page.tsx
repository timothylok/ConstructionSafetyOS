import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { ForbiddenError, requireSiteAccess } from "@/lib/access";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth";
import { formatNz } from "@/lib/time";
import { requireUser } from "@/lib/session";
import { addWorker, createTask, listWorkers, siteTasks, taskStatus } from "@/lib/tasks";

const STATUS_LABEL = { assigned: "Assigned", started: "In progress", finished: "Finished" } as const;

export default async function SiteTasks({
  params, searchParams,
}: { params: Promise<{ companyId: string; siteId: string }>; searchParams: Promise<{ error?: string; done?: string; status?: string; worker?: string }> }) {
  const { companyId, siteId } = await params;
  const sp = await searchParams;
  const here = `/manage/${companyId}/sites/${siteId}/tasks`;
  const user = await requireUser(here);
  const db = await getDb();
  let site;
  try {
    site = await requireSiteAccess(db, user.id, siteId);
    if (site.companyId !== companyId) throw new ForbiddenError();
  } catch (e) { if (e instanceof ForbiddenError) redirect("/"); throw e; }

  async function addWorkerAction(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    let done = "worker";
    try {
      const email = z.string().email().parse(formData.get("email"));
      const name = z.string().trim().max(120).parse(formData.get("name") ?? "");
      const result = await addWorker(await getDb(), u.id, siteId, email, String(formData.get("password") ?? ""), name);
      if (!result.created) done = "worker-existing";
    } catch (e) { redirect(`${here}?error=${encodeURIComponent(e instanceof Error ? e.message : "Failed")}`); }
    redirect(`${here}?done=${done}`);
  }

  async function createTaskAction(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    const input = z.object({
      workerUserId: z.string().uuid(),
      title: z.string().trim().min(2).max(120),
      description: z.string().trim().min(1).max(2000),
    }).safeParse(Object.fromEntries(formData));
    if (!input.success) redirect(`${here}?error=${encodeURIComponent("Choose a worker and fill in the title and description")}`);
    try { await createTask(await getDb(), u.id, siteId, input.data); }
    catch (e) { redirect(`${here}?error=${encodeURIComponent(e instanceof Error ? e.message : "Failed")}`); }
    redirect(`${here}?done=task`);
  }

  const status = (["assigned", "started", "finished"] as const).find((s) => s === sp.status);
  const workerFilter = z.string().uuid().safeParse(sp.worker).data;
  const [workers, rows] = await Promise.all([
    listWorkers(db, user.id, siteId),
    siteTasks(db, user.id, siteId, { status, workerUserId: workerFilter }),
  ]);
  const DONE: Record<string, string> = {
    worker: "Worker added. Give them the temporary password; they sign in with their email.",
    "worker-existing": "That email already has an account, so it was added to your company without changing its password.",
    task: "Task assigned.",
    deleted: "Task deleted.",
  };

  return (
    <main className="mx-auto w-full max-w-3xl p-6 flex flex-col gap-6">
      <Link href={`/manage/${companyId}/sites/${siteId}`} className="muted">&larr; {site.name}</Link>
      <h1 className="text-3xl font-extrabold">Tasks</h1>
      {sp.error && <p role="alert" className="badge-bad">{sp.error}</p>}
      {sp.done && DONE[sp.done] && <p role="status" className="badge-ok">{DONE[sp.done]}</p>}

      <form action={createTaskAction} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Assign a task</h2>
        <select name="workerUserId" required className="input" aria-label="Worker">
          <option value="">Choose a worker…</option>
          {workers.map((w) => <option key={w.userId} value={w.userId}>{w.name ? `${w.name} (${w.email})` : w.email}</option>)}
        </select>
        <input name="title" required minLength={2} maxLength={120} placeholder="Task title" aria-label="Task title" className="input" />
        <textarea name="description" required maxLength={2000} rows={4} placeholder="What needs doing" aria-label="Task description" className="input" />
        <button className="btn btn-primary" type="submit">Assign task</button>
      </form>

      <form action={addWorkerAction} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Add a new worker</h2>
        <p className="muted">Beta sign-in only. The worker signs in with this email and temporary password. If the email already has an account it is added without changing its password.</p>
        <input name="name" maxLength={120} placeholder="Name (optional)" aria-label="Worker name" autoComplete="off" className="input" />
        <input name="email" type="email" required placeholder="worker@example.com" aria-label="Worker email" className="input" />
        <input name="password" type="text" minLength={MIN_PASSWORD_LENGTH} placeholder={`Temporary password (min ${MIN_PASSWORD_LENGTH} characters)`} aria-label="Temporary password" autoComplete="off" className="input" />
        <button className="btn" type="submit">Add worker</button>
      </form>

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-bold">All tasks</h2>
        <form method="get" className="flex gap-3 flex-wrap items-end">
          <select name="status" defaultValue={status ?? ""} className="input w-auto" aria-label="Status">
            <option value="">Any status</option>
            <option value="assigned">Assigned</option>
            <option value="started">In progress</option>
            <option value="finished">Finished</option>
          </select>
          <select name="worker" defaultValue={workerFilter ?? ""} className="input w-auto" aria-label="Worker">
            <option value="">Any worker</option>
            {workers.map((w) => <option key={w.userId} value={w.userId}>{w.name ?? w.email}</option>)}
          </select>
          <button className="btn" type="submit">Filter</button>
          {(status || workerFilter) && <Link className="muted" href={here}>Clear</Link>}
        </form>
        {rows.length === 0 && <p className="muted">{status || workerFilter ? "No tasks match." : "No tasks yet."}</p>}
        <ul className="flex flex-col gap-3">
          {rows.map(({ task, workerEmail, workerName }) => (
            <li key={task.id} className="card flex items-center justify-between gap-3">
              <span>
                <strong>{task.title}</strong>
                <span className="muted block">{workerName ?? workerEmail} · {STATUS_LABEL[taskStatus(task)]}{task.finishedAt ? ` ${formatNz(task.finishedAt)}` : ""}</span>
              </span>
              <Link className="btn" href={`${here}/${task.id}`}>{task.finishedAt ? "Review" : "View"}</Link>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
