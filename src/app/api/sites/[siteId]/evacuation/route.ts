import { after } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { withUser } from "@/lib/api";
import { applyEvacuationOps, dispatchEvacuationSms, musterState } from "@/lib/evacuation";

const opSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("start"), type: z.enum(["fire", "earthquake", "gas", "other"]), isDrill: z.boolean().optional(), at: z.string().datetime() }),
  z.object({ kind: z.literal("mark"), userId: z.string().uuid(), status: z.enum(["unknown", "accounted", "missing", "off_site"]), at: z.string().datetime() }),
  z.object({ kind: z.literal("end"), at: z.string().datetime() }),
]);
const bodySchema = z.object({ ops: z.array(opSchema).max(500) });

export async function GET(_req: Request, { params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  return withUser(async (user) =>
    Response.json({ state: await musterState(await getDb(), user.id, siteId) }, { headers: { "Cache-Control": "no-store" } }),
  );
}

/** Replays queued client operations, then returns the fresh state. SMS goes out after the response. */
export async function POST(req: Request, { params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  return withUser(async (user) => {
    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: "Bad request" }, { status: 400 });
    const db = await getDb();
    const { startedNew } = await applyEvacuationOps(db, user.id, siteId, parsed.data.ops);
    if (startedNew) after(() => dispatchEvacuationSms(db, startedNew));
    return Response.json({ state: await musterState(db, user.id, siteId) }, { headers: { "Cache-Control": "no-store" } });
  });
}
