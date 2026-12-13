# Sessions

## 2026-12-01
- Read MEGA_PROMPT.md and built Phases 0-8 unattended: Next 16 app, Drizzle schema and migrations, magic-link auth, tenancy, site admin and QR poster, worker passport and certs, inductions, sign-in/out, live list, kiosk, auto sign-out, offline evacuation roll call with SMS/CSV/PDF, privacy and retention, reports, Stripe billing logic, scheduled jobs, seed, docs.
- 69 unit/integration tests and 4 Playwright tests pass; typecheck, lint and production build clean. Pushed to GitHub `main`.
- Next: provision real services (see HANDOFF.md "Decisions for you"), deploy a Vercel preview, run a pilot.

## 2026-12-13
- Started the local dev server; set up `.env` (Resend key, `onboarding@resend.dev` sender, generated `SESSION_SECRET`). Confirmed magic-link emails send and arrive (they landed in a mailbox, check spam).
- Added save confirmations (green `.badge-ok`) on the site settings, induction, passport and live-list actions.
- Added beta email + password sign-in behind `AUTH_MODE=password` (magic links kept, switched off; `users.password_hash`, migration 0002). Logged in `DECISIONS.md`. Known gaps: anyone can claim a passwordless email, no password reset.
- Built worker tasks: manager adds a worker with a temporary password, assigns a task, worker starts and finishes it with 1 MB photos (shrunk in the browser), manager reviews and comments (`tasks` table, migration 0003, `src/lib/tasks.ts`, `/tasks`, `/manage/.../tasks`). 82 tests, typecheck and lint pass. Committed as `26b39df`. Not pushed. Not tried in a browser; Playwright not run.
- Next: try the task flow in the browser with a tester; decide whether tasks stay in scope; swap photo storage to Vercel Blob before deploying; replace password beta auth (invites, reset) before any real use.
