# HANDOFF

Built unattended on 2026-12-01 (NZ). Everything is on GitHub `main`: https://github.com/timothylok/ConstructionSafetyOS

## Progress

| Phase | Area | State |
|---|---|---|
| 0 | Foundations: Next 16, Drizzle + migrations, magic-link auth, tenancy, CI workflow, seed | Done |
| 1 | Company/site admin, QR poster, QR rotation, required certs, site managers | Done |
| 2 | Worker passport, cert upload, kiosk PIN, passport visibility rules | Done |
| 3 | Inductions: builder, versioning, quiz, signature, completion register | Done |
| 4 | Sign-in/out, live list, manual sign-in/out, gate kiosk, auto sign-out, cert expiry emails | Done |
| 5 | Evacuation: snapshot, SMS + SAFE replies, mustering, offline queue, drill mode, PDF/CSV | Done |
| 6 | Privacy notice, retention purge, data export/delete, audit log, reports + CSV | Done |
| 7 | Billing: plans, trial, Stripe checkout/portal/webhook, soft limits | Done (code + tests; no live Stripe) |
| 8 | Hardening: security headers, rate limits, error/empty states, seed, README, PILOT_GUIDE | Done, except items below |

## Test results (final run)

- `npm test`: 69 passed, 9 files (tenant isolation, auth, passport/certs, inductions, attendance + NZ time zones, evacuation incl. offline replay, kiosk, privacy/retention/reports/audit, billing).
- `npm run e2e`: 4 passed. The main flow runs a real browser: admin creates company and site, a worker scans the QR code and registers and signs in, the manager sees them live, runs an evacuation, **cuts the network mid-muster**, regains it and the offline mark reaches the server, exports CSV and PDF, the worker signs out, and a worker is refused manager screens and APIs.
- `npm run typecheck`, `npm run lint`, `next build`: clean.
- Pushed commits are green. CI workflow (`.github/workflows/ci.yml`) is in the repo but unverified on GitHub (I could not see Actions runs).

## Not verified / known gaps

- **Nothing has touched a real service.** No Clerk, Neon, Resend, Twilio, Stripe or Vercel. Emails and SMS are captured locally. Stripe REST calls, Twilio sending/signature on live traffic, and Resend are written to the documented APIs but untested against them.
- **Not deployed.** No Vercel preview exists, so `vercel.json` schedules and the Sydney region setting are unverified.
- **Cert photos are on local disk** (`.data/uploads`). That does not persist on Vercel. Must move to Vercel Blob (private) before production.
- **Lighthouse (PWA, accessibility >= 90) not measured.** The PWA manifest has no icons yet.
- **No strict CSP**, in-memory rate limits only (per instance), no 2FA option for admins, no Twilio delivery-status webhook (SMS shows "sent", not "delivered").
- Hazards, toolbox talks, incidents and AI features are out of scope per the spec (schema leaves room).

## Decisions for you

1. **Auth: keep my own magic link, or move to Clerk?** Spec said Clerk. I built our own (no credentials available). It works and is tested; Clerk adds MFA and hosted UI but a vendor dependency. Roles live in our tables either way.
2. **Provision the real services** (Neon Sydney, Resend + sending domain, Twilio NZ number, Stripe products/prices, Vercel Blob) and give me the env vars, or tell me to do it via the Vercel Marketplace.
3. **Names and prices.** "SiteOS" is a placeholder. Plan limits (1/25, 5/150, unlimited) and Stripe prices are placeholders.
4. **Scheduled jobs:** I used path targets with `CRON_SECRET` (see DECISIONS.md). OK, or switch to private function targets after first deploy?
5. **Privacy notice text** is placeholder copy and needs legal review (Privacy Act 2020 / HSWA wording).
6. **Retention default 7 years** and **auto sign-out 18:00**: confirm.
7. **Kiosk PIN** is the 4-digit PIN workers set; managers need their own PIN in their passport to exit kiosk mode. Is 4 digits acceptable?
8. **GitHub:** `gh` auth is invalid on this machine (`gh auth login -h github.com`); plain `git push` worked.

## Suggested next steps

1. Answer the decisions above, provision services, deploy a Vercel preview, and run the Playwright flow against it.
2. Swap `src/lib/storage.ts` to Vercel Blob; add PWA icons; run Lighthouse.
3. Pilot with one real site: follow `PILOT_GUIDE.md`.
4. Next modules from the original plan: hazard acknowledgement at sign-in, toolbox talks, near-miss/incident reporting, then AI features.

## How to run it

See `README.md`. `npm install && npm run db:seed && npm run dev`, then sign in as `admin@demo.test` (link prints to the server console).
