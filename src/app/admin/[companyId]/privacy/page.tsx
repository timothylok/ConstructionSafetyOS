import Link from "next/link";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { companies } from "@/db/schema";
import { requireCompanyAdmin, ForbiddenError } from "@/lib/access";
import { currentNotice, publishCompanyNotice } from "@/lib/consent";
import { auditLog } from "@/lib/reports";
import { setRetentionYears } from "@/lib/privacy";
import { requireUser } from "@/lib/session";
import { formatNz } from "@/lib/time";

export default async function PrivacyAdmin({ params, searchParams }: { params: Promise<{ companyId: string }>; searchParams: Promise<{ error?: string; saved?: string }> }) {
  const { companyId } = await params;
  const sp = await searchParams;
  const here = `/admin/${companyId}/privacy`;
  const user = await requireUser(here);
  const db = await getDb();
  try { await requireCompanyAdmin(db, user.id, companyId); } catch (e) { if (e instanceof ForbiddenError) redirect("/"); throw e; }

  async function saveRetention(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    try { await setRetentionYears(await getDb(), u.id, companyId, Number(formData.get("years"))); }
    catch (e) { redirect(`${here}?error=${encodeURIComponent(e instanceof Error ? e.message : "Failed")}`); }
    redirect(`${here}?saved=1`);
  }
  async function saveNotice(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    const body = String(formData.get("body") ?? "").trim();
    if (body.length < 20) redirect(`${here}?error=${encodeURIComponent("Notice is too short")}`);
    await publishCompanyNotice(await getDb(), u.id, companyId, body);
    redirect(`${here}?saved=1`);
  }

  const [[company], notice, log] = await Promise.all([
    db.select().from(companies).where(eq(companies.id, companyId)), currentNotice(db, companyId), auditLog(db, user.id, companyId, 50),
  ]);
  return (
    <main className="mx-auto w-full max-w-3xl p-6 flex flex-col gap-6">
      <Link href={`/admin/${companyId}`} className="muted">&larr; Sites</Link>
      <h1 className="text-3xl font-extrabold">Privacy and records</h1>
      {sp.error && <p role="alert" className="badge-bad">{sp.error}</p>}
      {sp.saved && <p role="status" className="badge-warn">Saved.</p>}
      <form action={saveRetention} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Record retention</h2>
        <p className="muted">Attendance and evacuation records older than this are deleted automatically each night.</p>
        <label className="label" htmlFor="years">Keep records for (years)</label>
        <input id="years" name="years" type="number" min={1} max={20} defaultValue={company.retentionYears} className="input" />
        <button className="btn" type="submit">Save</button>
      </form>
      <form action={saveNotice} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Worker privacy notice (version {notice.version})</h2>
        <p className="muted">Shown to workers on their first visit. Publishing a change asks everyone to accept it again.</p>
        <textarea name="body" rows={10} defaultValue={notice.body} className="input py-3" aria-label="Privacy notice" />
        <button className="btn" type="submit">Publish new version</button>
      </form>
      <section className="card flex flex-col gap-2">
        <h2 className="text-xl font-bold">Audit log (latest 50)</h2>
        <ul className="flex flex-col gap-1">
          {log.map((l) => <li key={l.id} className="muted">{formatNz(l.createdAt)} · {l.actor ?? "system"} · <strong>{l.action}</strong></li>)}
          {log.length === 0 && <li className="muted">Nothing recorded yet.</li>}
        </ul>
      </section>
    </main>
  );
}
