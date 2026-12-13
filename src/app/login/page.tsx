import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { z } from "zod";
import { getDb } from "@/db";
import { MIN_PASSWORD_LENGTH, authMode, requestMagicLink, safeRedirect, signInWithPassword, signUpWithPassword } from "@/lib/auth";
import { rateLimit } from "@/lib/ratelimit";
import { startSession } from "@/lib/session";

const ERRORS: Record<string, string> = {
  rate: "Too many attempts. Wait a few minutes.",
  expired: "That link has expired or was already used. Request a new one.",
  credentials: "Wrong email or password.",
  password: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
  exists: "That email already has a password. Use Sign in.",
  email: "Enter a valid email address.",
};

async function passwordAuth(formData: FormData, create: boolean) {
  const email = z.string().email().safeParse(formData.get("email"));
  const password = String(formData.get("password") ?? "");
  const next = safeRedirect(String(formData.get("next") ?? "/"));
  const back = (error: string) => redirect(`/login?error=${error}&next=${encodeURIComponent(next)}`);
  if (!email.success) back("email");
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (!rateLimit(`login:${ip}`, 20, 10 * 60 * 1000) || !rateLimit(`login:${email.data!.toLowerCase()}`, 10, 10 * 60 * 1000)) back("rate");
  if (create && password.length < MIN_PASSWORD_LENGTH) back("password");
  const db = await getDb();
  const user = create ? await signUpWithPassword(db, email.data!, password) : await signInWithPassword(db, email.data!, password);
  if (!user) back(create ? "exists" : "credentials");
  await startSession(user!.id);
  redirect(next);
}

async function signIn(formData: FormData) {
  "use server";
  if (authMode() !== "password") redirect("/login");
  await passwordAuth(formData, false);
}

async function signUp(formData: FormData) {
  "use server";
  if (authMode() !== "password") redirect("/login");
  await passwordAuth(formData, true);
}

async function sendLink(formData: FormData) {
  "use server";
  if (authMode() !== "magic_link") redirect("/login");
  const email = z.string().email().safeParse(formData.get("email"));
  const next = safeRedirect(String(formData.get("next") ?? "/"));
  if (!email.success) redirect(`/login?error=email&next=${encodeURIComponent(next)}`);
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (!rateLimit(`login:${ip}`, 20, 10 * 60 * 1000) || !rateLimit(`login:${email.data.toLowerCase()}`, 5, 10 * 60 * 1000)) {
    redirect(`/login?error=rate&next=${encodeURIComponent(next)}`);
  }
  const proto = h.get("x-forwarded-proto") ?? "http";
  const base = `${proto}://${h.get("host")}`;
  await requestMagicLink(await getDb(), email.data, next, base);
  redirect(`/login?sent=1&next=${encodeURIComponent(next)}`);
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; sent?: string; error?: string }>;
}) {
  const { next = "/", sent, error } = await searchParams;
  return (
    <main className="mx-auto w-full max-w-md p-6 flex flex-col gap-6">
      <h1 className="text-3xl font-extrabold">Sign in</h1>
      {authMode() === "password" ? (
        <form action={signIn} className="flex flex-col gap-4">
          <input type="hidden" name="next" value={safeRedirect(next)} />
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input id="email" name="email" type="email" autoComplete="email" required className="input" />
          </div>
          <div>
            <label className="label" htmlFor="password">Password</label>
            <input id="password" name="password" type="password" autoComplete="current-password" required className="input" />
            {error && <p className="badge-bad mt-2 inline-block">{ERRORS[error] ?? ERRORS.credentials}</p>}
          </div>
          <button className="btn btn-primary" type="submit">Sign in</button>
          <button className="btn" type="submit" formAction={signUp}>Create account (min {MIN_PASSWORD_LENGTH} characters)</button>
        </form>
      ) : sent ? (
        <div className="card">
          <p className="font-bold">Check your email.</p>
          <p className="muted">We sent you a sign-in link. It works once and expires in 15 minutes.</p>
        </div>
      ) : (
        <form action={sendLink} className="flex flex-col gap-4">
          <input type="hidden" name="next" value={safeRedirect(next)} />
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input id="email" name="email" type="email" autoComplete="email" required className="input" />
            {error && <p className="badge-bad mt-2 inline-block">{ERRORS[error] ?? ERRORS.email}</p>}
          </div>
          <button className="btn btn-primary" type="submit">Email me a sign-in link</button>
        </form>
      )}
    </main>
  );
}
