import Link from "next/link";
import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { inductions, inductionVersions } from "@/db/schema";
import { requireCompanyAdmin, ForbiddenError } from "@/lib/access";
import { createInduction } from "@/lib/inductions";
import { requireUser } from "@/lib/session";

export default async function Inductions({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const user = await requireUser(`/admin/${companyId}/inductions`);
  const db = await getDb();
  try { await requireCompanyAdmin(db, user.id, companyId); } catch (e) { if (e instanceof ForbiddenError) redirect("/"); throw e; }

  async function create(formData: FormData) {
    "use server";
    const u = await requireUser(`/admin/${companyId}/inductions`);
    const title = z.string().trim().min(2).max(120).parse(formData.get("title"));
    const { induction } = await createInduction(await getDb(), u.id, companyId, { title });
    redirect(`/admin/${companyId}/inductions/${induction.id}`);
  }

  const list = await db.select().from(inductions).where(eq(inductions.companyId, companyId)).orderBy(desc(inductions.createdAt));
  const versions = await db.select().from(inductionVersions);
  return (
    <main className="mx-auto w-full max-w-3xl p-6 flex flex-col gap-6">
      <Link href={`/admin/${companyId}`} className="muted">&larr; Sites</Link>
      <h1 className="text-3xl font-extrabold">Site inductions</h1>
      <ul className="flex flex-col gap-3">
        {list.map((i) => {
          const vs = versions.filter((v) => v.inductionId === i.id);
          const latest = vs.sort((a, b) => b.version - a.version)[0];
          return (
            <li key={i.id} className="card flex items-center justify-between">
              <div>
                <div className="font-bold">{i.title}</div>
                <div className="muted">Version {latest?.version} · {latest?.publishedAt ? "published" : "draft"}</div>
              </div>
              <Link className="btn" href={`/admin/${companyId}/inductions/${i.id}`}>Open</Link>
            </li>
          );
        })}
        {list.length === 0 && <li className="muted">No inductions yet. Workers can sign in without one until you publish.</li>}
      </ul>
      <form action={create} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">New induction</h2>
        <input name="title" required minLength={2} className="input" placeholder="e.g. General site induction" aria-label="Induction title" />
        <button className="btn btn-primary" type="submit">Create</button>
      </form>
      <Link className="btn w-fit" href={`/admin/${companyId}/inductions/register`}>Completion register</Link>
    </main>
  );
}
