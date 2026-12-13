import Link from "next/link";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { ensureSystemCertTypes } from "@/lib/certs";
import { addCert, certSchema, certTypesForWorker, deleteCert, getProfile, listCerts, profileSchema, setKioskPin, upsertProfile } from "@/lib/passport";
import { safeRedirect } from "@/lib/auth";
import { requireUser } from "@/lib/session";
import { saveUpload, validateUpload } from "@/lib/storage";
import { listMyCompanies } from "@/lib/access";

export default async function PassportPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string; saved?: string }> }) {
  const sp = await searchParams;
  const next = safeRedirect(sp.next);
  const here = `/passport?next=${encodeURIComponent(next)}`;
  const user = await requireUser(here);
  const db = await getDb();
  await ensureSystemCertTypes(db);

  async function saveProfile(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    const parsed = profileSchema.safeParse({
      name: formData.get("name"), mobile: formData.get("mobile"),
      trade: formData.get("trade") || undefined, defaultEmployer: formData.get("defaultEmployer") || undefined,
      emergencyName: formData.get("emergencyName") || undefined, emergencyPhone: formData.get("emergencyPhone") || undefined,
    });
    if (!parsed.success) redirect(`${here}&error=${encodeURIComponent(parsed.error.issues[0].message)}`);
    await upsertProfile(await getDb(), u.id, parsed.data);
    redirect(`${here}&saved=profile`);
  }

  async function uploadCert(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    const parsed = certSchema.omit({ blobKey: true }).safeParse({
      certTypeId: formData.get("certTypeId"), number: formData.get("number") || undefined, expiresOn: formData.get("expiresOn"),
    });
    if (!parsed.success) redirect(`${here}&error=${encodeURIComponent("Choose a certificate and an expiry date")}`);
    let blobKey: string | undefined;
    const file = formData.get("file");
    if (file instanceof File && file.size > 0) {
      const problem = validateUpload(file);
      if (problem) redirect(`${here}&error=${encodeURIComponent(problem)}`);
      blobKey = await saveUpload(Buffer.from(await file.arrayBuffer()), file.type);
    }
    await addCert(await getDb(), u.id, { ...parsed.data!, blobKey });
    redirect(`${here}&saved=cert`);
  }

  async function removeCert(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    await deleteCert(await getDb(), u.id, String(formData.get("id")));
    redirect(`${here}&saved=removed`);
  }

  async function savePin(formData: FormData) {
    "use server";
    const u = await requireUser(here);
    const pin = String(formData.get("pin") ?? "");
    if (!(await getProfile(await getDb(), u.id))) redirect(`${here}&error=${encodeURIComponent("Save your details first")}`);
    if (!/^\d{4}$/.test(pin)) redirect(`${here}&error=${encodeURIComponent("PIN must be 4 digits")}`);
    await setKioskPin(await getDb(), u.id, pin);
    redirect(`${here}&saved=pin`);
  }

  const [profile, certs, certTypes, companies] = await Promise.all([
    getProfile(db, user.id), listCerts(db, user.id), certTypesForWorker(db, user.id), listMyCompanies(db, user.id),
  ]);
  const today = new Date().toISOString().slice(0, 10);

  return (
    <main className="mx-auto w-full max-w-2xl p-6 flex flex-col gap-6">
      <h1 className="text-3xl font-extrabold">Your worker passport</h1>
      <p className="muted">One profile for every site you work on. {user.email}</p>
      {sp.error && <p role="alert" className="badge-bad">{sp.error}</p>}
      {sp.saved && <p role="status" className="badge-ok">{sp.saved === "removed" ? "Certificate removed." : "Saved."}</p>}

      <form action={saveProfile} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Your details</h2>
        <label className="label" htmlFor="name">Full name</label>
        <input id="name" name="name" required defaultValue={profile?.name ?? ""} autoComplete="name" className="input" />
        <label className="label" htmlFor="mobile">Mobile (used to text you in an emergency)</label>
        <input id="mobile" name="mobile" required defaultValue={profile?.mobile ?? ""} inputMode="tel" autoComplete="tel" placeholder="021 123 4567" className="input" />
        <label className="label" htmlFor="defaultEmployer">Employer / subcontractor company</label>
        <input id="defaultEmployer" name="defaultEmployer" required defaultValue={profile?.defaultEmployer ?? ""} autoComplete="organization" className="input" />
        <label className="label" htmlFor="trade">Trade</label>
        <input id="trade" name="trade" defaultValue={profile?.trade ?? ""} placeholder="Electrician, carpenter…" className="input" />
        <label className="label" htmlFor="emergencyName">Emergency contact name</label>
        <input id="emergencyName" name="emergencyName" required defaultValue={profile?.emergencyName ?? ""} className="input" />
        <label className="label" htmlFor="emergencyPhone">Emergency contact phone</label>
        <input id="emergencyPhone" name="emergencyPhone" required defaultValue={profile?.emergencyPhone ?? ""} inputMode="tel" className="input" />
        <button className="btn btn-primary" type="submit">Save details</button>
      </form>

      <section className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Certificates</h2>
        <ul className="flex flex-col gap-2">
          {certs.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3">
              <span>
                <strong>{c.name}</strong> {c.number && <span className="muted">#{c.number}</span>}{" "}
                {c.expiresOn && c.expiresOn < today ? <span className="badge-bad">Expired {c.expiresOn}</span> : <span className="muted">expires {c.expiresOn}</span>}{" "}
                {c.blobKey && <a className="underline" href={`/api/files/${c.blobKey}`} target="_blank">photo</a>}
              </span>
              <form action={removeCert}><input type="hidden" name="id" value={c.id} /><button className="btn" type="submit">Remove</button></form>
            </li>
          ))}
          {certs.length === 0 && <li className="muted">No certificates yet.</li>}
        </ul>
        <form action={uploadCert} className="flex flex-col gap-3 border-t-2 pt-4" style={{ borderColor: "var(--line)" }}>
          <label className="label" htmlFor="certTypeId">Add a certificate</label>
          <select id="certTypeId" name="certTypeId" required className="input">
            <option value="">Choose…</option>
            {certTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <input name="number" placeholder="Certificate number (optional)" aria-label="Certificate number" className="input" />
          <label className="label" htmlFor="expiresOn">Expiry date</label>
          <input id="expiresOn" name="expiresOn" type="date" required className="input" />
          <label className="label" htmlFor="file">Photo or PDF of the certificate</label>
          <input id="file" name="file" type="file" accept="image/*,application/pdf" capture="environment" className="input" />
          <button className="btn" type="submit">Add certificate</button>
        </form>
      </section>

      <form action={savePin} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Gate tablet PIN</h2>
        <p className="muted">Used if you sign in on the tablet at the gate. {profile?.kioskPinHash ? "You have a PIN set." : "No PIN set yet."}</p>
        <input name="pin" inputMode="numeric" pattern="\d{4}" maxLength={4} placeholder="4 digits" aria-label="PIN" className="input" />
        <button className="btn" type="submit">Save PIN</button>
      </form>

      {companies.length > 0 && <p className="muted">Companies you manage: {companies.map((c) => c.name).join(", ")}</p>}
      <div className="flex gap-3 flex-wrap">
        <Link className="btn btn-primary" href={next}>Continue</Link>
        <Link className="btn" href="/passport/privacy">My data &amp; privacy</Link>
      </div>
    </main>
  );
}
