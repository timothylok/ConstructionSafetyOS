import { getDb } from "@/db";
import { applyStripeEvent, verifyStripeSignature } from "@/lib/billing";

export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return new Response("Not configured", { status: 503 });
  const payload = await req.text();
  if (!verifyStripeSignature(payload, req.headers.get("stripe-signature"), secret)) {
    return new Response("Invalid signature", { status: 400 });
  }
  await applyStripeEvent(await getDb(), JSON.parse(payload));
  return new Response("ok");
}
