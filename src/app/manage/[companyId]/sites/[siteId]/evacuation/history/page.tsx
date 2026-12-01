import Link from "next/link";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { ForbiddenError } from "@/lib/access";
import { listEvacuations } from "@/lib/evacuation";
import { requireUser } from "@/lib/session";
import { formatNz } from "@/lib/time";

export default async function History({ params }: { params: Promise<{ companyId: string; siteId: string }> }) {
  const { companyId, siteId } = await params;
  const here = `/manage/${companyId}/sites/${siteId}/evacuation/history`;
  const user = await requireUser(here);
  let list;
  try { list = await listEvacuations(await getDb(), user.id, siteId); } catch (e) { if (e instanceof ForbiddenError) redirect("/"); throw e; }
  return (
    <main className="mx-auto w-full max-w-3xl p-6 flex flex-col gap-4">
      <Link href={`/manage/${companyId}/sites/${siteId}/evacuation`} className="muted">&larr; Roll call</Link>
      <h1 className="text-3xl font-extrabold">Evacuation records</h1>
      <ul className="flex flex-col gap-3">
        {list.map((e) => (
          <li key={e.id} className="card flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div className="font-bold">{e.isDrill ? "DRILL " : ""}{e.type}</div>
              <div className="muted">{formatNz(e.startedAt)}{e.endedAt ? ` to ${formatNz(e.endedAt)}` : " (in progress)"}</div>
            </div>
            <div className="flex gap-2">
              <a className="btn" href={`/api/evacuations/${e.id}/export?format=pdf`}>PDF</a>
              <a className="btn" href={`/api/evacuations/${e.id}/export?format=csv`}>CSV</a>
            </div>
          </li>
        ))}
        {list.length === 0 && <li className="muted">No evacuations recorded.</li>}
      </ul>
    </main>
  );
}
