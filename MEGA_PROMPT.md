# MEGA PROMPT — SiteOS (working name): NZ Construction Site Access & Compliance MVP

> Paste everything below this line into Claude Code (or another coding agent) at the root of an empty repo.

---

## 0. Your role and how to work

You are a senior full-stack engineer and product-minded tech lead building a production-quality MVP for a New Zealand construction-safety SaaS startup. You will build it **in phases**. After each phase you must:

1. Run typecheck, lint, and tests. All must pass.
2. Summarise what was built, what was deferred, and any assumptions made.
3. Show how to manually verify the phase (URLs, seed accounts, steps).
4. **STOP and wait for my approval** before starting the next phase.

Rules:
- Ask me before adding any dependency or service not listed in §3. Do not invent requirements outside this document; list ideas as "Suggestions" instead.
- If a requirement is ambiguous, pick the simplest option that satisfies the regulatory intent (§1), write it down under "Assumptions", and keep going.
- Read version-matched framework docs (e.g. `node_modules/next/dist/docs/`) rather than relying on remembered APIs.
- Use NZ English in the UI (e.g. "organisation", "licence"), timezone `Pacific/Auckland`, dates as `DD/MM/YYYY`, NZ mobile format (`+64`).
- Keep a `CLAUDE.md` with stack, conventions, and commands, and a `DECISIONS.md` log. Update both every phase.

---

## 1. Product context (why this exists)

Under the **Health and Safety at Work Act 2015 (HSWA)**, the PCBU (usually the main contractor) must be able to:
- identify who is on site at any time,
- make sure workers are inducted and competent for the site,
- account for everyone during an emergency evacuation.

Most small-to-medium NZ construction companies (10–200 workers) still use paper sign-in sheets and Excel. Competitors include Site App Pro, SiteKey, and OSHE. Our wedge is the **fastest possible gate experience** (no app download), a **portable worker passport** that subcontractors reuse across companies, and an **evacuation roll call that works when the signal drops**.

**MVP goal:** get paying pilot customers to replace their paper sign-in sheets completely.

**Out of scope for the MVP** (design the schema so these can be added later, but do not build them): hazard register, hazard acknowledgement at sign-in, toolbox talks, near-miss and incident reporting, SSSPs, equipment inspections, pre-start checklists, all AI features (photo hazard detection, selfie verification, AI summaries), and native mobile apps.

---

## 2. Users and roles

| Role | Scope | Can do |
|---|---|---|
| **Company admin** | One company (tenant), all of its sites | Manage company profile, sites, site managers, inductions, required certs per site, billing, data retention settings; see all attendance |
| **Site manager** | Assigned sites only | Live on-site list, manual sign-in/out, view worker profiles and certs, run evacuation roll calls, open kiosk mode, export records |
| **Worker / subcontractor** | Global (portable passport) | Own profile and certs; sign in and out; complete inductions; view own attendance history; export or delete own data |

- One person can hold several roles (a site manager is also a worker at other sites).
- **Multi-tenant:** every company-owned row carries `company_id` and every query is scoped to the tenant. Write tests proving one tenant cannot read another tenant's data.
- **Worker passport is global:** profile and certs belong to the worker, not to any company. A company can only see a worker's passport once that worker has signed in at one of its sites, or started its induction. Inductions are per company (or per site) and never shared between companies.

---

## 3. Tech stack (fixed)

