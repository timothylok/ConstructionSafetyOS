import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

const dataDir = path.join(__dirname, ".data", "e2e");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3210", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Pixel 7"] } }],
  globalSetup: "./e2e/global-setup.ts",
  webServer: {
    command: "npm run build && npx next start -p 3210",
    url: "http://localhost:3210/login",
    timeout: 240_000,
    reuseExistingServer: false,
    env: {
      AUTH_MODE: "magic_link",
      SESSION_SECRET: "e2e-secret-e2e-secret-e2e-secret-123",
      PGLITE_DIR: path.join(dataDir, "pglite"),
      E2E_OUTBOX: path.join(dataDir, "outbox.jsonl"),
      NEXT_PUBLIC_APP_URL: "http://localhost:3210",
      CRON_SECRET: "e2e-cron-secret-1234567890",
    },
  },
});
