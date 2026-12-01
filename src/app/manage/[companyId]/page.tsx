import Link from "next/link";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { listSites, ForbiddenError } from "@/lib/access";
import { requireUser } from "@/lib/session";

export default async function ManageHome({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const user = await requireUser(`/manage/${companyId}`);
  let sites;
  try { sites = await listSites(await getDb(), user.id, companyId); } catch (e) { if (e instanceof ForbiddenError) redirect("/"); throw e; }
  return (
    <main className="mx-auto w-full max-w-2xl p-6 flex flex-col gap-6">
      <Link href="/" className="muted">&larr; Companies</Link>
      <h1 className="text-3xl font-extrabold">Your sites</h1>
      <ul className="flex flex-col gap-3">
        {sites.map((s) => (
          <li key={s.id} className="card flex items-center justify-between gap-3">
            <span className="font-bold text-xl">{s.name}</span>
            <Link className="btn btn-primary" href={`/manage/${companyId}/sites/${s.id}`}>Open</Link>
          </li>
        ))}
        {sites.length === 0 && <li className="muted">You have not been assigned to a site yet.</li>}
      </ul>
    </main>
  );
}
