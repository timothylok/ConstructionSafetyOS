import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { createSite, listSites, requireCompanyAdmin, ForbiddenError } from "@/lib/access";
import { requireUser } from "@/lib/session";

export default async function AdminHome({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const user = await requireUser(`/admin/${companyId}`);
  const db = await getDb();
  try {
    await requireCompanyAdmin(db, user.id, companyId);
  } catch (e) {
    if (e instanceof ForbiddenError) redirect("/");
    throw e;
  }

  async function addSite(formData: FormData) {
    "use server";
    const u = await requireUser(`/admin/${companyId}`);
    const input = z
      .object({ name: z.string().trim().min(2).max(120), address: z.string().trim().max(240).optional() })
      .parse({ name: formData.get("name"), address: formData.get("address") || undefined });
    const site = await createSite(await getDb(), u.id, companyId, input);
    redirect(`/admin/${companyId}/sites/${site.id}`);
  }

  const sites = await listSites(db, user.id, companyId);
  return (
    <main className="mx-auto w-full max-w-3xl p-6 flex flex-col gap-6">
      <Link href="/" className="muted">&larr; Companies</Link>
      <h1 className="text-3xl font-extrabold">Sites</h1>
      <ul className="flex flex-col gap-3">
        {sites.map((s) => (
          <li key={s.id} className="card flex items-center justify-between gap-3">
            <div>
              <div className="font-bold">{s.name}</div>
              <div className="muted">{s.address ?? "No address"}{!s.active && " · inactive"}</div>
            </div>
            <div className="flex gap-2">
              <Link className="btn" href={`/manage/${companyId}/sites/${s.id}`}>Live list</Link>
              <Link className="btn" href={`/admin/${companyId}/sites/${s.id}`}>Settings</Link>
            </div>
          </li>
        ))}
        {sites.length === 0 && <li className="muted">No sites yet. Add your first site below.</li>}
      </ul>
      <form action={addSite} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Add a site</h2>
        <input name="name" required minLength={2} className="input" placeholder="Site name" aria-label="Site name" />
        <input name="address" className="input" placeholder="Address (optional)" aria-label="Address" />
        <button className="btn btn-primary" type="submit">Add site</button>
      </form>
      <nav className="flex flex-wrap gap-3">
        <Link className="btn" href={`/admin/${companyId}/inductions`}>Inductions</Link>
        <Link className="btn" href={`/admin/${companyId}/reports`}>Reports</Link>
        <Link className="btn" href={`/admin/${companyId}/privacy`}>Privacy</Link>
        <Link className="btn" href={`/admin/${companyId}/billing`}>Billing</Link>
      </nav>
    </main>
  );
}
