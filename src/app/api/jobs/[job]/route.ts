import { timingSafeEqual } from "node:crypto";
import { getDb } from "@/db";
import { runAutoSignOut } from "@/lib/attendance";
import { runCertExpiryReminders, runRetentionPurge } from "@/lib/jobs";

function authorised(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Scheduled jobs (see vercel.json). Public URL, so every call must carry the CRON_SECRET bearer token. */
export async function GET(req: Request, { params }: { params: Promise<{ job: string }> }) {
  if (!process.env.CRON_SECRET) return new Response("Not configured", { status: 503 });
  if (!authorised(req)) return new Response("Unauthorised", { status: 401 });
  const { job } = await params;
  const db = await getDb();
  switch (job) {
    case "auto-signout":
      return Response.json({ closed: (await runAutoSignOut(db)).length });
    case "cert-expiry":
      return Response.json(await runCertExpiryReminders(db));
    case "retention":
      return Response.json(await runRetentionPurge(db));
    default:
      return new Response("Unknown job", { status: 404 });
  }
}