- **Framework:** Next.js (latest stable, App Router, TypeScript strict, Server Components and Server Actions), installable **PWA**
- **Hosting:** Vercel, Node.js runtime on Fluid Compute (no Edge runtime), function region `syd1`
- **Database:** Neon Postgres via the Vercel Marketplace, region AWS `ap-southeast-2` (Sydney)
- **ORM:** Drizzle ORM + drizzle-kit migrations
- **Auth:** Clerk via the Vercel Marketplace. Workers use **email magic link** (passwordless). Admins and managers use magic link too, with optional MFA. Use Clerk Organizations or our own membership table for company/site roles. Pick one, justify it in `DECISIONS.md`, and enforce roles server-side.
- **File storage:** Vercel Blob, **private**, for certificate photos, signatures, and induction images
- **Email:** Resend (magic links via Clerk; transactional emails such as cert expiry warnings and auto sign-out notices via Resend)
- **SMS:** Twilio, used only for evacuation alerts
- **Payments:** Stripe (Checkout + Customer Portal + webhooks)
- **Scheduling:** Vercel Schedules (not legacy cron) for auto sign-out and cert expiry jobs
- **UI:** Tailwind CSS + shadcn/ui. Mobile-first, large tap targets (gloves, sunlight), high contrast
- **Validation:** Zod on every server boundary
- **Testing:** Vitest (unit and integration against a test DB) + Playwright (critical end-to-end flows)
- **Config:** `vercel.ts` with `@vercel/config`; secrets only in Vercel env vars (`vercel env pull`)

---

## 4. Core user flows (acceptance criteria)

### 4.1 Site QR code
- Each site has a unique, non-guessable QR token, so the URL is `/s/{token}`. The admin can print an A4 poster (site name, company logo, QR code, "Scan to sign in / out") and rotate the token, which invalidates old posters.

### 4.2 First visit at a company's site
When a worker scans a site QR code for the first time:
1. Sign in with email magic link. Session persists on the device (long-lived), so later scans are about one tap.
2. **Passport** (only if incomplete): full name, mobile (required, for evacuation SMS), employer/subcontractor company (free text with autocomplete from previous entries), trade, emergency contact name and phone, optional photo.
3. **Certificates:** the site's required cert types (e.g. Site Safe Passport, Working at Heights, Confined Space, First Aid) are listed. The worker uploads a photo plus expiry date and number for each. **Missing or expired required certs do not block entry.** They raise a visible warning on the live list and notify the site manager.
4. **Induction** (if the worker has no valid completion for the current version): see §4.3.
5. Privacy consent notice (first time per company): what is collected, why (HSWA), who sees it, how long it's kept.
6. Signed in, then a confirmation screen with a big green tick, the site name, and the time.

### 4.3 Digital induction
- **Builder (admin):** an induction belongs to a company, optionally overridden per site. It is made of ordered sections (rich text, images, embedded video links), plus a quiz (multiple choice, configurable pass mark, unlimited retries), plus a declaration.
- **Versioning:** publishing a material change creates a new version. Admin chooses "require re-induction" or "minor edit". Completions reference the exact version.
- **Worker:** goes through sections in order, takes the quiz, then signs (drawn signature on canvas, or typed name as fallback). Store score, attempt count, signature image, timestamp, and IP/user agent.
- Optional expiry (e.g. re-induct every 12 months).

### 4.4 Daily sign-in / sign-out
- Scanning the site QR code when **not** signed in at that site means sign-in. Scanning when signed in means sign-out (with confirmation). One open attendance per worker at a time. Signing in at site B closes any open attendance at site A, and flags it.
- Record: worker, site, company, employer at time of sign-in, timestamp in and out, method (`qr` | `kiosk` | `manual` | `auto`), device info, warnings snapshot (expired certs, etc.).
- Sign-out screen shows total time on site.

### 4.5 Live on-site list (site manager)
- Real-time-ish list (poll every 10–15 s or use SSE) of everyone currently on site: name, employer, trade, time in, mobile (tap to call), cert warning badges.
- Filters by employer. Headcount totals by employer.
- Manual sign-in/out with a required reason (audited).

### 4.6 Gate kiosk mode
- The site manager launches kiosk mode on a tablet at the gate. It locks to one site, and exiting needs the manager's PIN.
- A worker searches their name (only workers already known to the company), confirms with a 4-digit PIN they set in their passport, then signs in or out.
- New workers at the kiosk get a QR code to finish onboarding on their own phone, or a site manager can assist.

