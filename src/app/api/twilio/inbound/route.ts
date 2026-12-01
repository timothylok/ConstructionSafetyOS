import { getDb } from "@/db";
import { handleInboundSms } from "@/lib/evacuation";
import { verifyTwilioSignature } from "@/lib/sms";

const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

/** Twilio webhook for inbound texts. A "SAFE" reply marks the sender accounted for. */
export async function POST(req: Request) {
  const form = await req.formData();
  const params = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (token) {
    const url = `${process.env.NEXT_PUBLIC_APP_URL ?? new URL(req.url).origin}/api/twilio/inbound`;
    if (!verifyTwilioSignature(token, url, params, req.headers.get("x-twilio-signature"))) {
      return new Response("Invalid signature", { status: 403 });
    }
  } else if (process.env.NODE_ENV === "production") {
    return new Response("Not configured", { status: 503 }); // never accept unsigned webhooks in production
  }
  await handleInboundSms(await getDb(), params.From ?? "", params.Body ?? "");
  return new Response(EMPTY_TWIML, { headers: { "Content-Type": "text/xml" } });
}
