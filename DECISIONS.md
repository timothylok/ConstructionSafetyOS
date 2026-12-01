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
