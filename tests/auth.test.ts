import { describe, it, expect, beforeAll } from "vitest";
import type { Db } from "@/db";
import { requestMagicLink, consumeMagicLink, signSession, verifySession, safeRedirect, signUpWithPassword, signInWithPassword } from "@/lib/auth";
import { outbox } from "@/lib/email";
import { freshDb } from "./helpers";

let db: Db;
beforeAll(async () => { db = await freshDb(); });

const tokenFromOutbox = () => outbox.at(-1)!.text.match(/token=([\w-]+)/)![1];

describe("magic link auth", () => {
  it("creates a user on first use and is single-use", async () => {
    await requestMagicLink(db, "  New@Worker.TEST ", "/s/abc");
    const token = tokenFromOutbox();
    const first = await consumeMagicLink(db, token);
    expect(first?.user.email).toBe("new@worker.test");
    expect(first?.redirectTo).toBe("/s/abc");
    expect(await consumeMagicLink(db, token)).toBeNull();
  });

  it("rejects unknown tokens", async () => {
    expect(await consumeMagicLink(db, "nope")).toBeNull();
  });

  it("returns the same user for repeat sign-ins", async () => {
    await requestMagicLink(db, "again@worker.test");
    const a = await consumeMagicLink(db, tokenFromOutbox());
    await requestMagicLink(db, "again@worker.test");
    const b = await consumeMagicLink(db, tokenFromOutbox());
    expect(a!.user.id).toBe(b!.user.id);
  });

  it("session tokens round-trip and reject tampering", async () => {
    const t = await signSession("user-1");
    expect(await verifySession(t)).toBe("user-1");
    expect(await verifySession(t + "x")).toBeNull();
    expect(await verifySession(undefined)).toBeNull();
  });

  it("only allows relative redirects", () => {
    expect(safeRedirect("/s/x")).toBe("/s/x");
    expect(safeRedirect("https://evil.test")).toBe("/");
    expect(safeRedirect("//evil.test")).toBe("/");
    expect(safeRedirect(null)).toBe("/");
  });
});

describe("password auth (beta)", () => {
  it("signs up, then signs in with the right password only", async () => {
    const user = await signUpWithPassword(db, " Beta@Tester.TEST ", "correct horse");
    expect(user?.email).toBe("beta@tester.test");
    expect((await signInWithPassword(db, "beta@tester.test", "correct horse"))?.id).toBe(user!.id);
    expect(await signInWithPassword(db, "beta@tester.test", "wrong password")).toBeNull();
    expect(await signInWithPassword(db, "nobody@tester.test", "correct horse")).toBeNull();
  });

  it("does not let sign-up overwrite an existing password", async () => {
    await signUpWithPassword(db, "taken@tester.test", "first-password");
    expect(await signUpWithPassword(db, "taken@tester.test", "second-password")).toBeNull();
    expect(await signInWithPassword(db, "taken@tester.test", "first-password")).not.toBeNull();
  });

  it("lets a passwordless account (added by an admin or from magic link) set a password once", async () => {
    await requestMagicLink(db, "legacy@tester.test");
    await consumeMagicLink(db, tokenFromOutbox());
    expect(await signInWithPassword(db, "legacy@tester.test", "anything")).toBeNull();
    expect(await signUpWithPassword(db, "legacy@tester.test", "new-password")).not.toBeNull();
  });
});
