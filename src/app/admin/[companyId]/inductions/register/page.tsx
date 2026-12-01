import Link from "next/link";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireCompanyAdmin, ForbiddenError } from "@/lib/access";
import { completionRegister } from "@/lib/inductions";
import { requireUser } from "@/lib/session";
import { formatNz } from "@/lib/time";

export default async function Register({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const user = await requireUser(`/admin/${companyId}/inductions/register`);
  const db = await getDb();
  try { await requireCompanyAdmin(db, user.id, companyId); } catch (e) { if (e instanceof ForbiddenError) redirect("/"); throw e; }
  const rows = await completionRegister(db, user.id, companyId);
  return (
    <main className="mx-auto w-full max-w-4xl p-6 flex flex-col gap-6">
      <Link href={`/admin/${companyId}/inductions`} className="muted">&larr; Inductions</Link>
      <h1 className="text-3xl font-extrabold">Induction completion register</h1>
      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead><tr><th className="p-2">Name</th><th className="p-2">Induction</th><th className="p-2">Version</th><th className="p-2">Score</th><th className="p-2">Attempts</th><th className="p-2">Signed</th><th className="p-2">Expires</th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t-2" style={{ borderColor: "var(--line)" }}>
                <td className="p-2">{r.signedName}</td><td className="p-2">{r.title}</td><td className="p-2">{r.version}</td>
                <td className="p-2">{r.score}%</td><td className="p-2">{r.attempts}</td><td className="p-2">{formatNz(r.signedAt)}</td><td className="p-2">{r.expiresAt ? formatNz(r.expiresAt) : "Never"}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td className="p-2 muted" colSpan={7}>No completions yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </main>
  );
}
