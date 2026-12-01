import Link from "next/link";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireCompanyAdmin, ForbiddenError, listSites } from "@/lib/access";
import { attendanceReport, hoursByWorker } from "@/lib/reports";
import { requireUser } from "@/lib/session";
import { formatNz } from "@/lib/time";

const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

export default async function Reports({
  params, searchParams,
}: { params: Promise<{ companyId: string }>; searchParams: Promise<{ from?: string; to?: string; siteId?: string }> }) {
  const { companyId } = await params;
  const sp = await searchParams;
  const user = await requireUser(`/admin/${companyId}/reports`);
  const db = await getDb();
  try { await requireCompanyAdmin(db, user.id, companyId); } catch (e) { if (e instanceof ForbiddenError) redirect("/"); throw e; }

  const today = daysAgo(0);
  const weekAgo = daysAgo(6);
  const from = sp.from || weekAgo;
  const to = sp.to || today;
  const siteId = sp.siteId || undefined;
  const sites = await listSites(db, user.id, companyId);
  const rows = await attendanceReport(db, user.id, companyId, new Date(`${from}T00:00:00+13:00`), new Date(`${to}T23:59:59+13:00`), siteId);
  const hours = hoursByWorker(rows);
  const qs = new URLSearchParams({ from, to, ...(siteId ? { siteId } : {}) }).toString();

  return (
    <main className="mx-auto w-full max-w-4xl p-6 flex flex-col gap-6">
      <Link href={`/admin/${companyId}`} className="muted">&larr; Sites</Link>
      <h1 className="text-3xl font-extrabold">Attendance reports</h1>
      <form className="card flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="from">From</label><input id="from" name="from" type="date" defaultValue={from} className="input" /></div>
        <div><label className="label" htmlFor="to">To</label><input id="to" name="to" type="date" defaultValue={to} className="input" /></div>
        <div>
          <label className="label" htmlFor="siteId">Site</label>
          <select id="siteId" name="siteId" defaultValue={siteId ?? ""} className="input"><option value="">All sites</option>{sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </div>
        <button className="btn btn-primary" type="submit">Show</button>
        <a className="btn" href={`/api/companies/${companyId}/attendance?${qs}`}>Download CSV</a>
      </form>
      <h2 className="text-xl font-bold">Hours by worker</h2>
      <table className="w-full text-left"><thead><tr><th className="p-2">Name</th><th className="p-2">Employer</th><th className="p-2">Days</th><th className="p-2">Hours</th></tr></thead>
        <tbody>{hours.map((h, i) => <tr key={i} className="border-t-2" style={{ borderColor: "var(--line)" }}><td className="p-2">{h.name}</td><td className="p-2">{h.employer}</td><td className="p-2">{h.days}</td><td className="p-2">{h.hours}</td></tr>)}
          {hours.length === 0 && <tr><td className="p-2 muted" colSpan={4}>No completed attendances in this range.</td></tr>}</tbody></table>
      <h2 className="text-xl font-bold">Sign-ins ({rows.length})</h2>
      <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th className="p-2">Name</th><th className="p-2">In</th><th className="p-2">Out</th><th className="p-2">Method</th><th className="p-2">Flags</th></tr></thead>
        <tbody>{rows.slice(-200).reverse().map((r) => <tr key={r.id} className="border-t-2" style={{ borderColor: "var(--line)" }}><td className="p-2">{r.nameSnapshot}</td><td className="p-2">{formatNz(r.inAt)}</td><td className="p-2">{formatNz(r.outAt)}</td><td className="p-2">{r.methodIn}/{r.methodOut ?? "-"}</td><td className="p-2">{r.flags.join(", ")}</td></tr>)}</tbody></table></div>
    </main>
  );
}
