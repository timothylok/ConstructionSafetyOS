import { getDb } from "@/db";
import { withUser } from "@/lib/api";
import { evacuationCsv, evacuationRecord } from "@/lib/evacuation";
import { evacuationPdf } from "@/lib/evacuation-pdf";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const format = new URL(req.url).searchParams.get("format") === "pdf" ? "pdf" : "csv";
  return withUser(async (user) => {
    const rec = await evacuationRecord(await getDb(), user.id, id);
    const name = `evacuation-${rec.site.name.replace(/[^a-z0-9]+/gi, "-")}-${rec.evacuation.startedAt.toISOString().slice(0, 10)}`;
    if (format === "pdf") {
      return new Response(Buffer.from(await evacuationPdf(rec)), {
        headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}.pdf"` },
      });
    }
    return new Response(evacuationCsv(rec), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}.csv"` },
    });
  });
}
