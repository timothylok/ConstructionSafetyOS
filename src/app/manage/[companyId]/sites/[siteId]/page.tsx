import Link from "next/link";
import { redirect } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { attendances, companyWorkerLinks, workerProfiles } from "@/db/schema";
import { requireSiteAccess, ForbiddenError } from "@/lib/access";
import { activeEvacuation } from "@/lib/evacuation";
import { headcountByEmployer, managerSignIn, managerSignOut, onSiteList } from "@/lib/attendance";
import { requireUser } from "@/lib/session";
import LiveList from "@/components/LiveList";

export default async function SiteLive({
  params, searchParams,
}: { params: Promise<{ companyId: string; siteId: string }>; searchParams: Promise<{ error?: string; done?: string }> }) {
  const { companyId, siteId } = await params;
  const sp = await searchParams;
  const here = `/manage/${companyId}/sites/${siteId}`;
  const user = await requireUser(here);
  const db = await getDb();
  let site;
  try {
    site = await requireSiteAccess(db, user.id, siteId);
    if (site.companyId !== companyId) throw new ForbiddenError();
  } catch (e) { if (e instanceof ForbiddenError) redirect("/"); throw e; }

  async function signOutAction(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    const attendanceId = z.string().uuid().parse(formData.get("attendanceId"));
    try { await managerSignOut(await getDb(), u.id, attendanceId, String(formData.get("reason") ?? "")); }
    catch (e) { redirect(`${here}?error=${encodeURIComponent(e instanceof Error ? e.message : "Failed")}`); }
    redirect(`${here}?done=out`);
  }

  async function signInAction(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    try { await managerSignIn(await getDb(), u.id, siteId, z.string().uuid().parse(formData.get("workerId")), String(formData.get("reason") ?? "")); }
    catch (e) { redirect(`${here}?error=${encodeURIComponent(e instanceof Error ? e.message : "Failed")}`); }
    redirect(`${here}?done=in`);
  }

  const [rows, evac, linked, openNow] = await Promise.all([
    onSiteList(db, user.id, siteId),
    activeEvacuation(db, siteId),
    db.select({ userId: workerProfiles.userId, name: workerProfiles.name, employer: workerProfiles.defaultEmployer })
      .from(companyWorkerLinks).innerJoin(workerProfiles, eq(workerProfiles.userId, companyWorkerLinks.userId))
      .where(eq(companyWorkerLinks.companyId, companyId)),
    db.select({ userId: attendances.userId }).from(attendances).where(and(eq(attendances.siteId, siteId), isNull(attendances.outAt))),
  ]);
  const onSiteIds = new Set(openNow.map((o) => o.userId));
  const initial = {
    now: new Date().toISOString(),
    people: rows.map((r) => ({
      attendanceId: r.id, userId: r.userId, name: r.nameSnapshot, employer: r.employerSnapshot, trade: r.tradeSnapshot,
      mobile: r.mobileSnapshot, inAt: r.inAt.toISOString(), warnings: r.warnings,
    })),
    byEmployer: headcountByEmployer(rows),
  };

  return (
    <main className="mx-auto w-full max-w-3xl p-6 flex flex-col gap-6">
      <Link href={`/manage/${companyId}`} className="muted">&larr; Sites</Link>
      <h1 className="text-3xl font-extrabold">{site.name}</h1>
      {sp.error && <p role="alert" className="badge-bad">{sp.error}</p>}
      {sp.done && <p role="status" className="badge-ok">{sp.done === "in" ? "Worker signed in." : "Worker signed out."}</p>}
      {evac && <Link href={`${here}/evacuation`} className="btn btn-danger">EVACUATION IN PROGRESS: open roll call</Link>}
      <div className="flex gap-3 flex-wrap">
        <Link className="btn btn-danger" href={`${here}/evacuation`}>Evacuation roll call</Link>
        <Link className="btn" href={`${here}/kiosk`}>Gate kiosk</Link>
        <Link className="btn" href={`${here}/tasks`}>Tasks</Link>
      </div>
      <LiveList siteId={siteId} initial={initial} signOutAction={signOutAction} />
      <form action={signInAction} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Sign someone in manually</h2>
        <select name="workerId" required className="input" aria-label="Worker">
          <option value="">Choose a worker…</option>
          {linked.filter((l) => !onSiteIds.has(l.userId)).map((l) => <option key={l.userId} value={l.userId}>{l.name} ({l.employer})</option>)}
        </select>
        <input name="reason" required placeholder="Reason (e.g. phone flat)" aria-label="Reason" className="input" />
        <button className="btn" type="submit">Sign in</button>
      </form>
    </main>
  );
}