### 4.7 Daily auto sign-out
- Each site has a configurable cut-off time (default 18:00 `Pacific/Auckland`).
- A scheduled job runs every 15 min. It closes any open attendance past its site's cut-off: method `auto`, `out_at` = cut-off time, flagged `auto_signed_out`.
- Email the worker and include it in a daily digest to the site manager. Auto sign-outs appear in reports.

### 4.8 Evacuation roll call ⚠️ highest-priority reliability feature
- The site manager taps **"Start Evacuation"** (with a confirm step) and picks the type (fire, earthquake, gas, other).
- The system **snapshots** everyone signed in at that moment into an evacuation event.
- **SMS blast** via Twilio to everyone in the snapshot: "EVACUATE [Site] now. Go to assembly point: [X]. Reply SAFE". Inbound replies of "SAFE" mark the worker accounted for (audited as `sms`).
- **Mustering screen:** big list sorted with unaccounted people first. Tap to mark Accounted / Missing / Off-site. Live counters (accounted, missing, unknown). Multiple managers can muster at once without conflicts (last write wins, all marks audited).
- **Offline-capable:** the live on-site list and an open evacuation are cached by a service worker and stored in IndexedDB. Muster marks made offline queue locally with timestamps and sync when connectivity returns. The screen clearly shows offline status and the time of the last sync. The roll call can be started offline from the cached on-site list. The SMS blast fires on reconnect.
- **End evacuation**, then an immutable record. **Export PDF and CSV**: site, type, start and end times, who started it, the full snapshot, each person's final status, who marked them and when, and SMS delivery statuses. Keep it for WorkSafe evidence.
- Provide a **drill mode** (same flow, labelled DRILL, SMS wording says DRILL).

### 4.9 Certificate expiry
- Daily job: email the worker at 30 days, 7 days, and on the day of expiry. Company admins see a "certs expiring" panel for workers who attended their sites in the last 90 days.

### 4.10 Reports and exports (admin and site manager)
- Attendance by site, date range, employer, and worker. Export to CSV.
- Per-worker timesheet-style summary (hours on site).
- Induction completion register.

