import Link from "next/link";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireSiteAccess, ForbiddenError } from "@/lib/access";
import { onSiteList } from "@/lib/attendance";
import { musterState } from "@/lib/evacuation";
import { requireUser } from "@/lib/session";
import MusterBoard from "@/components/MusterBoard";

export default async function EvacuationPage({ params }: { params: Promise<{ companyId: string; siteId: string }> }) {
  const { companyId, siteId } = await params;
  const here = `/manage/${companyId}/sites/${siteId}/evacuation`;
  const user = await requireUser(here);
  const db = await getDb();
  let site;
  try {
    site = await requireSiteAccess(db, user.id, siteId);
    if (site.companyId !== companyId) throw new ForbiddenError();
  } catch (e) { if (e instanceof ForbiddenError) redirect("/"); throw e; }

  const [state, onSite] = await Promise.all([musterState(db, user.id, siteId), onSiteList(db, user.id, siteId)]);
  const serial = state && {
    evacuation: {
      id: state.evacuation.id, type: state.evacuation.type, isDrill: state.evacuation.isDrill,
      startedAt: state.evacuation.startedAt.toISOString(), assemblyPoint: state.evacuation.assemblyPoint,
    },
    people: state.people,
  };
  return (
    <main className="mx-auto w-full max-w-3xl p-6 flex flex-col gap-4">
      <Link href={`/manage/${companyId}/sites/${siteId}`} className="muted">&larr; {site.name}</Link>
      <h1 className="text-3xl font-extrabold">Evacuation roll call</h1>
      <MusterBoard
        siteId={siteId}
        siteName={site.name}
        assemblyPoint={site.assemblyPoint}
        initialState={serial}
        initialOnSite={onSite.map((a) => ({ userId: a.userId, name: a.nameSnapshot, employer: a.employerSnapshot, mobile: a.mobileSnapshot }))}
        historyHref={`${here}/history`}
      />
    </main>
  );
}
