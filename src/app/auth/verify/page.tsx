import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { authMode, consumeMagicLink } from "@/lib/auth";
import { startSession } from "@/lib/session";

// The link opens a confirm page and only a button press consumes the token,
// so email security scanners that pre-fetch links cannot use it up.
async function confirm(formData: FormData) {
  "use server";
  if (authMode() !== "magic_link") redirect("/login");
  const result = await consumeMagicLink(await getDb(), String(formData.get("token") ?? ""));
  if (!result) redirect("/login?error=expired");
  await startSession(result.user.id);
  redirect(result.redirectTo);
}

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  if (authMode() !== "magic_link") redirect("/login");
  const { token = "" } = await searchParams;
  return (
    <main className="mx-auto w-full max-w-md p-6 flex flex-col gap-6">
      <h1 className="text-3xl font-extrabold">Finish signing in</h1>
      <form action={confirm}>
        <input type="hidden" name="token" value={token} />
        <button className="btn btn-primary w-full" type="submit">Continue</button>
      </form>
    </main>
  );
}