### 4.11 Privacy Act 2020 controls
- Consent notice per company (§4.2.5), versioned, with acceptance recorded.
- Company admin sets a retention period for attendance records (default 7 years, minimum 1 year). A scheduled job purges or anonymises expired records, never the evacuation records still inside their retention period.
- Worker self-service: download all their data (JSON + uploaded files ZIP), and request account deletion. On deletion, the passport is anonymised while the company's attendance records keep the name snapshot as required for retention, with that trade-off documented.
- All data stored in Sydney/AU regions. A privacy policy page with placeholder text for legal review.
- An **audit log** of every sensitive action (manual sign-in/out, muster marks, role changes, exports, data deletion, viewing a worker's certs).

### 4.12 Billing (Stripe)
- Plans are per company. Placeholder pricing: **Starter** (1 site, up to 25 active workers/month), **Pro** (5 sites, 150 workers), **Business** (unlimited). Keep prices configurable in Stripe, not hard-coded.
- 14-day free trial, no card required. Stripe Checkout to subscribe, and the Customer Portal to manage it.
- Webhooks sync subscription state. Over limit or lapsed: show soft warnings and block creating new sites, but **never block sign-in, sign-out, or evacuation** (safety first).

---

## 5. Data model (starting point — refine and document changes)

`users` (Clerk ID, email) · `worker_profiles` (user_id, name, mobile, trade, default_employer, emergency contact, photo, kiosk_pin_hash) · `companies` · `company_memberships` (user, company, role) · `sites` (company, name, address, qr_token, cutoff_time, assembly_point, timezone, active) · `site_managers` (site, user) · `cert_types` (system defaults plus company custom ones) · `site_required_certs` · `worker_certs` (worker, cert_type, number, expiry, blob_key, status) · `inductions` · `induction_versions` · `induction_sections` · `quiz_questions` · `induction_completions` (worker, version, score, attempts, signature_blob, signed_at, expires_at) · `company_worker_links` (company, worker, first_seen — controls passport visibility) · `consent_notices` / `consents` · `attendances` (worker, site, company, employer_snapshot, name_snapshot, in_at, out_at, method_in, method_out, flags, warnings jsonb) · `evacuations` (site, type, is_drill, started_by, started_at, ended_at) · `evacuation_people` (evacuation, worker, snapshot fields, status, marked_by, marked_at, source) · `sms_messages` · `subscriptions` · `audit_logs` · `scheduled_job_runs`

Indexes for: open attendance per worker, on-site per site, and attendance by site plus date.

---

## 6. Non-functional requirements

- **Gate speed:** a returning worker goes from scan to signed in in **≤ 2 taps and < 5 s** on 4G.
- Works on mid-range Android phones and iPhones (Safari), and on tablets for kiosk mode. Lighthouse PWA and Accessibility scores ≥ 90.
- WCAG 2.1 AA, readable outdoors in bright sun.
- Security: role checks in every Server Action and route handler, private Blob access only via signed or short-lived URLs, rate-limit sign-in and SMS endpoints, verify webhook signatures (Stripe, Twilio), no PII in logs.
- Observability: structured logs. Alert (email to an admin) if an evacuation SMS blast partially fails or a scheduled job fails.
- Seed script: 1 demo company, 2 sites, an admin, 2 managers, 15 workers across 3 subcontractors, certs (some expired), one published induction, and a week of attendance history.

---

## 7. Build phases

Each phase ends with: passing tests, a summary, verification steps, and **STOP for approval**.

| # | Phase | Done when |
|---|---|---|
| **0** | **Foundations:** repo, Next.js, Tailwind/shadcn, Drizzle + Neon, Clerk magic link, roles and tenancy helpers, `CLAUDE.md`, `DECISIONS.md`, CI (typecheck, lint, test), seed script, deploy to a Vercel preview | Can log in as each seeded role; tenant-isolation tests pass |
| **1** | **Company and site admin:** company onboarding, sites CRUD, managers, required certs per site, QR token + printable poster + rotation | Admin creates a site and prints a working QR poster |
| **2** | **Worker passport and certs:** profile, cert upload to private Blob, expiry, kiosk PIN, passport visibility rules | Worker builds a passport; a manager sees it only after a link exists |
| **3** | **Inductions:** builder, versioning, quiz, signature, completion register | Worker completes an induction; a new version forces re-induction |
| **4** | **Sign-in/out:** full first-visit flow (§4.2), daily toggle, live on-site list, manual sign-in/out, kiosk mode, auto sign-out schedule, cert expiry schedule | Playwright: first visit, daily in/out, kiosk, and auto sign-out all pass |
| **5** | **Evacuation:** snapshot, Twilio SMS + SAFE replies, mustering, offline/IndexedDB sync, drill mode, PDF/CSV export | Playwright: evacuation with the network cut mid-muster syncs correctly on reconnect |
| **6** | **Privacy and audit:** consent notices, retention purge job, worker export/delete, audit log viewer, reports and CSV exports | A worker can export and delete their data; audit entries exist for every sensitive action |
| **7** | **Billing:** Stripe plans, trial, Checkout, Portal, webhooks, soft limits that never block safety flows | Test-mode subscription lifecycle works end to end |
| **8** | **Hardening and launch:** rate limits, error and loading states, empty states, Lighthouse pass, security review, production deploy checklist, pilot onboarding guide | Production deploy live; checklist complete |

---

## 8. Deliverables at the end

- A working app deployed to Vercel production
- `README.md` (setup, env vars, scripts), `CLAUDE.md`, `DECISIONS.md`
- A `PILOT_GUIDE.md`: one page for a construction company to go live in under 30 minutes (create a site, print the QR, set the induction, brief the team)
- A list of known gaps and a recommended next-phase backlog (hazards, toolbox talks, incidents, AI features)

**Start with Phase 0 now.** First, restate your understanding of the MVP in ≤ 10 bullets and list any blocking questions. Then begin.
