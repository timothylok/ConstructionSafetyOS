import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { requireSiteAccess, ForbiddenError } from "@/lib/access";
import { kioskPunch, verifyManagerPin } from "@/lib/kiosk";
import { requireUser } from "@/lib/session";
import Kiosk from "@/components/Kiosk";

export default async function KioskPage({ params }: { params: Promise<{ companyId: string; siteId: string }> }) {
  const { companyId, siteId } = await params;
  const here = `/manage/${companyId}/sites/${siteId}/kiosk`;
  const user = await requireUser(here);
  let site;
  try {
    site = await requireSiteAccess(await getDb(), user.id, siteId);
    if (site.companyId !== companyId) throw new ForbiddenError();
  } catch (e) { if (e instanceof ForbiddenError) redirect("/"); throw e; }

  async function punch(workerId: string, pin: string) {
    "use server";
    const u = await requireUser(here);
    const r = await kioskPunch(await getDb(), u.id, siteId, workerId, pin);
    return r.ok ? ({ ok: true, action: r.action, name: r.name } as const) : ({ ok: false, reason: r.reason } as const);
  }

  async function exit(pin: string) {
    "use server";
    const u = await requireUser(here);
    if (!(await verifyManagerPin(await getDb(), u.id, pin))) return false;
    redirect(`/manage/${companyId}/sites/${siteId}`);
  }

  return (
    <main className="mx-auto w-full max-w-2xl p-6">
      <Kiosk siteId={siteId} siteName={site.name} punch={punch} exit={exit} />
    </main>
  );
}
