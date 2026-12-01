import { getDb } from "@/db";
import { withUser } from "@/lib/api";
import { attendanceCsv, attendanceReport } from "@/lib/reports";

/** CSV download: ?from=YYYY-MM-DD&to=YYYY-MM-DD&siteId=... */
export async function GET(req: Request, { params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  const q = new URL(req.url).searchParams;
  const from = new Date(`${q.get("from") ?? "1970-01-01"}T00:00:00+13:00`);
  const to = new Date(`${q.get("to") ?? "2999-12-31"}T23:59:59+13:00`);
  if (isNaN(from.getTime()) || isNaN(to.getTime())) return Response.json({ error: "Bad dates" }, { status: 400 });
  return withUser(async (user) => {
    const rows = await attendanceReport(await getDb(), user.id, companyId, from, to, q.get("siteId") ?? undefined);
    return new Response(attendanceCsv(rows), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="attendance.csv"' },
    });
  });
}
