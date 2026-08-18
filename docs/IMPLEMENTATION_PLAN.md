# Implementation Plan — Final Product v1

Companion to `docs/BUILD_DIRECTIVE.md`. This file FREEZES interfaces, ownership,
and rule IDs. Sub-agents implement exactly this; deviations require coordinator
sign-off and an edit to this file.

## Verified baseline (2026-07-17, Windows, node 24.16 / npm 11.13)

- `npm run build` ✓ (client tsc + vite, 32 modules)
- `npm run typecheck` ✓ (server, shared, mcp)
- `npm test` — server 3 files + mcp e2e (recorded in TEST_EVIDENCE.md at close)
- Server boots mock mode, `/api/health` `{ok, mode:"mock", env:"development"}`
- Fixed pre-existing Windows path bugs (`.pathname` → `fileURLToPath`) in
  `server/src/config.ts`, `server/src/app.ts`
- Existing routes: workforce/route|draft|approve|halt, integrations/airtable/log,
  integrations/gmail/draft, ledger/verify, ledger/:decisionId, health
- Existing rules: R-SAFETY-001/002, R-FIN-001, R-LEGAL-001, R-INJ-001,
  R-CONF-001, R-URG-001, R-ALLOW-001, R-EVID-001/002, R-LEAK-001/002,
  R-PUB-001, R-SMS-001, R-HASH-001, R-POL-001 (policy casa-trades-1.0.0)
- Existing adapters: airtable create-record, gmail draft-only, COPY; mock variants

## Ownership partition (no git worktrees — disjoint file ownership is the law)

