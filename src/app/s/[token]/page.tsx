import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getDb } from "@/db";
import { openAttendance, resolveSiteByToken, signIn, signOut } from "@/lib/attendance";
import { certWarningsFor } from "@/lib/certs";
import { acceptConsent, currentNotice, hasConsented } from "@/lib/consent";
import { hasValidCompletion, inductionForSite } from "@/lib/inductions";
import { getProfile, isProfileComplete, linkWorkerToCompany } from "@/lib/passport";
import { requireUser } from "@/lib/session";
import { formatDuration, formatNz } from "@/lib/time";
import { eq } from "drizzle-orm";
import { companies } from "@/db/schema";

export default async function SitePage({
  params, searchParams,
}: { params: Promise<{ token: string }>; searchParams: Promise<{ done?: string; mins?: string }> }) {
  const { token } = await params;
  const { done, mins } = await searchParams;
  const here = `/s/${token}`;
  const db = await getDb();
  const site = await resolveSiteByToken(db, token);
  if (!site) notFound();
  const user = await requireUser(here);
  const [company] = await db.select().from(companies).where(eq(companies.id, site.companyId));

  async function accept() {
    "use server";
    const u = await requireUser(here);
    const d = await getDb();
    const s = await resolveSiteByToken(d, token);
    if (!s) notFound();
    await acceptConsent(d, u.id, s.companyId);
    await linkWorkerToCompany(d, s.companyId, u.id);
    redirect(here);
  }

  async function doSignIn() {
    "use server";
    const u = await requireUser(here);
    const d = await getDb();
    const s = await resolveSiteByToken(d, token);
    if (!s) notFound();
    // enforce the induction here too, not just on the page, so a replayed request cannot skip it
    const ind = await inductionForSite(d, s.companyId, s.id);
    if (ind && !(await hasValidCompletion(d, u.id, s.companyId, ind.induction.id))) redirect(`${here}/induction`);
    await signIn(d, { userId: u.id, siteId: s.id, method: "qr" });
    redirect(`${here}?done=in`);
  }

  async function doSignOut() {
    "use server";
    const u = await requireUser(here);
    const result = await signOut(await getDb(), { userId: u.id, method: "qr" });
    redirect(`${here}?done=out&mins=${Math.round((result?.durationMs ?? 0) / 60000)}`);
  }

  if (done === "in") {
    return (
      <Done tone="in" title="You are signed in" site={site.name}>
        <p>{formatNz(new Date())}</p>
        <p className="muted">Scan again when you leave to sign out. In an emergency go to: {site.assemblyPoint ?? "the assembly point"}.</p>
      </Done>
    );
  }
  if (done === "out") {
    return (
      <Done tone="out" title="You are signed out" site={site.name}>
        <p>Time on site: {formatDuration(Number(mins ?? 0) * 60000)}</p>
      </Done>
    );
  }

  // 1. privacy notice (per company), which also creates the company link
  if (!(await hasConsented(db, user.id, site.companyId))) {
    const notice = await currentNotice(db, site.companyId);
    return (
      <main className="mx-auto w-full max-w-md p-6 flex flex-col gap-5">
        <h1 className="text-2xl font-extrabold">{company.name}: how we use your information</h1>
        <div className="card whitespace-pre-line">{notice.body}</div>
        <form action={accept}><button className="btn btn-primary w-full" type="submit">I understand, continue</button></form>
      </main>
    );
  }

  // 2. passport
  const profile = await getProfile(db, user.id);
  if (!isProfileComplete(profile)) redirect(`/passport?next=${encodeURIComponent(here)}`);

  // 3. induction
  const induction = await inductionForSite(db, site.companyId, site.id);
  if (induction && !(await hasValidCompletion(db, user.id, site.companyId, induction.induction.id))) {
    redirect(`${here}/induction`);
  }

  // 4. sign in / out
  const open = await openAttendance(db, user.id);
  const atThisSite = open?.siteId === site.id;
  const warnings = await certWarningsFor(db, user.id, site.id);

  return (
    <main className="mx-auto w-full max-w-md p-6 flex flex-col gap-5">
      <div>
        <p className="muted">{company.name}</p>
        <h1 className="text-3xl font-extrabold">{site.name}</h1>
        <p className="muted">Hi {profile?.name}</p>
      </div>
      {warnings.length > 0 && (
        <div className="card" role="status">
          <p className="font-bold">Certificates to sort out</p>
          <ul className="list-disc pl-6">
            {warnings.map((w) => <li key={w.certTypeId}>{w.name}: {w.problem}</li>)}
          </ul>
          <p className="muted">You can still sign in. Your site manager will see this.</p>
          <Link className="underline" href={`/passport?next=${encodeURIComponent(here)}`}>Add certificates</Link>
        </div>
      )}
      {open && !atThisSite && (
        <p className="badge-warn">You are signed in at another site. Signing in here will sign you out there.</p>
      )}
      {atThisSite ? (
        <form action={doSignOut}>
          <p className="mb-3">Signed in since {formatNz(open!.inAt)}.</p>
          <button className="btn btn-danger w-full" style={{ minHeight: 80, fontSize: 24 }} type="submit">Sign out</button>
        </form>
      ) : (
        <form action={doSignIn}>
          <button className="btn btn-ok w-full" style={{ minHeight: 80, fontSize: 24 }} type="submit">Sign in</button>
        </form>
      )}
      <Link className="muted underline" href={`/passport?next=${encodeURIComponent(here)}`}>My passport</Link>
    </main>
  );
}

function Done({ tone, title, site, children }: { tone: "in" | "out"; title: string; site: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-md p-6 flex flex-col items-center gap-4 text-center">
      <div aria-hidden className={`flex h-32 w-32 items-center justify-center rounded-full text-7xl text-white ${tone === "in" ? "bg-green-700" : "bg-gray-700"}`}>
        {tone === "in" ? "✓" : "→"}
      </div>
      <h1 className="text-3xl font-extrabold">{title}</h1>
      <p className="text-xl font-bold">{site}</p>
      {children}
    </main>
  );
}
