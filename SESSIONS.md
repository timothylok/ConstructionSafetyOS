# Sessions

## 2026-12-01
- Read MEGA_PROMPT.md and built Phases 0-8 unattended: Next 16 app, Drizzle schema and migrations, magic-link auth, tenancy, site admin and QR poster, worker passport and certs, inductions, sign-in/out, live list, kiosk, auto sign-out, offline evacuation roll call with SMS/CSV/PDF, privacy and retention, reports, Stripe billing logic, scheduled jobs, seed, docs.
- 69 unit/integration tests and 4 Playwright tests pass; typecheck, lint and production build clean. Pushed to GitHub `main`.
- Next: provision real services (see HANDOFF.md "Decisions for you"), deploy a Vercel preview, run a pilot.

## 2026-12-13
- Started the local dev server; set up `.env` (Resend key, `onboarding@resend.dev` sender, generated `SESSION_SECRET`). Confirmed magic-link emails send and arrive (they landed in a mailbox, check spam).
- Added save confirmations (green `.badge-ok`) on the site settings, induction, passport and live-list actions.
- Added beta email + password sign-in behind `AUTH_MODE=password` (magic links kept, switched off; `users.password_hash`, migration 0002). Logged in `DECISIONS.md`. Known gaps: anyone can claim a passwordless email, no password reset.
- Built worker tasks: manager adds a worker with a temporary password, assigns a task, worker starts and finishes it with photos of up to 5 MB, manager reviews and comments (`tasks` table, migration 0003, `src/lib/tasks.ts`, `/tasks`, `/manage/.../tasks`). 82 tests, typecheck and lint pass. Committed as `26b39df`. Not pushed. Not tried in a browser; Playwright not run.
- Next: try the task flow in the browser with a tester; decide whether tasks stay in scope; swap photo storage to Vercel Blob before deploying; replace password beta auth (invites, reset) before any real use.

## 2026-12-14
- Switched photo storage to Vercel Blob (private) when a token or store id is set, local disk otherwise (`src/lib/storage.ts`). Removed the browser photo compression: the task form now refuses photos over 5 MB with a message; limit raised from 1 MB to 5 MB at the user's request. No Blob store provisioned yet.
- Next: create the Blob store and connect it to the project, then try an upload; decide whether 1 MB is too small without compression.

## 2026-12-14 (Vercel)
- Linked the repo to the Vercel project `construction-safety-os`, added Neon (Sydney, free) and a private Blob store, set production env vars, applied migrations 0000-0003 to Neon and redeployed. Pushed `1d6d407` (Blob storage, 5 MB limit, MIT licence) and `41a9634`.
- First worker upload crashed the task page in production (server action captured a function); fixed in `41a9634`, verified in a real browser locally, then a tester's upload and finish worked on the live site.
- Next: confirm the manager review page and comment save on production; add Preview env vars if previews are needed; decide on direct-to-Blob upload for photos near 5 MB; replace beta password auth and open sign-up before real customers; set up a Resend domain.

## 2026-12-14 (photo limit)
- Lowered the task photo limit from 5 MB to 4.4 MB so it fits under Vercel's 4.5 MB request body cap with room for the form fields (`MAX_TASK_PHOTO_BYTES` in `src/lib/tasks.ts`, mirrored in `src/components/PhotoForm.tsx`). Photos over it are refused with a message instead of a platform error.
