import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { inductions, inductionVersions } from "@/db/schema";
import { requireCompanyAdmin, ForbiddenError } from "@/lib/access";
import { contentSchema, getVersionContent, newDraftFromLatest, publishVersion, saveDraftContent } from "@/lib/inductions";
import { requireUser } from "@/lib/session";
import InductionEditor from "@/components/InductionEditor";

export default async function InductionEditorPage({
  params, searchParams,
}: { params: Promise<{ companyId: string; inductionId: string }>; searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { companyId, inductionId } = await params;
  const sp = await searchParams;
  const here = `/admin/${companyId}/inductions/${inductionId}`;
  const user = await requireUser(here);
  const db = await getDb();
  try { await requireCompanyAdmin(db, user.id, companyId); } catch (e) { if (e instanceof ForbiddenError) redirect("/"); throw e; }
  const [ind] = await db.select().from(inductions).where(eq(inductions.id, inductionId));
  if (!ind || ind.companyId !== companyId) notFound();
  const [latest] = await db.select().from(inductionVersions).where(eq(inductionVersions.inductionId, inductionId)).orderBy(desc(inductionVersions.version)).limit(1);
  const content = await getVersionContent(db, latest.id);
  const versionId = latest.id;

  async function save(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    let parsed;
    try { parsed = contentSchema.parse(JSON.parse(String(formData.get("payload")))); }
    catch { redirect(`${here}?error=${encodeURIComponent("Check every section, question and option is filled in")}`); }
    await saveDraftContent(await getDb(), u.id, versionId, parsed);
    redirect(`${here}?saved=1`);
  }

  async function publish(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    try {
      await publishVersion(await getDb(), u.id, versionId, { requiresReinduction: formData.get("reinduct") === "on" });
    } catch (e) {
      redirect(`${here}?error=${encodeURIComponent(e instanceof Error ? e.message : "Could not publish")}`);
    }
    redirect(`${here}?saved=1`);
  }

  async function draftNext() {
    "use server";
    const u = await requireUser(here);
    await newDraftFromLatest(await getDb(), u.id, inductionId);
    redirect(`${here}?saved=draft`);
  }

  return (
    <main className="mx-auto w-full max-w-3xl p-6 flex flex-col gap-6">
      <Link href={`/admin/${companyId}/inductions`} className="muted">&larr; Inductions</Link>
      <h1 className="text-3xl font-extrabold">{ind.title}</h1>
      <p className="muted">Version {latest.version} · {latest.publishedAt ? "published (read only)" : "draft"}</p>
      {sp.error && <p role="alert" className="badge-bad">{sp.error}</p>}
      {sp.saved && <p role="status" className="badge-ok">{sp.saved === "draft" ? "New draft created." : "Saved."}</p>}

      {latest.publishedAt ? (
        <>
          <section className="card flex flex-col gap-3">
            {content.sections.map((s) => <div key={s.id}><h3 className="font-bold">{s.title}</h3><p className="whitespace-pre-line">{s.body}</p></div>)}
            <p className="muted">{content.questions.length} quiz questions · pass mark {latest.passMark}%</p>
          </section>
          <form action={draftNext}>
            <button className="btn btn-primary" type="submit">Edit as new version {latest.version + 1}</button>
          </form>
        </>
      ) : (
        <>
          <InductionEditor
            action={save}
            initial={{
              passMark: latest.passMark, expiryMonths: latest.expiryMonths, declaration: latest.declaration,
              sections: content.sections.map((s) => ({ title: s.title, body: s.body, mediaUrl: s.mediaUrl ?? undefined })),
              questions: content.questions.map((q) => ({ prompt: q.prompt, options: q.options, correctIndex: q.correctIndex })),
            }}
          />
          <form action={publish} className="card flex flex-col gap-3">
            <h2 className="text-xl font-bold">Publish version {latest.version}</h2>
            <p className="muted">Save the draft first. Publishing locks this version.</p>
            {latest.version > 1 && (
              <label className="flex items-center gap-3">
                <input type="checkbox" name="reinduct" defaultChecked className="h-6 w-6" />
                Require everyone to re-do the induction (untick for a minor edit)
              </label>
            )}
            {latest.version === 1 && <input type="hidden" name="reinduct" value="on" />}
            <button className="btn btn-ok" type="submit">Publish</button>
          </form>
        </>
      )}
    </main>
  );
}
