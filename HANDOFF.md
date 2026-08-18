# Handoff

This file is meant to make the next increment executable from the repo alone
— no tribal knowledge required. If you're picking this up cold, read this
file, then `docs/ARCHITECTURE.md` and `docs/GOVERNANCE.md`.

## Documents delivered this pass

`README.md`, `docs/USER_GUIDE.md`, `docs/ADMIN_GUIDE.md`,
`docs/CHIEF_OF_OPERATIONS.md`, `docs/GOVERNANCE.md` (updated),
`docs/ARCHITECTURE.md` (updated), `docs/THREAT_MODEL.md` (updated),
`docs/DEPLOYMENT.md`, `docs/INTEGRATIONS.md`, `docs/TEST_EVIDENCE.md`,
`docs/IMPLEMENTATION_REPORT.md` (rewritten), `HANDOFF.md` (this file).

## Status against the build directive

| Directive requirement | Status |
|---|---|
| 5 specialist agents preserved, CASA gate on every external action | Done (verified) |
| Chief of Operations as 6th agent / default operator | Done — `server/src/orchestrator/chief.ts`; default UI entry point |
| Chief never self-approves, modifies policy, expands capability, bypasses CASA | Done — `SELF_APPROVAL_FORBIDDEN` guard, tested; Chief drives the same pipeline, holds no approve/policy path |
| Four-area UX: Home / Chief thread / Approvals / Activity | Done — `client/src/*`; render inspected |
| Onboarding collects only the directive's listed fields, with recommended defaults | Done — `client/src/Onboarding.tsx` (5 steps), defaults from `GET /api/settings` |
| Orchestration lifecycle (15 steps), no external action outside it | Done — verified via flow tests + live smoke |
| ProposedAction contract fields | Present in `shared/src/contracts.ts` (frozen) |
| Governance behavior (ALLOW/REVIEW/HALT examples) | Done — 1.1.0 rule pack enforced, each rule tested |
| Capability security (deny-by-default, tenant-scoped, allowlisted) | Done — extended to SMS adapter; tenant isolation tested |
| Failure handling / retry policy | Done — max-2 transient retry, `RETRY_SCHEDULED`; declined/blocked never retried |
| Data model (reuse existing equivalents, no duplicates) | Done — mapped in `docs/ARCHITECTURE.md` |
| Roles (operator/approver/admin/auditor) | Done — enforced on new routes (approver-only decide, operator read, admin settings) |
| 18 daily operating flows | Core flows verified (review/estimate/missed-call/negative-review/confirm/opt-out/emergency/billing/support/lead + approve/decline/edit/expire/duplicate/cross-tenant/ledger-tamper); reschedule + integration-outage are partial — see limitations |
| Testing requirements (directive's full list) | 76/76 tests pass; per-category mapping in `docs/TEST_EVIDENCE.md`; frontend automated tests are a known gap |
| Production requirements (auth, rate limiting, validation, secrets, health/readiness, backup docs, etc.) | Done — `/api/health` + `/api/ready`, fail-closed start, backup docs in `docs/DEPLOYMENT.md` |
| 12 deliverable documents | Delivered |
| Definition of done (full checklist) | Met except two disclosed backlog items — see `docs/IMPLEMENTATION_REPORT.md` verdict |

## Architecture summary

Two data-flow paths share one gate. The pre-existing direct path (trigger →
route → CASA → draft → CASA → approve → execute → ledger) is unchanged. The
new orchestrated path lets a user state a plain-language objective to the
Chief of Operations, which parses it deterministically into a bounded work
plan (≤10 `WorkItem`s), drives each item through the *same* route/draft/CASA/
execute pipeline per specialist, and reports outcomes back conversationally.
Full detail: `docs/ARCHITECTURE.md`.

## Major decisions

- **Contract-first freeze** — `shared/src/contracts.ts` extended additively
  and frozen before parallel backend/frontend work started; both sides
  build to the same shapes without runtime coordination.
- **Hub-and-spoke via the existing pipeline** — the Chief is a coordination
  layer on top of the pipeline every specialist already used directly, not
  a parallel execution engine.
- **Context-gated rules** — the casa-trades-1.1.0 pack (7 rules) activates
  only when the orchestrator supplies an optional `context` block; every
  legacy caller that doesn't supply one is unaffected, so the existing
  30-server-test baseline needed no changes.
- **Template registry concept** — approved message templates (e.g.
  appointment confirmation, review request) are what let a plan-generated
  action qualify for ALLOW; anything without a matching `templateId` is
  treated as custom and forced to REVIEW (R-TMPL-001). Automation toggles
  per template type (R-AUTO-001) let an owner turn off auto-send for a
  template category without banning it outright.
- **Mock SMS, honest production gap** — SMS works fully in mock mode
  (deterministic `mock_sms` success) and is explicitly `BLOCKED
  INTEGRATION_NOT_CONFIGURED` in production rather than silently degrading
  or faking success. See `docs/INTEGRATIONS.md`.

## Invariants (do not weaken these)

- No external action bypasses CASA.
- No agent — including the Chief — approves its own action.
- No approval survives a payload change (hash mismatch invalidates).
- No approval survives its TTL (expiry invalidates, `APPROVAL_EXPIRED`).
- No failure disappears — every failure has a plain-language reason and a
  ledger entry.
- No ledger history is rewritten.
- No production system silently falls back to mock (SMS in production
  reports `BLOCKED`, it does not simulate success).
- Legacy (non-orchestrated) call paths are unaffected by new rules —
  context is opt-in and orchestrator-only.

## Integrations

| Integration | Status |
|---|---|
| Airtable | Real, create-record only, fixed destination |
| Gmail | Real, draft-only (no send method exists in the adapter) |
| SMS | Mock/dev only; production is intentionally blocked pending a provider |
| Anthropic (model) | Real with `ANTHROPIC_API_KEY`; deterministic mock without |

Full setup steps: `docs/INTEGRATIONS.md`.

## Environment

See `.env.example` for the full list. Minimum for a live (non-mock)
deployment: `TW_ENV=production`, `TW_AUTH_TOKENS`, `ANTHROPIC_API_KEY`, plus
whichever adapter credentials you're using (Airtable and/or Gmail).
`TW_APPROVAL_TTL_HOURS` controls approval expiry (default 24h) and is listed in
`render.yaml`.

## Setup / test / deploy commands

```bash
# Setup (mock mode, no credentials)
npm install
npm run build
npm start                       # http://localhost:8080

# Test
npm test                        # server + mcp
npm run typecheck               # server + shared + mcp
npx tsc --noEmit                # (in client/) frontend typecheck

# Deploy
# push to the branch Render watches; render.yaml drives build/start;
# set secrets (sync:false vars) in the Render dashboard first
```

## Demo flow script

1. Start in mock mode (`npm start`), sign in as `dev-operator` (auto-active).
2. On Home, type: **"Send review requests to customers whose jobs completed
   today."** Watch the Chief pick up the seeded completed-job records and
   auto-send the (template + automation-on) review requests — no approval
   needed; they show up directly in Activity.
3. Switch to (or also sign in as) `dev-approver`. Type: **"Respond to the
   negative review, but let me approve it first."** Watch it land in
   Approvals instead of sending — open the card, confirm it shows what will
   happen / who receives it / why / the exact reply text / what happens if
   declined, then approve (or edit-and-resubmit) it.
4. Check Activity for both outcomes side by side, and (as `dev-admin` or
   `dev-auditor`) expand "Technical details" on one entry to see the
   decision ID, gate, and policy version underneath.

## Limitations

- Pending-approval and work-item state is in-memory/file-snapshot per
  instance — a restart drops in-flight state (re-runnable from the user's
  original request) but never executed history (the ledger persists).
- SMS provider is backlog — see Next action.
- Single-instance ledger; horizontal scaling needs a Postgres migration
  (interface is already swappable).
- Client (frontend) automated test suite is absent; `tsc --noEmit` is the
  frontend's current verification gate.

## Security boundaries

Unchanged from the prior build and re-verified, not re-architected: secrets
never leave the backend (env-only), the browser never talks to a provider
directly, the CASA gate is server-computed and cannot be lowered by model
output, approvals bind to an exact payload hash, and the ledger is
append-only and hash-chained. The orchestrator adds a coordination layer
entirely inside the existing backend trust boundary — it introduces no new
secret surface and no new bypass path. Full detail: `docs/THREAT_MODEL.md`.

## Backlog

- Real SMS provider adapter (Twilio recommended)
- Background scheduler for timed work (review-request delay,
  follow-up-days) that doesn't require a user message to trigger —
  currently, time-based follow-ups are only evaluated when the Chief is
  asked
- Postgres migration for ledger + working state (multi-instance readiness)
- KMS-backed secret storage for refresh tokens (currently platform env
  only)
- Client-side automated test suite

## Exact next increment (recommended)

**Real SMS provider adapter + background scheduler for timed follow-ups.**
Rationale: these are the two gaps that block the product from running truly
unattended — without a real SMS provider, the SMS channel (quiet hours,
frequency, consent rules already specified and gated) has nothing to
dispatch to; without a scheduler, "follow up after 3 days" or "send a review
request 24 hours after completion" only fires if a user happens to ask the
Chief at the right moment, rather than on its own schedule. Both are
additive — they slot into the existing adapter registry and orchestrator
without changing the frozen contracts or the governance model.
