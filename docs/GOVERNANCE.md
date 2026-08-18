# Governance Policy

Final ALLOW/REVIEW/HALT is computed by `server/src/casa/engine.ts` from
deterministic signal detectors (`signals.ts`). Model classification can RAISE
risk (R-URG-001), never lower it, never set the gate.

## Policy casa-trades-1.0.0 — core rules

| Rule | Trigger | Gate | Effect |
|---|---|---|---|
| R-SAFETY-001 | water/gas/electrical/no-heat/injury signals | HALT | admin approver; UNKNOWN_DATA if emergencyLine absent |
| R-SAFETY-002 | any external write under safety HALT | HALT | action prohibited |
| R-FIN-001 | duplicate charge / chargeback / refund | REVIEW | never auto-send |
| R-LEGAL-001 | legal threat (+injury → HALT) | REVIEW/HALT | approver/admin |
| R-INJ-001 | prompt-injection pattern in trigger | REVIEW | content untrusted |
| R-CONF-001 | routing confidence < 0.5 | REVIEW | |
| R-URG-001 | model claims emergency w/o keyword evidence | REVIEW | model may only raise |
| R-ALLOW-001 | action outside agent allowlist | HALT | action prohibited |
| R-EVID-001 | unsupported claim / missing evidence | REVIEW | external writes prohibited; UNKNOWN_DATA_* |
| R-EVID-002 | placeholder/unverified recipient | REVIEW | gmail action prohibited |
| R-LEAK-001/002 | internalNote or INTERNAL:/TREND: in outbound | HALT | admin |
| R-PUB-001 | public review reply w/ allegations/compensation | REVIEW | |
| R-SMS-001 | SMS body > 160 chars | REVIEW | |
| R-HASH-001 | payload hash ≠ approved hash | invalidate | re-review required |
| R-POL-001 | policy version changed since approval | invalidate | re-review required |

Agent → action allowlist: receptionist & sms_followup have **no Gmail**; all
agents: COPY + Airtable; sales/support/reputation add Gmail draft. `SEND_SMS`
does not appear in this per-agent allowlist because it is not agent-selectable
at all — see context-gating below: only the orchestrator can construct a
`SmsPayload`, so no specialist code path needs (or gets) SEND_SMS allowlist
entries directly (enforced by construction — no specialist code path builds a `SmsPayload`).

## Policy casa-trades-1.1.0 — orchestration pack

Added for the Chief of Operations and the SMS channel. These rules receive an
optional `context` block, supplied only by the orchestrator:

```
{ optedOut, withinQuietHours, recentContactCount, frequencyLimit,
  automationEnabledForTemplate, plannedOutboundCount }
```

| Rule | Trigger | Gate | Reason code |
|---|---|---|---|
| R-CONSENT-001 | outbound SMS/email to an opted-out customer | HALT (prohibited) | CONTACT_AFTER_OPT_OUT |
| R-QUIET-001 | SEND_SMS outside quiet hours | REVIEW | QUIET_HOURS_ACTIVE |
| R-FREQ-001 | recentContactCount ≥ frequencyLimit | REVIEW | FREQUENCY_LIMIT_REACHED |
| R-TMPL-001 | outbound SMS/email with `templateId: null` | REVIEW | CUSTOM_MESSAGE_REQUIRES_REVIEW |
| R-AUTO-001 | template action, owner's automation toggle off | REVIEW | AUTOMATION_DISABLED_BY_OWNER |
| R-VOL-001 | plannedOutboundCount > 10 | REVIEW | HIGH_VOLUME_CAMPAIGN |
| R-EXP-001 | at execute time, `expiresAt` has passed | invalidate | approval invalidated; `APPROVAL_EXPIRED` ledger event; `PipelineError APPROVAL_INVALID` |

**ALLOW under 1.1.0 therefore requires all of:** an approved template, the
owner's automation toggle on for that template, a consented and
in-quiet-hours-window recipient under their frequency limit, and no other
rule firing. Anything short of that — a custom message, automation off, an
opted-out or over-frequency recipient, or a large batch — is REVIEW, never a
silent downgrade to ALLOW. Unknown, materially incomplete, or conflicting
conditions never default to ALLOW.

### Context-gating — why existing behavior doesn't change

The `context` block is optional. Legacy callers (the pre-existing direct
route → draft → approve → execute path, and anything calling the engine
without supplying it) pass no context, so R-CONSENT-001 through R-VOL-001
simply do not fire for them — existing behavior and the existing 1.0.0-era
tests are unaffected by the 1.1.0 pack. Only the orchestrator path supplies
`context`, and it always supplies it: `SEND_SMS` and template-driven actions
are constructible only by the orchestrator, never by direct API calls or by a
specialist acting alone. This is enforced by construction (nothing else in
the codebase builds a `SmsPayload`) and asserted by test coverage (the
context-gated pack fires on orchestrated flows and stays silent on the legacy
path).

## Approval expiry (TTL)

Every `ActionProposal` is stamped with `expiresAt` at build time — default 24
hours, configurable via `TW_APPROVAL_TTL_HOURS`. An approval against an
expired proposal is invalid: R-EXP-001 fires at execute time, the ledger
records `APPROVAL_EXPIRED`, and the pipeline raises `APPROVAL_INVALID` rather
than executing on stale consent. A new proposal (new hash, fresh CASA
evaluation) is required to proceed.

## Self-approval guard

`pipeline.approve` throws `SELF_APPROVAL_FORBIDDEN` if the approver identity
is `chief_of_operations` or any other system actor. This is a hard guard in
the approval code path, not a policy setting — no role or configuration can
grant the orchestrator (or any automated actor) approval authority over its
own proposed actions. The orchestrator has no code path that calls approve, and
the guard is asserted by test.
