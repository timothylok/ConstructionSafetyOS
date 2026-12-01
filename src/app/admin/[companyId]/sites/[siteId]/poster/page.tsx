import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireCompanyAdmin, requireSiteAccess, ForbiddenError } from "@/lib/access";
import { appBaseUrl, qrSvg } from "@/lib/qr";
import { requireUser } from "@/lib/session";

export default async function Poster({ params }: { params: Promise<{ companyId: string; siteId: string }> }) {
  const { companyId, siteId } = await params;
  const user = await requireUser(`/admin/${companyId}/sites/${siteId}/poster`);
  const db = await getDb();
  let site;
  try {
    site = await requireSiteAccess(db, user.id, siteId);
    await requireCompanyAdmin(db, user.id, site.companyId);
    if (site.companyId !== companyId) throw new ForbiddenError();
  } catch (e) {
    if (e instanceof ForbiddenError) redirect("/");
    throw e;
  }
  const url = `${await appBaseUrl()}/s/${site.qrToken}`;
  const svg = await qrSvg(url);
  return (
    <main className="mx-auto max-w-[210mm] p-10 text-center flex flex-col items-center gap-6">
      <h1 className="text-5xl font-extrabold">{site.name}</h1>
      <p className="text-3xl font-bold">Scan to sign in / sign out</p>
      <div className="w-[420px] max-w-full" dangerouslySetInnerHTML={{ __html: svg }} />
      <p className="text-xl">Everyone on site must sign in every day. In an emergency, go to the assembly point{site.assemblyPoint ? `: ${site.assemblyPoint}` : ""}.</p>
      <p className="muted print:hidden">Print this page (Ctrl+P). Scan it once to check it works.</p>
    </main>
  );
}
