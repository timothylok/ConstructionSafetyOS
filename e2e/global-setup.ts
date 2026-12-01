import { rmSync, mkdirSync } from "node:fs";
import path from "node:path";

// Fresh database and outbox for every run.
export default function globalSetup() {
  const dir = path.join(__dirname, "..", ".data", "e2e");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}
