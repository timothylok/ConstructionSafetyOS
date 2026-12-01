import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { SignJWT, jwtVerify } from "jose";
import type { Db } from "@/db";
import { magicLinks, users } from "@/db/schema";
import { sendEmail } from "./email";

const MAGIC_LINK_TTL_MS = 15 * 60 * 1000;
export const SESSION_TTL_SECONDS = 30 * 24 * 3600;
export const SESSION_COOKIE = "siteos_session";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET must be set (32+ chars)");
  return new TextEncoder().encode(s);
}

export function normaliseEmail(email: string) {
  return email.trim().toLowerCase();
}

/** Only same-site relative paths are allowed as post-login redirects. */
export function safeRedirect(path: string | null | undefined): string {
  if (!path || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return "/";
  return path;
}

export async function requestMagicLink(db: Db, rawEmail: string, redirectTo?: string, baseUrl = "") {
  const email = normaliseEmail(rawEmail);
  const token = randomBytes(32).toString("base64url");
  await db.insert(magicLinks).values({
    email,
    tokenHash: sha256(token),
    redirectTo: safeRedirect(redirectTo),
    expiresAt: new Date(Date.now() + MAGIC_LINK_TTL_MS),
  });
  const link = `${baseUrl}/auth/verify?token=${token}`;
  await sendEmail({
    to: email,
    subject: "Your SiteOS sign-in link",
    text: `Tap to sign in (valid for 15 minutes, single use):\n${link}`,
  });
}

/** Single-use. Returns the user (created on first use) and where to send them. */
export async function consumeMagicLink(db: Db, token: string) {
  const [row] = await db
    .update(magicLinks)
    .set({ usedAt: new Date() })
    .where(and(eq(magicLinks.tokenHash, sha256(token)), isNull(magicLinks.usedAt), gt(magicLinks.expiresAt, new Date())))
    .returning();
  if (!row) return null;
  await db.insert(users).values({ email: row.email }).onConflictDoNothing();
  const [user] = await db.select().from(users).where(eq(users.email, row.email));
  return { user, redirectTo: safeRedirect(row.redirectTo) };
}

export async function signSession(userId: string) {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(secret());
}

export async function verifySession(token: string | undefined): Promise<string | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    return payload.sub ?? null;
  } catch {
    return null;
  }
}
