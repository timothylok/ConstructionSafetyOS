# SiteOS

QR site sign-in, digital inductions and an evacuation roll call for NZ construction sites. Scope and phases: `MEGA_PROMPT.md`. Decisions: `DECISIONS.md`. Open items: `HANDOFF.md`.

## Run it locally

```
npm install
npm run db:seed      # optional demo data (embedded Postgres in .data/pglite)
npm run dev          # http://localhost:3000
```

No accounts needed locally. Magic-link emails and evacuation texts print to the server console. Sign in as `admin@demo.test` after seeding.

## Scripts

| Command | What it does |
|---|---|
| `npm test` | Unit and integration tests (Vitest, in-memory Postgres with the real migrations) |
| `npm run e2e` | Browser tests (Playwright; builds and starts the app on port 3210) |
| `npm run typecheck` / `npm run lint` | Static checks |
| `npm run db:generate` | New migration after editing `src/db/schema.ts` |
| `npm run db:seed` | Demo company, 2 sites, 15 workers, a week of attendance |

## Layout

- `src/lib/` business logic (access/tenancy, auth, attendance, evacuation, inductions, billing, privacy, jobs). Pages and API routes are thin wrappers.
- `src/app/s/[token]` worker QR flow · `src/app/admin` company admin · `src/app/manage` site managers · `src/app/api` JSON, exports, webhooks, scheduled jobs.
- `drizzle/` SQL migrations.

Environment variables: see `.env.example`.
