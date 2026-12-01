import { createHmac, timingSafeEqual } from "node:crypto";

export interface Sms {
  to: string;
  body: string;
}

export const smsOutbox: Sms[] = []; // captured in tests / dev inspection

/** Sends via Twilio when configured; otherwise captures locally so no real SMS is ever sent in dev. */
export async function sendSms(sms: Sms): Promise<{ providerId: string }> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_FROM_NUMBER;
  if (!sid || !token || !from) {
    smsOutbox.push(sms);
    if (process.env.NODE_ENV !== "test") console.log(`[sms:dev] to=${sms.to} body="${sms.body}"`);
    return { providerId: `dev-${smsOutbox.length}` };
  }
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ To: sms.to, From: from, Body: sms.body }),
  });
  if (!res.ok) throw new Error(`SMS send failed: ${res.status}`);
  const json = (await res.json()) as { sid: string };
  return { providerId: json.sid };
}

/** Twilio request signature: base64 HMAC-SHA1 of the URL followed by sorted key+value pairs. */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  return createHmac("sha1", authToken).update(data).digest("base64");
}

export function verifyTwilioSignature(authToken: string, url: string, params: Record<string, string>, signature: string | null): boolean {
  if (!signature) return false;
  const expected = Buffer.from(twilioSignature(authToken, url, params));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
