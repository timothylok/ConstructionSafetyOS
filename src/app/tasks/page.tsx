import Link from "next/link";
import { getDb } from "@/db";
import { formatNz } from "@/lib/time";
import { requireUser } from "@/lib/session";
import { myTasks, taskStatus } from "@/lib/tasks";

const SECTIONS = [
  { status: "assigned", title: "To do" },
  { status: "started", title: "In progress" },
  { status: "finished", title: "Finished" },
] as const;

export default async function MyTasks() {
  const user = await requireUser("/tasks");
  const rows = await myTasks(await getDb(), user.id);
  return (
    <main className="mx-auto w-full max-w-2xl p-6 flex flex-col gap-6">
      <Link href="/" className="muted">&larr; Home</Link>
      <h1 className="text-3xl font-extrabold">My tasks</h1>
      {rows.length === 0 && <p className="muted">No tasks assigned to you yet.</p>}
      {SECTIONS.map(({ status, title }) => {
        const list = rows.filter((r) => taskStatus(r.task) === status);
        if (list.length === 0) return null;
        return (
          <section key={status} className="flex flex-col gap-3">
            <h2 className="text-xl font-bold">{title}</h2>
            <ul className="flex flex-col gap-3">
              {list.map(({ task, siteName }) => (
                <li key={task.id} className="card flex items-center justify-between gap-3">
                  <span>
                    <strong>{task.title}</strong>
                    <span className="muted block">{siteName} · assigned {formatNz(task.createdAt)}</span>
                  </span>
                  <Link className="btn" href={`/tasks/${task.id}`}>Open</Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </main>
  );
}