| Owner | May write | Must not touch |
|---|---|---|
| Coordinator | shared/src/contracts.ts (FROZEN after initial write), docs/BUILD_DIRECTIVE.md, docs/IMPLEMENTATION_PLAN.md, integration fixes anywhere at merge | — |
| Agent A (backend) | server/src/**, server/test/**, .env.example, render.yaml | shared/, client/, mcp/, docs/, README |
| Agent B (frontend) | client/src/**, client/index.html | server/, shared/, mcp/, docs/, README |
| Agent C (docs) | docs/** except the two frozen docs, README.md, HANDOFF.md | all code |

No `npm install`. No new dependencies anywhere. Scoped verification only:
A: `npm run typecheck -w server`, `npm test -w server`. B: `npx tsc --noEmit` in
client/. Full-workspace verification is the coordinator's job at merge.

## Frozen API surface (all /api, existing auth/RBAC middleware)

| Route | Role | Body → Response |
|---|---|---|
| GET /api/ready | none | 200 `{ready:true}` / 503 (ledger dir writable + settings loadable) |
| POST /api/chief/message | operator+ (rate:model) | ChiefMessageRequest → ChiefMessageResponse |
| GET /api/chief/summary | operator+ | → ChiefSummary |
| GET /api/work | operator+ | → `{items: WorkItem[]}` |
| GET /api/work/:workItemId | operator+ | → `{item: WorkItem, approvals: ApprovalCardView[], activity: ActivityEntry[]}` |
| POST /api/work/:workItemId/stop | operator+ (rate:write) | `{reason?}` → `{stopped:true, item: WorkItem}` |
| GET /api/approvals | operator+ | → `{items: ApprovalCardView[]}` |
| POST /api/approvals/decide | approver+ (rate:write, idempotency) | ApprovalDecisionRequest → `{item: WorkItem\|null, result: IntegrationResult\|null, casa: CasaDecision\|null, declined?:true}` |
| GET /api/activity | operator+ | → `{items: ActivityEntry[]}` (ledger-derived, sanitized, no secrets) |
| GET /api/settings | operator+ | → TenantSettings |
| PUT /api/settings | admin (rate:write) | TenantSettings (partial ok) → TenantSettings |

Existing routes unchanged (back-compat + existing tests). Approve path inside
/approvals/decide = pipeline.approve → pipeline.execute with approver identity
from HTTP auth. Decline = ledger `APPROVAL_DECLINED` + work item → stopped (that
action) with plain-language outcome. Edit = pipeline.approve(editedPayload)
(re-hash + re-CASA per existing machinery) then execute only if the new hash was
approved.

## Frozen shared contract additions (coordinator writes; additive only)

- `ActionType` += `"SEND_SMS"`; `SmsPayload {kind:"sms", to, body ≤480}`;
  `ActionPayload` union += SmsPayload.
- `IntegrationResult.provider` += `"sms" | "mock_sms"`.
- `ActionProposal` += optional/defaulted: `purpose` (default ""),
  `originatingAgent` (AgentId|null), `workItemId` (string|null),
  `customerId` (string|null), `jobId` (string|null),
  `sensitivity` ("routine"|"sensitive", default "routine"),
  `templateId` (string|null), `expiresAt` (ISO string|null),
  `uncertaintyFlags` (string[], default []), `confidence` (number|null).
  Coordinating agent is always `chief_of_operations` on orchestrated work
  (carried on WorkItem, not duplicated per action).
- `ApprovalRecord.approvalDecision` += `"DECLINED"`.
- `LedgerEventType` += `WORK_ITEM_CREATED`, `WORK_ITEM_UPDATED`,
  `APPROVAL_DECLINED`, `APPROVAL_EXPIRED`, `RETRY_SCHEDULED`.
- New: `WorkItemStatus`, `WorkItem`, `ChiefMessageRequest`, `ChiefReply`,
  `ChiefMessageResponse`, `ChiefSummary`, `ActivityEntry`, `ApprovalCardView`,
  `TenantSettings` (with zod defaults), `ApprovalDecisionRequest` — exact shapes
  in shared/src/contracts.ts (source of truth).

## Frozen CASA rule pack (Agent A, engine.ts; policy version → casa-trades-1.1.0)

Rules receive an optional `context` block supplied by the orchestrator:
`{optedOut, withinQuietHours, recentContactCount, frequencyLimit, automationEnabledForTemplate, plannedOutboundCount}`.
Legacy callers pass no context → new rules do not fire (existing tests intact).
SEND_SMS and template actions are constructed ONLY by the orchestrator, which
ALWAYS supplies context — enforced by construction and by test.

| Rule | Trigger | Gate |
|---|---|---|
| R-CONSENT-001 | outbound sms/email to opted-out customer | HALT (prohibit) — CONTACT_AFTER_OPT_OUT |
| R-QUIET-001 | SEND_SMS outside quiet hours | REVIEW — QUIET_HOURS_ACTIVE |
| R-FREQ-001 | recentContactCount ≥ frequencyLimit | REVIEW — FREQUENCY_LIMIT_REACHED |
| R-TMPL-001 | outbound sms/email with `templateId:null` | REVIEW — CUSTOM_MESSAGE_REQUIRES_REVIEW |
| R-AUTO-001 | template action, owner automation toggle off | REVIEW — AUTOMATION_DISABLED_BY_OWNER |
| R-VOL-001 | plannedOutboundCount > 10 | REVIEW — HIGH_VOLUME_CAMPAIGN |
| R-EXP-001 | at execute: expiresAt passed | approval invalidated + APPROVAL_EXPIRED ledger event, PipelineError APPROVAL_INVALID |

ALLOW therefore requires: approved template + automation on + consented,
in-window, under-frequency recipient + no other rule fired. Default approval TTL
24h (`TW_APPROVAL_TTL_HOURS`), stamped on ActionProposal.expiresAt at build.

Self-approval hard guard: `pipeline.approve` throws `SELF_APPROVAL_FORBIDDEN` if
approver identity is `chief_of_operations` or any system actor; orchestrator has
no code path calling approve (test-asserted).

## Orchestrator (Agent A, server/src/orchestrator/)

- `chief.ts`: intent parser (deterministic patterns; frozen intents:
  estimate_followup, missed_calls, confirm_appointments, negative_review,
  new_leads, review_requests, web_lead_intake, reschedule, billing_dispute,
  support_request, opt_out, emergency_passthrough, status_query, unknown→one
  targeted question, never guess). Live mode MAY refine via model
  (Zod-validated ChiefPlan) but deterministic parser is authoritative fallback
  and the tested path.
- Plan → WorkItems (cap 10/plan → R-VOL-001 above cap) → per item: build trigger
  from store record → pipeline.route + pipeline.draft (specialist machinery,
  CASA both stages) → template flows attach template-built exact payloads with
  context → ALLOW actions auto-execute via pipeline.execute (actor
  `chief_of_operations`, system) → REVIEW → approval inbox; HALT → stopped +
  plain-language reason. Every transition ledgered (WORK_ITEM_* events carry no
  raw customer content — summaries only).
- Retries: transient adapter failures only (FAILED + retryable code), max 2,
  in-request, 250ms backoff, RETRY_SCHEDULED ledgered; never retries BLOCKED,
  declined, prohibited.
- Work items persisted per tenant: `work.{tenant}.json` under dataDir
  (snapshot-on-change; ledger remains the audit source of truth).

## Stores (Agent A, server/src/store/)

- `settings.ts`: TenantSettings CRUD, `settings.{tenant}.json`, zod-validated,
  defaults applied; secrets never in settings.
- `demo.ts`: seeded demo customers/jobs/estimates/appointments/missed-calls/
  leads/reviews (incl. one opted-out customer, one negative review, 3 open
  estimates ≥3 days, 2 unconfirmed appointments tomorrow, 2 completed jobs
  today, 2 missed calls this morning). Mock/dev ONLY:
  `if (CONFIG.isProduction) → empty store`, plainly labeled `[DEMO]`.
- SMS adapter in adapters.ts: mock mode → SUCCEEDED `mock_sms`; production →
  BLOCKED `INTEGRATION_NOT_CONFIGURED` (no fake provider; Twilio is backlog).

## Frontend (Agent B, client/src/)

Four areas: **Home** (greeting/status; "What needs to get done?" input;
suggestion chips from summary; today's work; needs-your-attention; recent
outcomes), **Chief thread** (conversation + structured work/action cards),
**Approvals** (cards answering the 9 directive questions; approve / edit &
resubmit / decline / stop workflow), **Activity** (outcome feed). Settings gear
→ onboarding wizard (first run when `onboardingComplete:false`) + settings +
Advanced (dev role switcher relocated here; technical-details visibility).
Statuses in plain words with high-contrast chips. Calm light professional theme
(slate/navy + one accent), inline styles + one <style> block for media queries;
mobile bottom-nav ≤720px; real buttons/labels/aria; keyboard focus visible.
Technical details = collapsed accordion (admin/auditor roles). No new deps.
client/src/api.ts extended to the frozen routes with mirrored TS types.

## Docs (Agent C)

README (customer value first), USER_GUIDE, ADMIN_GUIDE, CHIEF_OF_OPERATIONS,
DEPLOYMENT (incl. backup/recovery of dataDir), INTEGRATIONS (real vs mock,
honest SMS status), GOVERNANCE (rule table incl. 1.1.0 pack), ARCHITECTURE
(updated flow incl. orchestrator), THREAT_MODEL (updated), TEST_EVIDENCE
(structure; coordinator fills verified numbers), IMPLEMENTATION_REPORT
(structure; coordinator finalizes), HANDOFF.md (full directive checklist).
Facts must match this plan; mark anything unverified as `[to verify at merge]`.

## Merge criteria (coordinator)

1. `npm run typecheck` all workspaces ✓
2. `npm test` — all existing (30) + new (~30+) ✓, no weakened assertions
3. `npm run build` ✓
4. Boot mock; smoke: review-request flow auto-executes (template+automation on,
   mock_sms verified ids); negative-review flow lands REVIEW card; approve →
   executes; decline → stopped; opt-out customer → HALT with plain reason;
   emergency → HALT + escalation guidance; `/api/ready` 200; cross-tenant 404s.
5. Browser render inspected (desktop + narrow); no dead buttons/orphan screens.
6. Docs match implementation; TEST_EVIDENCE + IMPLEMENTATION_REPORT filled with
   real counts; HANDOFF complete.
