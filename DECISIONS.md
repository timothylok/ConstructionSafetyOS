# Decisions

## 2026-12-01 — Phase 0

- **Local-first infrastructure.** No Clerk, Neon, Resend, Twilio, Stripe or Vercel accounts were provisioned (no credentials available during the unattended build). Each integration sits behind a small module that uses the real service when its env var is set and a local stand-in otherwise.
- **Auth: own magic-link instead of Clerk.** `src/lib/auth.ts` issues single-use, 15-minute, hashed tokens and a 30-day signed session cookie (jose, HS256). Emails go through `src/lib/email.ts` (Resend when `RESEND_API_KEY` is set; console in dev). The verify page needs a button press so email scanners cannot burn the link. Swapping to Clerk later means replacing `auth.ts` and `session.ts`; roles live in our own tables regardless.
- **Roles in our tables, not Clerk Organizations.** `company_memberships` (admin | site_manager) plus `site_managers` (site assignments). Enforced server-side in `src/lib/access.ts`.
- **Database: Drizzle + Postgres, PGlite locally.** With `DATABASE_URL` set the app uses Neon (serverless driver); without it, an embedded Postgres (PGlite) stores data in `.data/pglite`. Tests use in-memory PGlite with the real migrations.
- **npm, not pnpm.** pnpm is not installed on the build machine.
- **One open attendance per worker, enforced by a partial unique index.** Signing in at a second site closes the first.
- **`@types/node` pinned to 22** to satisfy Vitest 5 peer deps.
- **`cacheComponents` / `partialPrefetching` turned off** (the scaffold enabled them). Every screen is per-user and request-time (cookies, DB), so the Suspense-everywhere model would add ceremony without benefit.

## 2026-12-01 — Phases 1-8

- **Scheduled jobs use `vercel.json` path targets guarded by `CRON_SECRET`**, not private function targets. Function targets need exact build-output paths that cannot be checked without deploying. Endpoints return 503 when the secret is unset and 401 without it. Auto sign-out closes at the site cut-off time (not run time), so a late run still records the right time. Switch to function targets after the first Vercel deploy if preferred.
- **Cert uploads are stored on local disk (`.data/uploads`)**, served through an authorised route. Vercel Blob (private) is the intended production store but needs a provisioned store. Local disk does not persist on Vercel, so this must be swapped before production (`src/lib/storage.ts`).
- **Evacuation offline cache uses `localStorage`** (a small JSON queue) rather than IndexedDB, plus a service worker for page shells. Replay is ordered and idempotent; stale marks lose to newer ones by timestamp. An offline-started evacuation snapshots who was on site at the button-press time.
- **Privacy notice comes before the passport** on first visit and creates the company link, so a company never sees a worker's passport before consent.
- **Soft billing limits.** Trials get Pro limits. Lapsed or over-limit only blocks creating new sites; tests prove sign-in, sign-out and evacuation still work when lapsed.
- **Stripe via REST with signature verification, no SDK.** Prices come from `STRIPE_PRICE_*` env vars.
- **Account deletion keeps the attendance name snapshot** (the operator's record-keeping duty) and anonymises everything else. Company admins must hand over admin rights first.
- **Rate limiting is in memory per instance** (login, kiosk PIN). Replace with a shared store if scaled out.
- **No strict CSP yet.** Basic security headers are set; a nonce-based CSP is a follow-up.
- **Tests:** unit and integration tests run against real migrations on in-memory Postgres (PGlite). Playwright covers the full worker, manager and evacuation flow including cutting the network.

## 2026-12-13 — Beta testing sign-in

- **Email + password sign-in behind `AUTH_MODE=password`, for beta testing only, not production.** The spec says magic link for all users, but testers were not reliably receiving the emails (Resend test sender). With the flag set, `/login` shows Sign in / Create account, and the magic-link request and `/auth/verify` redirect to `/login`. With the flag empty, magic links work as before (the e2e suite pins `AUTH_MODE=magic_link`). The magic-link code is kept, not deleted, so reverting is one env var. Passwords are hashed with `scrypt` (no new dependency) in a nullable `users.password_hash`.
- **Known gaps, accepted for the beta:** anyone can set a password on an existing email that has none (including a manager an admin added by email), so a stranger who knows that email first could claim the account. There is no password reset. Do not enable `AUTH_MODE=password` in production; use admin-issued invites and reset before any real rollout.

## 2026-12-13 — Worker tasks (beta, outside the MEGA_PROMPT MVP scope)

- **Added at the user's request: managers assign one-off tasks to workers, who log before and after photos.** Not in `MEGA_PROMPT.md`; confirm it stays before the pilot. A task has one worker, a title and a description. Status is derived from timestamps (assigned, started, finished) in the `tasks` table, and each action is also written to `audit_logs`.
- **Managers add workers with a temporary password.** An email that already has an account is only linked to the company and its password is never changed, so a manager cannot take over an existing account (an admin's, for example). Workers cannot change the temporary password yet. It only works while `AUTH_MODE=password`.
- **Photos are required to start and to finish, and are limited to 5 MB (first 1 MB, raised at the user's request).** There is no compression (removed at the user's request): the form (`src/components/PhotoForm.tsx`) refuses a photo over 5 MB with a message, and the server rejects it too. `serverActions.bodySizeLimit` is 6 MB in `next.config.ts` (the default 1 MB would reject a photo). **Vercel Functions cap request bodies at 4.5 MB, so on Vercel a photo between about 4.4 and 5 MB is rejected by the platform before our code runs.** Fix when needed: upload straight from the browser to Blob with a server-issued client token.
- **Photos are served through `/api/files/[key]`**, now also allowed for the assigned worker and managers with access to the task's site. Storage was local disk at first; see the Blob entry below.
- **Manager review is view and comment only.** One comment per task, which can be overwritten (the audit log keeps each save's timestamp). There is no approve or send-back state.

## 2026-12-14 — Photo storage on Vercel Blob

- **`src/lib/storage.ts` uses a private Vercel Blob store when `BLOB_READ_WRITE_TOKEN` (or `BLOB_STORE_ID` with OIDC on Vercel) is set, and local disk (`.data/uploads`) otherwise.** One code path for certificate and task photos, keys unchanged, files still only served through the authorised route. `@vercel/blob` added because the fixed stack names Blob and the standard library cannot talk to it. No store is provisioned yet, so local development still writes to disk. Hobby limits (1 GB, 2,000 writes a month) are fine for the beta; Hobby is for non-commercial use, so move to Pro before customers.
