import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, isNull } from "drizzle-orm";
import { SignJWT, jwtVerify } from "jose";
import type { Db } from "@/db";
import { magicLinks, users } from "@/db/schema";
import { sendEmail } from "./email";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
export const MIN_PASSWORD_LENGTH = 8;

/** "password" = beta testing (email + password, magic links off). Default is magic-link sign-in. */
export function authMode(): "password" | "magic_link" {
  return process.env.AUTH_MODE === "password" ? "password" : "magic_link";
}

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

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scryptAsync(password, salt, 64)).toString("hex")}`;
}

async function checkPassword(password: string, stored: string | null) {
  const [salt, key] = (stored ?? "").split(":");
  // hash even when there is no account so response time does not reveal which emails exist
  const actual = await scryptAsync(password, Buffer.from(salt ?? "", "hex"), 64);
  const expected = Buffer.from(key ?? "", "hex");
  return stored !== null && expected.length === actual.length && timingSafeEqual(actual, expected);
}

/**
 * Creates the account, or sets a password on an existing account that has none (for example a
 * site manager an admin added by email). Returns null when that email already has a password.
 */
export async function signUpWithPassword(db: Db, rawEmail: string, password: string) {
  const email = normaliseEmail(rawEmail);
  const passwordHash = await hashPassword(password);
  await db.insert(users).values({ email }).onConflictDoNothing();
  const [user] = await db
    .update(users)
    .set({ passwordHash })
    .where(and(eq(users.email, email), isNull(users.passwordHash)))
    .returning();
  return user ?? null;
}

export async function changePassword(db: Db, userId: string, current: string, next: string) {
  if (next.length < MIN_PASSWORD_LENGTH) throw new Error(`New password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user || !(await checkPassword(current, user.passwordHash))) throw new Error("Current password is wrong");
  await db.update(users).set({ passwordHash: await hashPassword(next) }).where(eq(users.id, userId));
}

export async function signInWithPassword(db: Db, rawEmail: string, password: string) {
  const [user] = await db.select().from(users).where(eq(users.email, normaliseEmail(rawEmail)));
  return (await checkPassword(password, user?.passwordHash ?? null)) ? user : null;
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
