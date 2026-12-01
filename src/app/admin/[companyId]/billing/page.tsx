import Link from "next/link";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireCompanyAdmin, ForbiddenError } from "@/lib/access";
import { billingState, createCheckoutUrl, createPortalUrl, PLAN_LIMITS, type Plan } from "@/lib/billing";
import { appBaseUrl } from "@/lib/qr";
import { requireUser } from "@/lib/session";
import { formatNz } from "@/lib/time";

export default async function Billing({ params, searchParams }: { params: Promise<{ companyId: string }>; searchParams: Promise<{ error?: string; ok?: string }> }) {
  const { companyId } = await params;
  const sp = await searchParams;
  const here = `/admin/${companyId}/billing`;
  const user = await requireUser(here);
  const db = await getDb();
  try { await requireCompanyAdmin(db, user.id, companyId); } catch (e) { if (e instanceof ForbiddenError) redirect("/"); throw e; }

  async function subscribe(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    await requireCompanyAdmin(await getDb(), u.id, companyId);
    const plan = String(formData.get("plan")) as Plan;
    let url: string;
    try { url = await createCheckoutUrl(await getDb(), companyId, plan in PLAN_LIMITS ? plan : "starter", await appBaseUrl()); }
    catch (e) { redirect(`${here}?error=${encodeURIComponent(e instanceof Error ? e.message : "Failed")}`); }
    redirect(url);
  }
  async function portal() {
    "use server";
    const u = await requireUser(here);
    await requireCompanyAdmin(await getDb(), u.id, companyId);
    let url: string;
    try { url = await createPortalUrl(await getDb(), companyId, await appBaseUrl()); }
    catch (e) { redirect(`${here}?error=${encodeURIComponent(e instanceof Error ? e.message : "Failed")}`); }
    redirect(url);
  }

  const s = await billingState(db, companyId);
  const lim = (n: number) => (Number.isFinite(n) ? n : "unlimited");
  return (
    <main className="mx-auto w-full max-w-3xl p-6 flex flex-col gap-6">
      <Link href={`/admin/${companyId}`} className="muted">&larr; Sites</Link>
      <h1 className="text-3xl font-extrabold">Plan and billing</h1>
      {sp.error && <p role="alert" className="badge-bad">{sp.error}</p>}
      {s.lapsed && <p role="alert" className="badge-bad">Your trial or subscription has ended. You cannot add sites, but sign-in, sign-out and evacuation keep working.</p>}
      {s.overLimit && !s.lapsed && <p role="status" className="badge-warn">You are over your plan limits. Nothing is blocked, but please upgrade.</p>}
      <section className="card">
        <p><strong>{s.plan}</strong> plan · {s.status}{s.status === "trialing" && s.trialEndsAt ? ` until ${formatNz(s.trialEndsAt)}` : ""}</p>
        <p className="muted">Sites {s.usage.sites} / {lim(s.limits.sites)} · Active workers (30 days) {s.usage.activeWorkers} / {lim(s.limits.activeWorkers)}</p>
      </section>
      <form action={subscribe} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Subscribe or change plan</h2>
        {(Object.keys(PLAN_LIMITS) as Plan[]).map((p) => (
          <label key={p} className="flex items-center gap-3">
            <input type="radio" name="plan" value={p} defaultChecked={p === "starter"} className="h-6 w-6" />
            <span><strong>{p}</strong>: {lim(PLAN_LIMITS[p].sites)} site(s), {lim(PLAN_LIMITS[p].activeWorkers)} active workers</span>
          </label>
        ))}
        <button className="btn btn-primary" type="submit">Continue to checkout</button>
      </form>
      <form action={portal}><button className="btn" type="submit">Manage subscription</button></form>
    </main>
  );
}
