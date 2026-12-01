import { test, expect } from "@playwright/test";

test.describe("scheduled job endpoints", () => {
  test("reject calls without the cron secret", async ({ request }) => {
    expect((await request.get("/api/jobs/auto-signout")).status()).toBe(401);
    expect((await request.get("/api/jobs/auto-signout", { headers: { authorization: "Bearer wrong" } })).status()).toBe(401);
  });

  test("run with the cron secret", async ({ request }) => {
    const headers = { authorization: "Bearer e2e-cron-secret-1234567890" };
    const res = await request.get("/api/jobs/auto-signout", { headers });
    expect(res.status()).toBe(200);
    expect(await res.json()).toHaveProperty("closed");
    expect((await request.get("/api/jobs/nope", { headers })).status()).toBe(404);
  });

  test("webhooks refuse unsigned requests", async ({ request }) => {
    expect((await request.post("/api/webhooks/stripe", { data: "{}" })).status()).toBe(503); // no secret configured in e2e
    expect((await request.post("/api/twilio/inbound", { form: { From: "+64211234567", Body: "SAFE" } })).status()).toBe(503);
  });
});
