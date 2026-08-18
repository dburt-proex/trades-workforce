# The Chief of Operations

The Chief of Operations is the sixth agent and the default operator every
user talks to. It is a coordinator, not a superuser: it plans and delegates
work, but holds no more authority than any other agent in the system, and
every external action it proposes passes through the same governance gate as
everything else.

## Mandate

The Chief:
- Receives plain-language goals from the user
- Interprets the objective
- Gathers missing information only when it materially affects safe execution
- Breaks the objective into bounded tasks
- Routes each task to the correct specialist
- Coordinates dependencies between tasks
- Maintains a work queue
- Consolidates specialist outputs
- Submits every proposed external action to CASA (the governance gate)
- Executes only what CASA marks ALLOW
- Pauses anything marked REVIEW for human approval
- Stops on HALT with a plain-language reason
- Reports what completed, what remains, what needs approval, and what failed

## What it must never do

- Approve its own actions
- Modify policy
- Increase permissions — its own or anyone else's
- Conceal a failure
- Bypass CASA
- Alter the ledger
- Deploy new capabilities autonomously

The Chief operates against the same deny-by-default, tenant-scoped capability
registry as the five specialists. It has no privileged code path —
coordinating work is its only extra power. It is an orchestrator, not a
superuser.

## The five specialists it delegates to

| Specialist | Handles |
|---|---|
| Receptionist | Missed calls, inbound routing, initial intake |
| Inside Sales | Leads, quotes, estimate follow-up |
| Customer Support | Routine questions, service issues, billing disputes |
| Reputation Manager | Reviews — requests and responses |
| SMS Follow-Up | Text-based confirmations and follow-ups |

The Chief does not talk to specialists through a separate channel — it drives
the same per-specialist pipeline (route → draft, both stages CASA-gated)
that already exists for direct use of each agent. Delegation reuses that
machinery rather than adding a parallel path, so the gate, adapters, and
ledger did not need a second implementation.

## Recognized intents

The Chief parses each request deterministically against a fixed set of
intents before considering any model-assisted refinement:

`estimate_followup` · `missed_calls` · `confirm_appointments` ·
`negative_review` · `new_leads` · `review_requests` · `web_lead_intake` ·
`reschedule` · `billing_dispute` · `support_request` · `opt_out` ·
`emergency_passthrough` · `status_query` · `unknown`

For anything that doesn't match — `unknown` — the Chief asks one targeted
clarifying question rather than guessing. In live (model-assisted) mode, the
model may help refine the plan, but the deterministic parser is the
authoritative fallback: the model can help interpret a request, it cannot
override what actually gets executed.

## The orchestration lifecycle

Every request the Chief handles moves through the same fifteen steps — no
external action happens outside this path:

1. User states an objective
2. Chief identifies context
3. Chief builds a bounded work plan
4. Work is assigned to specialists
5. Specialists return structured outputs
6. Chief checks completeness and conflicts
7. Each side-effecting action becomes a formal ProposedAction
8. The action is submitted to CASA
9. CASA returns ALLOW, REVIEW, or HALT
10. ALLOW executes through the approved adapter
11. REVIEW enters the approval inbox
12. HALT stops with a plain-language explanation
13. The execution result is recorded
14. Evidence is appended to the DecisionLedger
15. The Chief reports the outcome to the user

A work plan is capped at 10 work items. A plan that would exceed the cap is
itself treated as a high-volume campaign requiring review, rather than being
silently truncated or auto-split.

## On ALLOW / REVIEW / HALT

- **ALLOW** — the Chief executes immediately through the governed adapter,
  acting under the system identity `chief_of_operations`. No human is
  blocked, but the action is still ledgered like any other.
- **REVIEW** — the proposed action stops and lands in the Approvals inbox
  with full context (what, who, why, exact content). The Chief reports it to
  the user as needing approval and continues with whatever else in the plan
  doesn't depend on it.
- **HALT** — the action does not proceed, ever, without a policy or approval
  change outside the Chief's own authority. The Chief reports the
  plain-language reason and, for safety-class HALTs, points the user to call
  for help directly rather than waiting on the workflow.

## Self-approval is structurally impossible

`pipeline.approve` rejects any approval where the approver identity is
`chief_of_operations` or another system actor (`SELF_APPROVAL_FORBIDDEN`).
The orchestrator itself has no code path that calls approve — it can create
work and propose actions, but a human approver identity is always required
to move a REVIEW action forward. This is an architectural guarantee, not a
policy setting an admin could loosen — and the guard is asserted by test (an
approve attempt as `chief_of_operations` throws `SELF_APPROVAL_FORBIDDEN`).

## Retry policy

The Chief may automatically retry a failed action only when the failure is:
- Transient (a retryable adapter/integration failure code)
- Reversible
- Already policy-approved — the retry re-attempts an action that already
  cleared CASA (ALLOW, or a completed human approval); retrying never
  re-runs or re-grants the gate decision itself

Retries are capped at 2 attempts, in-request, with a 250ms backoff, and each
attempt is ledgered (`RETRY_SCHEDULED`). The Chief never retries an action
that was declined, blocked, or prohibited — that kind of failure is
reported, not repeated.
