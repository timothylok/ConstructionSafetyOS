import Link from "next/link";
import { redirect } from "next/navigation";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { getDb } from "@/db";
import { deleteWorkerAccount } from "@/lib/privacy";
import { endSession, requireUser } from "@/lib/session";

export default async function MyPrivacy({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const sp = await searchParams;
  await requireUser("/passport/privacy");

  async function remove(formData: FormData) {
    "use server";
    const u = await requireUser("/passport/privacy");
    if (formData.get("confirm") !== "DELETE") redirect(`/passport/privacy?error=${encodeURIComponent("Type DELETE to confirm")}`);
    let keys: string[];
    try { keys = await deleteWorkerAccount(await getDb(), u.id); }
    catch (e) { redirect(`/passport/privacy?error=${encodeURIComponent(e instanceof Error ? e.message : "Failed")}`); }
    for (const k of keys) await unlink(path.join(process.cwd(), ".data", "uploads", k)).catch(() => {});
    await endSession();
    redirect("/");
  }

  return (
    <main className="mx-auto w-full max-w-2xl p-6 flex flex-col gap-6">
      <Link href="/passport" className="muted">&larr; Passport</Link>
      <h1 className="text-3xl font-extrabold">My data and privacy</h1>
      {sp.error && <p role="alert" className="badge-bad">{sp.error}</p>}
      <section className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Download my data</h2>
        <p className="muted">Your profile, certificates, attendance, inductions and consents as a JSON file.</p>
        <a className="btn w-fit" href="/api/me/export">Download</a>
      </section>
      <form action={remove} className="card flex flex-col gap-3">
        <h2 className="text-xl font-bold">Delete my account</h2>
        <p className="muted">Removes your passport, certificates and login. Site operators must keep attendance records for the legal retention period, so your name stays on those records only.</p>
        <label className="label" htmlFor="confirm">Type DELETE to confirm</label>
        <input id="confirm" name="confirm" className="input" autoComplete="off" />
        <button className="btn btn-danger" type="submit">Delete my account</button>
      </form>
    </main>
  );
}
