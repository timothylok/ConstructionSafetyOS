import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getDb } from "@/db";
import PhotoForm from "@/components/PhotoForm";
import { formatNz } from "@/lib/time";
import { requireUser } from "@/lib/session";
import { finishTask, myTask, startTask, taskStatus } from "@/lib/tasks";

/** Runs a start/finish step. Module level on purpose: inline server actions must not capture functions or the user object. */
async function submitPhoto(
  userId: string, taskId: string, formData: FormData, run: typeof startTask, done: string,
) {
  const here = `/tasks/${taskId}`;
  const file = formData.get("photo");
  let error = "";
  if (!(file instanceof File) || file.size === 0) error = "Choose a photo first";
  else {
    try {
      await run(await getDb(), userId, taskId, { buffer: Buffer.from(await file.arrayBuffer()), type: file.type });
    } catch (e) {
      error = e instanceof Error ? e.message : "Failed";
    }
  }
  redirect(error ? `${here}?error=${encodeURIComponent(error)}` : `${here}?done=${done}`);
}

export default async function TaskPage({
  params, searchParams,
}: { params: Promise<{ taskId: string }>; searchParams: Promise<{ error?: string; done?: string }> }) {
  const { taskId } = await params;
  const sp = await searchParams;
  const here = `/tasks/${taskId}`;
  const user = await requireUser(here);
  const row = await myTask(await getDb(), user.id, taskId);
  if (!row) notFound();
  const { task, siteName } = row;
  const status = taskStatus(task);

  async function start(formData: FormData) {
    "use server";
    await submitPhoto((await requireUser(here)).id, taskId, formData, startTask, "started");
  }
  async function finish(formData: FormData) {
    "use server";
    await submitPhoto((await requireUser(here)).id, taskId, formData, finishTask, "finished");
  }

  return (
    <main className="mx-auto w-full max-w-2xl p-6 flex flex-col gap-6">
      <Link href="/tasks" className="muted">&larr; My tasks</Link>
      <h1 className="text-3xl font-extrabold">{task.title}</h1>
      <p className="muted">{siteName} · assigned {formatNz(task.createdAt)}</p>
      {sp.error && <p role="alert" className="badge-bad">{sp.error}</p>}
      {sp.done && <p role="status" className="badge-ok">{sp.done === "started" ? "Task started." : "Task finished. Well done."}</p>}

      <section className="card"><p className="whitespace-pre-wrap">{task.description}</p></section>

      {status === "assigned" && <PhotoForm action={start} taskId={taskId} label="Take a before photo to start the task" submitText="Start task" />}
      {task.beforePhotoKey && task.startedAt && (
        <section className="card flex flex-col gap-2">
          <h2 className="text-xl font-bold">Before</h2>
          <p className="muted">Started {formatNz(task.startedAt)}</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/files/${task.beforePhotoKey}`} alt="Before photo" className="w-full rounded-lg" />
        </section>
      )}
      {status === "started" && <PhotoForm action={finish} taskId={taskId} label="Take a job done photo to finish the task" submitText="Finish task" />}
      {task.afterPhotoKey && task.finishedAt && (
        <section className="card flex flex-col gap-2">
          <h2 className="text-xl font-bold">Job done</h2>
          <p className="muted">Finished {formatNz(task.finishedAt)}</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/files/${task.afterPhotoKey}`} alt="Job done photo" className="w-full rounded-lg" />
        </section>
      )}
      {task.managerComment && (
        <section className="card">
          <h2 className="text-xl font-bold">Manager comment</h2>
          <p className="whitespace-pre-wrap">{task.managerComment}</p>
          {task.commentedAt && <p className="muted">{formatNz(task.commentedAt)}</p>}
        </section>
      )}
    </main>
  );
}
