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
