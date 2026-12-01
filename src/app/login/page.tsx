import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { z } from "zod";
import { getDb } from "@/db";
import { requestMagicLink, safeRedirect } from "@/lib/auth";
import { rateLimit } from "@/lib/ratelimit";

async function sendLink(formData: FormData) {
  "use server";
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
      {sent ? (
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
            {error && <p className="badge-bad mt-2 inline-block">{error === "rate" ? "Too many attempts. Wait a few minutes." : error === "expired" ? "That link has expired or was already used. Request a new one." : "Enter a valid email address."}</p>}
          </div>
          <button className="btn btn-primary" type="submit">Email me a sign-in link</button>
        </form>
      )}
    </main>
  );
}
