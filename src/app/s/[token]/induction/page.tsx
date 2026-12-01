import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { getDb } from "@/db";
import { resolveSiteByToken } from "@/lib/attendance";
import { getVersionContent, inductionForSite, startInduction, submitInduction } from "@/lib/inductions";
import { requireUser } from "@/lib/session";
import SignaturePad from "@/components/SignaturePad";

export default async function InductionPage({
  params, searchParams,
}: { params: Promise<{ token: string }>; searchParams: Promise<{ failed?: string }> }) {
  const { token } = await params;
  const { failed } = await searchParams;
  const here = `/s/${token}/induction`;
  const user = await requireUser(here);
  const db = await getDb();
  const site = await resolveSiteByToken(db, token);
  if (!site) notFound();
  const found = await inductionForSite(db, site.companyId, site.id);
  if (!found) redirect(`/s/${token}`);
  await startInduction(db, user.id, site.companyId);
  const { sections, questions } = await getVersionContent(db, found.version.id);
  const versionId = found.version.id;

  async function submit(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    const d = await getDb();
    const qs = (await getVersionContent(d, versionId)).questions;
    const answers = qs.map((_, i) => Number(formData.get(`q${i}`) ?? -1));
    const h = await headers();
    const signedName = String(formData.get("signedName") ?? "").trim();
    const signatureData = String(formData.get("signature") ?? "");
    if (!signedName) redirect(`${here}?failed=name`);
    if (signatureData && !/^data:image\/png;base64,[A-Za-z0-9+/=]{1,200000}$/.test(signatureData)) redirect(`${here}?failed=name`);
    const result = await submitInduction(d, u.id, versionId, {
      answers, signedName, signatureData: signatureData || undefined,
      ip: h.get("x-forwarded-for")?.split(",")[0]?.trim(), userAgent: h.get("user-agent") ?? undefined,
    });
    if (!result.passed) redirect(`${here}?failed=score`);
    redirect(`/s/${token}`);
  }

  return (
    <main className="mx-auto w-full max-w-2xl p-6 flex flex-col gap-6">
      <h1 className="text-3xl font-extrabold">{found.induction.title}</h1>
      <p className="muted">{site.name}. Read each section, answer the questions, then sign.</p>
      {failed === "score" && <p role="alert" className="badge-bad">You did not reach the pass mark ({found.version.passMark}%). Read the sections again and retry.</p>}
      {failed === "name" && <p role="alert" className="badge-bad">Type your full name to sign.</p>}
      <form action={submit} className="flex flex-col gap-6">
        {sections.map((s, i) => (
          <section key={s.id} className="card flex flex-col gap-2">
            <h2 className="text-xl font-bold">{i + 1}. {s.title}</h2>
            <div className="whitespace-pre-line">{s.body}</div>
            {s.mediaUrl && <a className="underline" href={s.mediaUrl} target="_blank" rel="noopener noreferrer">Watch / open: {s.mediaUrl}</a>}
          </section>
        ))}
        {questions.length > 0 && (
          <section className="card flex flex-col gap-5">
            <h2 className="text-xl font-bold">Quick quiz (pass mark {found.version.passMark}%)</h2>
            {questions.map((q, i) => (
              <fieldset key={q.id} className="flex flex-col gap-2">
                <legend className="font-bold mb-1">{i + 1}. {q.prompt}</legend>
                {q.options.map((o, j) => (
                  <label key={j} className="flex items-center gap-3 min-h-12">
                    <input type="radio" name={`q${i}`} value={j} required className="h-6 w-6" />
                    {o}
                  </label>
                ))}
              </fieldset>
            ))}
          </section>
        )}
        <section className="card flex flex-col gap-3">
          <h2 className="text-xl font-bold">Declaration</h2>
          <p>{found.version.declaration}</p>
          <label className="label" htmlFor="signedName">Type your full name</label>
          <input id="signedName" name="signedName" required className="input" autoComplete="name" />
          <p className="label">Signature</p>
          <SignaturePad name="signature" />
        </section>
        <button className="btn btn-primary" type="submit">Sign and finish induction</button>
      </form>
    </main>
  );
}
