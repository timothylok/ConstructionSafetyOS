import { getDb } from "@/db";
import { withUser } from "@/lib/api";
import { headcountByEmployer, onSiteList } from "@/lib/attendance";

export async function GET(_req: Request, { params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  return withUser(async (user) => {
    const rows = await onSiteList(await getDb(), user.id, siteId);
    return Response.json(
      {
        now: new Date().toISOString(),
        people: rows.map((r) => ({
          attendanceId: r.id, userId: r.userId, name: r.nameSnapshot, employer: r.employerSnapshot, trade: r.tradeSnapshot,
          mobile: r.mobileSnapshot, inAt: r.inAt.toISOString(), warnings: r.warnings, method: r.methodIn,
        })),
        byEmployer: headcountByEmployer(rows),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  });
}
