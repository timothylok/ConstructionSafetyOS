/**
 * Transactional email. Sends via Resend when RESEND_API_KEY is set, otherwise
 * logs to the server console (dev only) so no real email is ever sent locally.
 */
export interface Email {
  to: string;
  subject: string;
  text: string;
}

export const outbox: Email[] = []; // captured in tests / dev inspection

export async function sendEmail(email: Email): Promise<void> {
  if (process.env.E2E_OUTBOX) {
    // end-to-end tests read sent mail from this file; never set outside test runs
    const { appendFile } = await import("node:fs/promises");
    await appendFile(process.env.E2E_OUTBOX, JSON.stringify(email) + "\n");
    return;
  }
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    outbox.push(email);
    if (process.env.NODE_ENV !== "test") {
      console.log(`[email:dev] to=${email.to} subject="${email.subject}"\n${email.text}`);
    }
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM ?? "SiteOS <no-reply@example.com>",
      to: email.to,
      subject: email.subject,
      text: email.text,
    }),
  });
  if (!res.ok) throw new Error(`Email send failed: ${res.status}`);
}
