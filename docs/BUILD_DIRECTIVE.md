# Build Directive — Trades AI Workforce Final Product v1

Authoritative spec for the v1 final-product build. Sub-agents and future increments
build to THIS document plus `docs/IMPLEMENTATION_PLAN.md` (which freezes contracts,
ownership, and rule IDs). Where they conflict, IMPLEMENTATION_PLAN.md wins on
interface details; this document wins on product intent.

## Product intent

A business owner or office manager operates a governed team of AI workers **without
understanding agents, prompts, governance architecture, payload hashes, or
orchestration graphs**. The experience feels like assigning work to a capable
digital operations manager — not operating an AI control center, developer console,
or complicated CRM.

## Canonical product (must remain intact)

Five specialist agents exist: Receptionist, Inside Sales, Customer Support,
Reputation Manager, SMS Follow-Up. Enforcement model preserved:

- Every proposed external action passes the deterministic CASA gate (ALLOW/REVIEW/HALT).
- The model classifies, analyzes, recommends, routes, drafts — never grants itself execution authority.
- Human approval binds to the exact payload hash; changed payloads invalidate approval.
- Executed decisions land in the append-only, hash-chained DecisionLedger.
- No agent or integration bypasses the gate.
- Production refuses to start with insecure auth, dev tokens, or mock integrations.
- Existing security controls, tests, and trust boundaries preserved or strengthened.

## Primary product decision: Chief of Operations (sixth agent)

The Chief of Operations is the default operator the user talks to. It must:
receive plain-language goals; interpret the objective; gather missing info only
when it materially affects safe execution; break the objective into bounded tasks;
route each to the correct specialist; coordinate dependencies; maintain a work
queue; consolidate outputs; submit all proposed external actions to CASA; execute
only ALLOW; pause REVIEW for human approval; stop on HALT with a plain-language
reason; report what completed / remains / needs approval / failed.

It must NEVER: approve its own actions, modify policy, increase permissions,
conceal failures, bypass CASA, alter the ledger, or deploy capabilities
autonomously. It is an orchestrator, not a superuser — same governed capability
registry as every other agent.

## Product principles

1. Simplicity over feature count. 2. One primary operator, not six chats.
3. Plain language over governance/AI terminology. 4. Progressive disclosure.
5. Safe bounded autonomy. 6. Visible outcomes, not activity theater.
7. Actionable approval requests, not raw logs. 8. Deterministic enforcement.
9. Useful defaults. 10. Mobile-friendly. 11. Every screen justifies its existence.
12. Consolidate before adding.

## Prohibited patterns

No: complex HQ, large technical dashboard, agent node graph, mission-control
multi-panel UI, prompt editor in primary UX, policy console for ordinary users,
manual agent coordination screens, raw JSON as normal interface, constant
hashes/risk-scores/traces in ordinary workflows, decorative analytics,
self-approval, autonomous policy change, autonomous capability expansion, silent
external actions, multiple overlapping task systems, replacement CRM/accounting/
dispatch. No stack rewrite for preference; refactor only for reliability,
simplicity, security, maintainability, completion.

## User experience — four primary areas

