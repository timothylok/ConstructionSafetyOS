import Link from "next/link";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import {
  assignSiteManager, requireCompanyAdmin, requireSiteAccess, rotateQrToken, updateSite, ForbiddenError,
} from "@/lib/access";
import { ensureSystemCertTypes, getRequiredCerts, listCertTypes, setSiteRequiredCerts } from "@/lib/certs";
import { requireUser } from "@/lib/session";
import { appBaseUrl } from "@/lib/qr";

const SAVED_MESSAGES: Record<string, string> = {
  details: "Site details saved.",
  qr: "QR code rotated. Reprint the poster.",
  manager: "Site manager added.",
  certs: "Required certificates saved.",
};

export default async function SiteSettings({
  params,
  searchParams,
}: {
  params: Promise<{ companyId: string; siteId: string }>;
  searchParams: Promise<{ saved?: string }>;
}) {
  const { companyId, siteId } = await params;
  const { saved } = await searchParams;
  const here = `/admin/${companyId}/sites/${siteId}`;
  const user = await requireUser(here);
  const db = await getDb();
  let site;
  try {
    site = await requireSiteAccess(db, user.id, siteId);
    await requireCompanyAdmin(db, user.id, site.companyId);
    if (site.companyId !== companyId) throw new ForbiddenError();
  } catch (e) {
    if (e instanceof ForbiddenError) redirect("/");
    throw e;
  }
  await ensureSystemCertTypes(db);

  async function save(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    const input = z
      .object({
        name: z.string().trim().min(2).max(120),
        address: z.string().trim().max(240),
        cutoffTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
        assemblyPoint: z.string().trim().max(240),
      })
      .parse(Object.fromEntries(formData));
    await updateSite(await getDb(), u.id, siteId, input);
    redirect(`${here}?saved=details`);
  }

  async function rotate() {
    "use server";
    const u = await requireUser(here);
    await rotateQrToken(await getDb(), u.id, siteId);
    redirect(`${here}?saved=qr`);
  }

  async function addManager(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    const email = z.string().email().parse(formData.get("email")).trim().toLowerCase();
    const d = await getDb();
    await d.insert(users).values({ email }).onConflictDoNothing();
    const [m] = await d.select().from(users).where(eq(users.email, email));
    await assignSiteManager(d, u.id, siteId, m.id);
    redirect(`${here}?saved=manager`);
  }

  async function saveCerts(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    await setSiteRequiredCerts(await getDb(), u.id, siteId, formData.getAll("cert").map(String));
    redirect(`${here}?saved=certs`);
  }

  const [allCerts, required] = await Promise.all([listCertTypes(db, companyId), getRequiredCerts(db, siteId)]);
  const requiredIds = new Set(required.map((r) => r.id));

  const scanUrl = `${await appBaseUrl()}/s/${site.qrToken}`;
  return (
    <main className="mx-auto w-full max-w-3xl p-6 flex flex-col gap-6">
      <Link href={`/admin/${companyId}`} className="muted">&larr; Sites</Link>
      <h1 className="text-3xl font-extrabold">{site.name}</h1>
      {saved && SAVED_MESSAGES[saved] && <p role="status" className="badge-ok">{SAVED_MESSAGES[saved]}</p>}

      <form action={save} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Details</h2>
        <label className="label" htmlFor="name">Name</label>
        <input id="name" name="name" defaultValue={site.name} required className="input" />
        <label className="label" htmlFor="address">Address</label>
        <input id="address" name="address" defaultValue={site.address ?? ""} className="input" />
        <label className="label" htmlFor="assemblyPoint">Evacuation assembly point</label>
        <input id="assemblyPoint" name="assemblyPoint" defaultValue={site.assemblyPoint ?? ""} className="input" />
        <label className="label" htmlFor="cutoffTime">Daily auto sign-out time (NZ time)</label>
        <input id="cutoffTime" name="cutoffTime" defaultValue={site.cutoffTime} pattern="([01]\d|2[0-3]):[0-5]\d" className="input" />
        <button className="btn btn-primary" type="submit">Save</button>
      </form>

      <section className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">QR code</h2>
        <p className="muted">Workers scan this at the gate. Rotating the code makes every printed poster stop working.</p>
        <p>Scan link: <code data-testid="scan-url">{scanUrl}</code></p>
        <div className="flex gap-3 flex-wrap">
          <Link className="btn btn-primary" href={`${here}/poster`} target="_blank">Open printable poster</Link>
          <form action={rotate}><button className="btn btn-danger" type="submit">Rotate QR code</button></form>
        </div>
      </section>

      <form action={saveCerts} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Required certificates</h2>
        <p className="muted">Missing or expired certificates warn the site manager. They never block entry.</p>
        {allCerts.map((c) => (
          <label key={c.id} className="flex items-center gap-3">
            <input type="checkbox" name="cert" value={c.id} defaultChecked={requiredIds.has(c.id)} className="h-6 w-6" />
            {c.name}
          </label>
        ))}
        <button className="btn" type="submit">Save required certificates</button>
      </form>

      <form action={addManager} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Site managers</h2>
        <p className="muted">Enter their email. They sign in with a magic link.</p>
        <input name="email" type="email" required className="input" placeholder="manager@example.com" aria-label="Manager email" />
        <button className="btn" type="submit">Add site manager</button>
      </form>
    </main>
  );
}
