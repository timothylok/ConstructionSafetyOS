# HANDOFF

_Last updated: 2026-12-01 (interim, build in progress). Final version is written at 09:00 on 2026-12-02._

## Status

| Phase | Area | State |
|---|---|---|
| 0 | Foundations (Next 16, Drizzle, PGlite/Neon, magic-link auth, tenancy, CI, seed) | Done, pushed |
| 1 | Company/site admin, QR poster + rotation, required certs | Done, pushed |
| 2 | Worker passport, certs, kiosk PIN, visibility rules | Logic + tests done; UI in progress |
| 3 | Inductions (builder logic, versioning, quiz, signature) | Logic + tests done; UI in progress |
| 4 | Sign-in/out, live list, manual, kiosk, auto sign-out | Logic + tests done; UI in progress |
| 5 | Evacuation (snapshot, SMS, SAFE replies, muster, CSV) | Logic + tests done; UI/offline/PDF in progress |
| 6 | Privacy, audit, reports | Not started |
| 7 | Billing (Stripe) | Not started |
| 8 | Hardening | Not started |

## Tests

`npm test`: 50 passing across 6 files (tenancy, auth, passport/certs, inductions, attendance/time zones, evacuation). `npm run typecheck`, `npm run lint` and `next build` are clean.

## Decisions for you

See `DECISIONS.md` for what was decided without you. Items that need you:

1. **GitHub login.** `gh` had an invalid token; plain `git push` worked, so pushes are going through.
2. **Real services.** Clerk, Neon, Resend, Twilio, Stripe and Vercel are not provisioned. Everything runs locally with stand-ins (see DECISIONS.md).