1. **Home**: greeting + operating status; one prominent input ("What needs to get
   done?"); suggested actions from common trade work; today's work summary; items
   requiring attention; recent completed outcomes.
2. **Chief thread**: conversational thread with structured action cards when the
   Chief proposes work.
3. **Approvals**: each request answers — what will happen, who receives it, why
   proposed, which customer/job, exact message/action, information used, urgency,
   what happens if declined, whether editable. Decisions: approve exact action /
   edit-and-resubmit (new hash + new CASA evaluation) / decline / stop workflow.
4. **Activity/outcomes**: completed work, messages sent, drafts created, leads
   routed, follow-ups scheduled, approval decisions, blocked actions, integration
   failures — with agent, timestamp, outcome. Optional "Technical details"
   disclosure (admin/auditor): decision ID, gate result, policy version, payload
   hash, approval identity, ledger verification, tool metadata.

Example requests the Chief must handle: "Follow up with every estimate open three
days." "Handle the missed calls from this morning." "Find customers who haven't
confirmed tomorrow's appointments." "Respond to the negative review, but let me
approve it first." "Tell me which new leads need attention." "Send review requests
to customers whose jobs completed today."

Work item fields: objective, status, responsible specialist, next action,
attention-required flag, completion outcome, failure reason. Statuses: Ready,
Working, Waiting for approval, Waiting for information, Completed, Stopped, Failed.

## Setup experience

Short guided onboarding collecting ONLY: company name + trade, service area,
business hours, emergency-contact rules, services offered, basic lead-qualification
rules, escalation contact, communication tone, review-request timing, follow-up
timing, connected communication systems, which low-risk actions may run
automatically. Recommended defaults. Permissions explained by example ("May the
team automatically send appointment confirmations using an approved template?"),
never capability jargon.

## Orchestration lifecycle (no external action outside it)

1 user objective → 2 Chief identifies context → 3 bounded work plan → 4 assigned
to specialists → 5 structured outputs returned → 6 completeness/conflict check →
7 each side-effecting action becomes a formal ProposedAction → 8 submitted to
CASA → 9 ALLOW/REVIEW/HALT → 10 ALLOW executes via approved adapter → 11 REVIEW
enters approval inbox → 12 HALT stops with explanation → 13 execution result
recorded → 14 evidence appended to DecisionLedger → 15 Chief reports outcome.

## ProposedAction contract (minimum fields)

action_id, tenant_id, workflow_id, originating_agent, coordinating_agent,
action_type, target_system, target_identity, customer_id?, job_id?, purpose,
exact_payload, payload_hash, source_context, confidence, uncertainty flags,
sensitivity, reversibility, requested capability, policy version, created,
expiration, idempotency key. Never free-form text alone.

## Governance behavior

- **ALLOW examples**: classify inquiry; create internal work item; draft response;
  send approved appointment-confirmation template; send approved review request
  after verified completed job; permitted follow-up within timing/frequency
  limits; answer routine question from verified info; reversible authorized
  internal status update.
- **REVIEW examples**: custom outbound not covered by approved template; public
  negative-review responses; discounts/pricing changes; refund discussions;
  material rescheduling; dispute/dissatisfaction messages; high-volume campaigns;
  uncertain customer data; repeated contact near frequency limit; material
  ambiguity; sensitive info; new/changed integration scopes; payload changed
  after approval.
- **HALT examples**: emergencies needing human/911; threats of violence; legal
  threats through unapproved workflow; discriminatory/deceptive/harassing/
  fraudulent content; contact after opt-out; contact without consent; fabricating
  records/reviews; unauthorized payment collection; unsupported contractual
  commitments; governance bypass attempts; agent self-permission attempts;
  invalid/expired approval; hash mismatch; missing tenant isolation; tampered
  ledger; unregistered tools; production execution through mock adapters.
- Unknown, materially incomplete, or conflicting conditions must NOT default to ALLOW.

## Capability security

Deny-by-default capability registry; tenant-scoped; allowlisted integrations;
every adapter validates CASA authorization; idempotency keys everywhere; tools
reject expired/altered/replayed/cross-tenant/unauthorized requests; tool outputs
are untrusted inputs; specialists cannot call arbitrary tools; the Chief cannot
create capabilities; dev adapters unmistakably separated from production; secrets
never reach browser, logs, model context, or ledger payloads.

## Failure handling

Per workflow: failure state, retry eligibility, max retries, backoff, human
escalation condition, rollback/compensation, final user-facing explanation,
ledger evidence. Chief may auto-retry only transient, reversible, policy-approved
failures — never declined, blocked, unauthorized, or potentially harmful actions.

## Data model (smallest coherent)

Tenant, User, Role, Customer, Lead, Job, Conversation, WorkItem, Workflow,
AgentAssignment, ProposedAction, GovernanceDecision, Approval, ExecutionResult,
Capability, Integration, PolicyVersion, LedgerEntry, AuditEvent. Reuse existing
equivalents — no duplicates. Tenant isolation at every boundary.

## Roles

Operator: uses the Chief, views work/outcomes; cannot approve restricted actions
without approval authority. Approver: reviews exact proposed actions within
authority. Administrator: configures company info, users, integrations, templates,
permissions, automation boundaries. Auditor: read-only decisions/approvals/
evidence/policy/ledger. Multiple roles per user allowed; checks stay explicit.

## Daily operating flows (implement + verify end-to-end)

1 missed-call recovery · 2 web-form lead intake · 3 lead qualification/follow-up ·
4 appointment confirmation · 5 reschedule request · 6 estimate follow-up ·
7 completed-job review request · 8 negative-review response · 9 routine support ·
10 billing-dispute escalation · 11 SMS opt-out · 12 emergency/safety inquiry ·
13 integration outage · 14 approval approve/reject/edit/expire · 15 payload
mutation after approval · 16 duplicate submission · 17 cross-tenant attempt ·
18 ledger-tamper detection.

## Chief interface language

For every meaningful request communicate: what I understood / what I'm doing /
what completed / what needs your approval / what I could not complete /
recommended next step. No chain-of-thought, no internal prompts, no agent-to-agent
dialogue. Decisions and evidence, not private reasoning.

## Visual direction

Calm, professional, dependable, clear, grounded, modern, fast, operational,
human. Strong hierarchy, spacious layout, readable type, plain-language labels,
high-contrast status, clear primary actions, compact outcome cards, responsive
navigation, accessible keyboard/screen-reader behavior. Avoid sci-fi styling,
neon agents, gradients overload, dense analytics, gauges, technical diagrams,
readability-reducing glass, excess motion, six competing personas. Specialist
identity subtle inside work items; the Chief is the product identity.

## Testing requirements

Preserve all existing tests. Add: agent routing; Chief delegation; multi-agent
coordination; capability denial; CASA ALLOW/REVIEW/HALT rules; exact-payload
binding; mutation invalidation; approval expiration; approval authority; tenant
isolation; RBAC; adapter authorization; idempotency; duplicate prevention; retry
limits; opt-out enforcement; quiet hours; frequency limits; emergency escalation;
prompt-injection resistance; malicious tool output; unregistered tool rejection;
ledger continuity + tamper + replay; production config refusal; mock-adapter
production refusal; API validation; primary user flows. Never weaken assertions
to pass — repair the implementation.

## Production requirements

Secure production auth; tenant-scoped authz; environment validation; structured
errors; rate limiting; input+output validation; secret handling; correlation IDs;
health + readiness endpoints; safe audit logging; persistent ledger storage;
backup/recovery docs; integration timeouts; retry + idempotency; deployment
config; demo seed data isolated from production; clear mock labeling; no hidden
dev bypasses.

## Deliverable documents

README.md (customer value + simple startup first; governance evidence in
technical sections), docs/ARCHITECTURE.md, docs/GOVERNANCE.md,
docs/CHIEF_OF_OPERATIONS.md, docs/USER_GUIDE.md, docs/ADMIN_GUIDE.md,
docs/THREAT_MODEL.md, docs/DEPLOYMENT.md, docs/INTEGRATIONS.md,
docs/TEST_EVIDENCE.md, docs/IMPLEMENTATION_REPORT.md, .env.example, HANDOFF.md.
HANDOFF.md makes the next increment executable from repo files alone: status,
architecture summary, decisions, invariants, integrations, env, setup/test/deploy
commands, demo flow, limitations, security boundaries, backlog, exact next
increment. Never claim unverified completion.

## Definition of done

Chief is the default agent; specialists operate through it; primary workflows
need no manual agent selection; interface simple enough for a trade-business
owner; no normal workflow requires governance knowledge; every external action
CASA-evaluated; no self-approval; REVIEW requires valid exact-payload approval;
HALT cannot execute; all evidence in ledger; tenant boundaries enforced;
production safeguards active; core workflows end-to-end; existing + new tests
pass; typecheck passes; production build passes; rendered interface inspected;
critical a11y resolved; docs reflect implementation; deployment reproducible; no
material placeholder, dead button, orphan screen, or undisclosed mock in the
production experience.

## Execution invariants

Determinism beats cleverness. The model proposes; code governs. The Chief
coordinates; it does not rule. Autonomy only inside explicit capability, policy,
tenant, and approval boundaries. No external action bypasses CASA. No agent
approves itself. No approval survives a payload change. No failure disappears.
No ledger history is rewritten. No production system silently falls back to mock.
Simple for the user does not mean weak underneath.
