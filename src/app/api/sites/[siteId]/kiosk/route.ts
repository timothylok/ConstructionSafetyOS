import { getDb } from "@/db";
import { withUser } from "@/lib/api";
import { kioskSearch } from "@/lib/kiosk";

export async function GET(req: Request, { params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  const q = new URL(req.url).searchParams.get("q") ?? "";
  return withUser(async (user) =>
    Response.json({ hits: await kioskSearch(await getDb(), user.id, siteId, q) }, { headers: { "Cache-Control": "no-store" } }),
  );
}
