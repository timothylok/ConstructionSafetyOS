import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { MIN_PASSWORD_LENGTH, authMode, changePassword } from "@/lib/auth";
import { rateLimit } from "@/lib/ratelimit";
import { requireUser } from "@/lib/session";

async function change(formData: FormData) {
  "use server";
  const user = await requireUser("/account");
  const fail = (message: string) => redirect(`/account?error=${encodeURIComponent(message)}`);
  if (!rateLimit(`password:${user.id}`, 10, 10 * 60 * 1000)) fail("Too many attempts. Wait a few minutes.");
  const input = z.object({ current: z.string().min(1), next: z.string().min(1) }).safeParse({
    current: formData.get("current"), next: formData.get("next"),
  });
  if (!input.success) fail("Fill in both passwords");
  try { await changePassword(await getDb(), user.id, input.data!.current, input.data!.next); }
  catch (e) { fail(e instanceof Error ? e.message : "Failed"); }
  redirect("/account?saved=1");
}

export default async function Account({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const sp = await searchParams;
  const user = await requireUser("/account");
  return (
    <main className="mx-auto w-full max-w-md p-6 flex flex-col gap-6">
      <Link href="/" className="muted">&larr; Home</Link>
      <h1 className="text-3xl font-extrabold">Account</h1>
      <p className="muted">{user.email}</p>
      {sp.error && <p role="alert" className="badge-bad">{sp.error}</p>}
      {sp.saved && <p role="status" className="badge-ok">Password changed.</p>}
      {authMode() === "password" ? (
        <form action={change} className="card flex flex-col gap-3">
          <h2 className="text-xl font-bold">Change password</h2>
          <label className="label" htmlFor="current">Current password</label>
          <input id="current" name="current" type="password" autoComplete="current-password" required className="input" />
          <label className="label" htmlFor="next">New password (min {MIN_PASSWORD_LENGTH} characters)</label>
          <input id="next" name="next" type="password" autoComplete="new-password" required minLength={MIN_PASSWORD_LENGTH} className="input" />
          <button className="btn btn-primary" type="submit">Change password</button>
        </form>
      ) : (
        <p className="muted">This app signs you in with an emailed link, so there is no password to change.</p>
      )}
    </main>
  );
}
