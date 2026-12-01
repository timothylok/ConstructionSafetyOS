import { describe, it, expect, beforeAll } from "vitest";
import type { Db } from "@/db";
import { requestMagicLink, consumeMagicLink, signSession, verifySession, safeRedirect } from "@/lib/auth";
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
