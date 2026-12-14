import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db";
import { createCompany, listMyCompanies } from "@/lib/access";
import { endSession, getCurrentUser, requireUser } from "@/lib/session";

async function createCompanyAction(formData: FormData) {
  "use server";
  const user = await requireUser("/");
  const name = z.string().trim().min(2).max(120).parse(formData.get("name"));
  const company = await createCompany(await getDb(), user.id, name);
  redirect(`/admin/${company.id}`);
}

async function logout() {
  "use server";
  await endSession();
  redirect("/");
}

export default async function Home() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <main className="mx-auto w-full max-w-2xl p-6 flex flex-col gap-6">
        <h1 className="text-4xl font-extrabold">SiteOS</h1>
        <p className="text-xl">
          Replace paper sign-in sheets. QR sign-in, digital inductions and a roll call that works when the signal drops.
        </p>
        <Link href="/login" className="btn btn-primary w-fit">Sign in</Link>
      </main>
    );
  }
  const companies = await listMyCompanies(await getDb(), user.id);
  return (
    <main className="mx-auto w-full max-w-2xl p-6 flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-extrabold">Your companies</h1>
        <form action={logout}><button className="btn" type="submit">Sign out</button></form>
      </div>
      <p className="muted">Signed in as {user.email}</p>
      <div className="flex gap-3 flex-wrap">
        <Link className="btn w-fit" href="/tasks">My tasks</Link>
        <Link className="btn w-fit" href="/account">Account</Link>
      </div>
      <ul className="flex flex-col gap-3">
        {companies.map((c) => (
          <li key={c.id} className="card flex items-center justify-between">
            <span className="font-bold">{c.name}</span>
            <Link className="btn" href={c.role === "admin" ? `/admin/${c.id}` : `/manage/${c.id}`}>
              Open ({c.role === "admin" ? "admin" : "site manager"})
            </Link>
          </li>
        ))}
        {companies.length === 0 && <li className="muted">You are not part of a company yet.</li>}
      </ul>
      <form action={createCompanyAction} className="card flex flex-col gap-3">
        <label className="label" htmlFor="name">Start a new company</label>
        <input id="name" name="name" required minLength={2} className="input" placeholder="Company name" />
        <button className="btn btn-primary" type="submit">Create company (14-day trial)</button>
      </form>
    </main>
  );
}
