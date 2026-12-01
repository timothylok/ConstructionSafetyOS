import { test, expect, type Browser, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

const OUTBOX = path.join(__dirname, "..", ".data", "e2e", "outbox.jsonl");

function lastLinkFor(email: string): string {
  const lines = readFileSync(OUTBOX, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { to: string; text: string });
  const mail = lines.filter((m) => m.to === email).at(-1);
  if (!mail) throw new Error(`no email for ${email}`);
  return mail.text.match(/https?:\/\/\S+/)![0];
}

async function signInWithMagicLink(page: Page, email: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByText("Check your email.")).toBeVisible();
  await page.goto(lastLinkFor(email));
  await page.getByRole("button", { name: "Continue" }).click();
}

async function newPage(browser: Browser) {
  const context = await browser.newContext({ ...test.info().project.use });
  return { context, page: await context.newPage() };
}

test("site sign-in, live list, evacuation with offline marks, sign-out", async ({ browser }) => {
  // ---- admin sets up a company and a site ----
  const admin = await newPage(browser);
  await admin.page.goto("/login");
  await signInWithMagicLink(admin.page, "admin@e2e.test");
  await admin.page.getByLabel("Start a new company").fill("E2E Builders");
  await admin.page.getByRole("button", { name: /Create company/ }).click();
  await admin.page.getByLabel("Site name").fill("Queen St");
  await admin.page.getByRole("button", { name: "Add site" }).click();
  await expect(admin.page.getByRole("heading", { name: "Queen St" })).toBeVisible();
  const scanUrl = (await admin.page.getByTestId("scan-url").textContent())!;
  const [, companyId, siteId] = new URL(admin.page.url()).pathname.match(/\/admin\/([^/]+)\/sites\/([^/]+)/)!;
  expect(scanUrl).toMatch(/\/s\/.{20,}/);

  // ---- a worker scans the QR code, registers and signs in ----
  const worker = await newPage(browser);
  await worker.page.goto(scanUrl);
  await expect(worker.page).toHaveURL(/\/login\?next=/);
  await signInWithMagicLink(worker.page, "sam@e2e.test");
  await expect(worker.page.getByRole("button", { name: "I understand, continue" })).toBeVisible();
  await worker.page.getByRole("button", { name: "I understand, continue" }).click();
  await worker.page.getByLabel("Full name").fill("Sam Builder");
  await worker.page.getByLabel(/^Mobile/).fill("021 123 4567");
  await worker.page.getByLabel("Employer / subcontractor company").fill("Sparky Ltd");
  await worker.page.getByLabel("Emergency contact name").fill("Pat Builder");
  await worker.page.getByLabel("Emergency contact phone").fill("022 765 4321");
  await worker.page.getByRole("button", { name: "Save details" }).click();
  await expect(worker.page.getByText("Saved.")).toBeVisible();
  await worker.page.getByRole("link", { name: "Continue" }).click();
  await worker.page.getByRole("button", { name: "Sign in" }).click();
  await expect(worker.page.getByRole("heading", { name: "You are signed in" })).toBeVisible();

  // ---- manager sees the worker on the live list ----
  const live = `/manage/${companyId}/sites/${siteId}`;
  await admin.page.goto(live);
  await expect(admin.page.getByText("Sam Builder")).toBeVisible();
  await expect(admin.page.getByLabel("1 people on site")).toBeVisible();

  // ---- evacuation: start, mark, lose signal, mark again, regain signal ----
  await admin.page.goto(`${live}/evacuation`);
  await admin.page.getByRole("button", { name: "Start evacuation" }).click();
  await admin.page.getByRole("button", { name: /EVACUATE NOW/ }).click();
  await expect(admin.page.getByRole("heading", { name: /Evacuation: fire/ })).toBeVisible();
  await admin.page.getByRole("button", { name: "Safe" }).click();
  await expect(admin.page.getByText("accounted", { exact: true })).toBeVisible();
  await expect(admin.page.getByText(/^Online/)).toBeVisible();

  await admin.context.setOffline(true);
  await admin.page.getByRole("button", { name: "Missing" }).click();
  await expect(admin.page.getByText("missing", { exact: true })).toBeVisible();
  await expect(admin.page.getByText(/OFFLINE/)).toBeVisible({ timeout: 15_000 });
  await expect(admin.page.getByText(/1 change\(s\) will send/)).toBeVisible();
  await admin.context.setOffline(false);
  await expect(admin.page.getByText(/^Online/)).toBeVisible({ timeout: 20_000 });

  await admin.page.reload();
  await expect(admin.page.getByText("missing", { exact: true })).toBeVisible(); // the offline mark reached the server

  await admin.page.getByRole("button", { name: "End evacuation" }).click();
  await admin.page.getByRole("button", { name: "Yes, end it" }).click();
  await expect(admin.page.getByRole("button", { name: "Start evacuation" })).toBeVisible();

  // ---- the record can be exported ----
  await admin.page.getByRole("link", { name: "Past evacuation records" }).click();
  const csvHref = await admin.page.getByRole("link", { name: "CSV" }).getAttribute("href");
  const csv = await admin.page.request.get(csvHref!);
  expect(csv.status()).toBe(200);
  expect(await csv.text()).toContain("Sam Builder");
  const pdf = await admin.page.request.get(csvHref!.replace("csv", "pdf"));
  expect(pdf.headers()["content-type"]).toBe("application/pdf");

  // ---- worker signs out ----
  await worker.page.goto(scanUrl);
  await worker.page.getByRole("button", { name: "Sign out" }).click();
  await expect(worker.page.getByRole("heading", { name: "You are signed out" })).toBeVisible();

  // ---- access control: the worker cannot open the manager screens ----
  await worker.page.goto(live);
  await expect(worker.page).toHaveURL(/\/$/);
  const apiRes = await worker.page.request.get(`/api/sites/${siteId}/onsite`);
  expect(apiRes.status()).toBe(403);
});
