# CLAUDE.md

Behavioural guidelines for this project (SiteOS, an NZ construction site access and compliance MVP). The product spec and build phases live in `MEGA_PROMPT.md`, which is the source of truth for scope.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

---

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them — don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.
- For exploratory questions ("what could we do about X?"), respond in 2–3 sentences with a recommendation and the main tradeoff. Don't implement until the user agrees.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked or what `MEGA_PROMPT.md` specifies for the current phase.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it — don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan before starting:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Each build phase in `MEGA_PROMPT.md` §7 has a "Done when" criterion. A phase is not done until typecheck, lint and tests pass and that criterion is met. Then stop for user approval before the next phase.

## 5. Safety & Security

**Never introduce vulnerabilities. Never take irreversible actions silently.**

Code safety:
- Never introduce SQL injection, command injection, XSS, path traversal, or hardcoded secrets.
- Validate only at system boundaries (user input, external APIs, webhooks). Trust internal code. Use Zod at every boundary.
- Never commit `.env`, credentials, or API keys. Warn the user if they try to.
- Every query on company-owned data must be scoped by `company_id`. Every Server Action and route handler must check the caller's role server-side.
- Never block sign-in, sign-out, or evacuation flows for billing or cert reasons (safety first).
- No PII (names, mobiles, emails) in logs.

Destructive action guard — pause and confirm before any action that is:
- Hard to reverse: `git reset --hard`, force-push, dropping tables, running destructive migrations, deleting files.
- Visible to others: pushing code, opening/closing PRs, sending messages, sending real SMS or email.
- Affecting shared state: CI/CD changes, Vercel project or env var changes, Neon branch changes, Stripe live-mode actions.

One user approval does not authorise the same action in all future contexts. Confirm each time unless the user has explicitly pre-authorised it in this file.

## 6. Dependency & File Discipline

**Don't add weight without a reason.**

- The fixed stack is in §10. Don't add a package outside it if the standard library or an existing dependency covers the need.
- When adding a dependency, name it and state why the existing stack doesn't cover it.
- Prefer editing existing files over creating new ones.
- Never create documentation files (`.md`, `README`) or test scaffolding unless explicitly asked. **Exception:** the files `MEGA_PROMPT.md` requires (`README.md`, `DECISIONS.md`, `PILOT_GUIDE.md`, `SESSIONS.md`) and the tests each phase requires count as explicitly requested.
- Don't create other planning or analysis documents — work from conversation context.

## 7. Git Discipline

**Commits are intentional. Branches are sacred.**

- Never commit unless the user explicitly asks.
- Never amend a published commit — create a new one instead.
- Never skip hooks (`--no-verify`) or bypass signing unless the user explicitly instructs it.
- Never force-push to `main`/`master` — warn the user if they request it.
- Commit messages: one line, imperative mood, explain *why* not *what*.

## 8. Response Style

**Terse and precise. No filler.**

- No emoji unless the user asks for them.
- No trailing summaries of what you just did — the user can read the diff. (Exception: the end-of-phase report `MEGA_PROMPT.md` §0 requires.)
- One sentence per update while working. Silent is not acceptable; verbose is.
- When referencing code, include `file_path:line_number` so the user can navigate directly.
- End-of-turn: one or two sentences — what changed and what's next. Nothing else.
- Use NZ English in UI copy ("organisation", "licence").

---

## 9. Project Memory

**Read memory first. Keep it current. Don't let it go stale.**

### Where memory lives

This project's memory folder is at:
```
C:\Users\timlo\.claude\projects\D--ai-construction-safety-os\memory\
```

The memory index is at:
```
C:\Users\timlo\.claude\projects\D--ai-construction-safety-os\memory\MEMORY.md
```

### When to read memory

When asked to assess, explain, or verify anything about this project — architecture, scheduling, data flow, phase status — **read the memory first**. Only go to source files if memory is silent or ambiguous.

### When to update memory

At the end of any session where significant changes were made, update memory when:
- Architecture changes
- A build phase (0–8) completes
- Scheduled jobs change (auto sign-out, cert expiry, retention purge)
- New canonical file locations are established
- Key decisions are made that aren't obvious from the code (also log them in `DECISIONS.md`)

### Project-specific session log

At the end of each session, manually append an entry to `D:\ai\construction-safety-os\SESSIONS.md`:

```
## YYYY-MM-DD
- What was done
- What changed
- What's next
```

