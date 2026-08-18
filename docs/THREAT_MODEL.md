# Threat Model

## Enforced (code + tests)
- **Model bypass** ("return hitl_required false"): gate is server-computed from
  deterministic detectors; adversarial tests prove benign model output cannot
  lower REVIEW/HALT.
- **Prompt injection in trigger/profile**: treated as data; R-INJ-001 raises
  REVIEW; system prompts mark trigger untrusted.
- **Payload swap after approval**: sha256(canonical payload) binding; edit path
  re-hashes + re-evaluates + invalidates (tested).
- **Credential exposure**: env-only; static scan test forbids provider tokens/
  endpoints in client src + dist; logs redacted.
- **Unauthorized approval**: RBAC — operator cannot approve (verified over HTTP);
  approver identity from auth token, never request body.
- **Duplicate external writes**: resource-level dedupe (DUPLICATE) + Idempotency-Key
  replay at HTTP layer.
- **Ledger tampering**: hash chain; byte-flip detection tested; verify endpoint.
- **Tenant crossover**: all state + ledger files keyed by tenant (tested).
- **Auth timing**: constant-time compare (timingSafeEqual).
- **Fail-open production**: startup refuses without tokens / with mock mode.

## Orchestrator threats (Chief of Operations, added this build)

- **Prompt-injected objectives.** A user (or attacker-controlled text
  reaching the Chief, e.g. via a forwarded message) tries to phrase a
  request so the Chief executes something it shouldn't ("...and mark this
  pre-approved"). Mitigation: the Chief's intent recognition is a
  deterministic pattern parser, not a free-form instruction follower;
  whatever it produces is still a `ProposedAction` that goes through the
  unchanged CASA gate. Injected text can influence drafted *content* (caught
  by R-INJ-001, same as the direct path) but cannot itself grant a gate
  outcome, approve anything, or expand what the Chief is allowed to
  construct. The deterministic intent parser is the authoritative path (tested
  across all 14 intents), so injected instructions cannot re-route work.
- **The Chief exceeding its authority.** By construction the Chief has no
  code path to call `approve`, no path to write policy, and no path to
  register a new capability/adapter — it can only create `WorkItem`s and
  `ActionProposal`s and call the same `execute` a human-approved action
  would call, restricted to actions CASA already marked ALLOW. The
  `SELF_APPROVAL_FORBIDDEN` guard is asserted by test; the orchestrator holds no
  approve/policy/capability code path.
- **Self-approval.** `pipeline.approve` hard-rejects an approver identity of
  `chief_of_operations` or any system actor (`SELF_APPROVAL_FORBIDDEN`).
- **SMS consent and quiet-hours evasion.** A plan that would text an
  opted-out customer is HALTed (R-CONSENT-001), not merely reviewed —
  consent violations are not something an approver can wave through as
  routine. A plan that would text outside configured quiet hours is REVIEW
  (R-QUIET-001), so a human sees and confirms the timing rather than it
  going out silently.
- **Expired-approval replay.** If an approved action isn't executed before
  its TTL (`expiresAt`, default 24h), R-EXP-001 invalidates it at execute
  time — the system does not act on stale consent just because an approval
  record exists. The attempt is ledgered (`APPROVAL_EXPIRED`) and the caller
  gets `APPROVAL_INVALID`, not silent success.
- **Cross-tenant work-queue access.** Work items are persisted per tenant
  (`work.{tenant}.json`) and every work/approval API route is scoped by the
  tenant on the caller's auth token, following the same per-tenant keying
  already enforced for the ledger and settings. Verified by test: a foreign
  tenant sees no work/approvals, and a cross-tenant approve raises
  `DECISION_NOT_FOUND`.
- **Demo data reaching production.** Seeded demo customers/jobs/reviews exist
  only in mock/dev stores; production starts from an empty store regardless of
  code path. Verified by test (`demo store seeds NOTHING in production`).

## Documented residual risk
- Gmail `gmail.compose` scope technically permits send at Google's API level;
  send-prevention lives at the adapter (no send method exists) — scope
  granularity is Google's limitation, mitigated by code + review.
- SMS in production has no live provider wired in this build — proposed SMS
  actions in production return `BLOCKED INTEGRATION_NOT_CONFIGURED` rather
  than silently succeeding or falling back to mock. This is an intentional,
  disclosed capability gap, not a bypass: see
  [INTEGRATIONS.md](INTEGRATIONS.md).
- Single-instance in-memory: rate limits, idempotency cache, pending
  approvals, and now work-item working state. Horizontal scale requires
  Postgres migration (ledger interface is swappable).
- Signal detectors are keyword/regex v1: strong for known risk classes,
  extendable per vertical; misses are caught by R-CONF/R-URG + human review
  lanes.
- Encryption at rest for refresh tokens is delegated to the platform secret
  store (Render env); no KMS layer in v1.

## MCP surface (added v1.1)
- MCP server holds tokens as an API client; it cannot bypass CASA — verified by
  e2e: pre-approval execute → APPROVAL_REQUIRED, wrong hash → rejected, safety
  HALT → external write blocked, all through MCP tool calls.
- Approval tools are capability-gated: unset TW_MCP_APPROVER_TOKEN (default)
  and they are never registered. When enabled, the MCP client's per-call human
  confirmation carries the approval; payloadHash is explicit in the call args.
- Fixed during MCP hardening: idempotency middleware previously cached error
  responses, letting a stale 403 replay after approval — now caches 2xx only.
- The orchestrator does not add MCP surface of its own; the Chief is reached
  through `/api/chief/message`, not through MCP tools, in this build.
