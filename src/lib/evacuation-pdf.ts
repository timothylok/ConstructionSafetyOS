import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { evacuationRecord } from "./evacuation";
import { formatNz } from "./time";

const clean = (s: string | null | undefined) => (s ?? "-").replace(/[^\x20-\x7E]/g, "?");

/** One-document evacuation record for WorkSafe evidence. */
export async function evacuationPdf(r: Awaited<ReturnType<typeof evacuationRecord>>): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page = doc.addPage([595, 842]);
  let y = 800;
  const line = (text: string, opts: { size?: number; bold?: boolean } = {}) => {
    if (y < 50) {
      page = doc.addPage([595, 842]);
      y = 800;
    }
    page.drawText(clean(text), { x: 40, y, size: opts.size ?? 10, font: opts.bold ? bold : font, color: rgb(0, 0, 0) });
    y -= (opts.size ?? 10) + 5;
  };
  const e = r.evacuation;
  line(`${e.isDrill ? "DRILL - " : ""}Evacuation record`, { size: 18, bold: true });
  y -= 6;
  line(`Site: ${r.site.name}`);
  line(`Type: ${e.type}`);
  line(`Started: ${formatNz(e.startedAt)} by ${r.startedByEmail}`);
  line(`Ended: ${e.endedAt ? formatNz(e.endedAt) : "not ended"}`);
  line(`Assembly point: ${e.assemblyPoint ?? "-"}`);
  line(
    `On site at start: ${r.people.length}   Accounted: ${r.counts.accounted}   Missing: ${r.counts.missing}   Off site: ${r.counts.off_site}   Unknown: ${r.counts.unknown}`,
    { bold: true },
  );
  y -= 8;
  line("Name / Employer / Status / Marked at / Source / SMS", { bold: true });
  const smsBy = new Map(r.sms.map((m) => [m.userId, m.status]));
  for (const p of r.people) {
    line(`${p.nameSnapshot} / ${p.employerSnapshot ?? "-"} / ${p.status} / ${p.markedAt ? formatNz(p.markedAt) : "-"} / ${p.source ?? "-"} / ${smsBy.get(p.userId) ?? "-"}`);
  }
  return doc.save();
}