No script — this is a manual step. There is no automation that writes entries.

### Source of truth hierarchy

```
Memory  >  MEGA_PROMPT.md (scope)  >  Source code  >  Generated artifacts (exports, reports, build output)
```

Never read generated artifacts (PDF/CSV exports, `.next/`, cached reports) for project context — they are human-readable outputs, not authoritative state.

---

## 10. Project-Specific Context

**Status:** Phases 0-8 built and tested (2026-12-01). No real external services provisioned yet. See `HANDOFF.md` for open decisions and known gaps.

### Product

A multi-tenant SaaS for NZ construction companies with 10–200 workers, replacing paper sign-in sheets. It supports the duties of the Health and Safety at Work Act 2015 (HSWA): knowing who is on site, making sure they're inducted, and accounting for everyone in an evacuation. MVP scope is sign-in core only. Hazards, toolbox talks, incidents and AI features are out of scope.

### Stack

- Next.js (latest stable, App Router, TypeScript strict), installable PWA
- Vercel, Node.js runtime on Fluid Compute (no Edge runtime), region `syd1`; config in `vercel.ts`
- Neon Postgres (AWS `ap-southeast-2`) + Drizzle ORM / drizzle-kit
- Clerk: email magic link for all users; roles enforced server-side
- Vercel Blob (private) for cert photos, signatures, induction images
- Resend (email), Twilio (evacuation SMS only), Stripe (billing)
- Vercel Schedules for scheduled jobs (not legacy `crons`)
- Tailwind CSS + shadcn/ui, Zod, Vitest, Playwright
- Timezone `Pacific/Auckland`, dates `DD/MM/YYYY`, mobiles `+64`

### Key files and entry points

Built. Business logic is in `src/lib/`; pages and API routes are thin wrappers.
- `MEGA_PROMPT.md` — product spec and phases (source of truth for scope)
- `DECISIONS.md` — decision log
- `SESSIONS.md` — session log
- `src/db/schema.ts` — Drizzle schema
- `src/app/s/[token]/` — site QR entry (sign-in/out toggle)
- `src/app/(manager)/` — live on-site list, kiosk, evacuation mustering
- `src/app/(admin)/` — company, sites, inductions, billing
- `src/app/api/webhooks/` — Stripe, Twilio inbound SMS

### Environment variables

Expected (confirm when provisioned; pull with `vercel env pull`):
- `DATABASE_URL` — Neon Postgres connection string
- `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` — auth
- `BLOB_READ_WRITE_TOKEN` — Vercel Blob (or OIDC)
- `RESEND_API_KEY` — transactional email
- `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` — evacuation SMS
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` — billing

### Architecture / data flow

- Worker scans a site QR code (`/s/{token}`) → magic link session (long-lived) → passport and certs check → induction if needed → consent → attendance row opened. Scanning again closes it.
- Worker passport (profile + certs) is global; a company sees it only via `company_worker_links`, created on first sign-in or induction start.
- Site managers see the live on-site list (polling or SSE) from open attendances.
- Evacuation: snapshot of open attendances → Twilio SMS blast → mustering marks (also "SAFE" SMS replies) → immutable record + PDF/CSV export. Live list and open evacuations are cached in a service worker + IndexedDB; offline marks sync on reconnect.
- Scheduled jobs: auto sign-out (every 15 min, per-site cut-off), cert expiry reminders (daily), retention purge (daily).
- Stripe webhooks sync subscription state; limits are soft and never block safety flows.

### Pre-authorised destructive actions

None.

---

## 11. Lessons Learned

Generalised patterns from past mistakes — apply these proactively.

| Lesson | Pattern | How to avoid |
|--------|---------|--------------|
| Memory before files | Inspected source before checking memory; found contradictory state | Always read memory first for context on established architecture |
| Stop hooks don't write entries | Assumed automation handled session log; log went stale | Manually add `SESSIONS.md` entries at the end of each session |
| Confirmation scope | User approved an action once; assumed blanket approval | Re-confirm destructive or shared-state actions each session unless pre-authorised in this file |
| Speculative error handling | Added validation for states that can't occur internally | Only validate at true system boundaries; trust internal invariants |
| Silent interpretation | Picked one of two interpretations and implemented without asking | Surface ambiguity before touching code |

---

**These guidelines are working if:** diffs contain fewer unnecessary changes, rewrites due to overcomplication decrease, and clarifying questions arrive before mistakes rather than after.
