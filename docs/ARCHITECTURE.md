# Architecture

## Data flow — direct agent path (existing, unchanged)
```
Browser console (no secrets, no provider calls)
  → Bearer token → Express /api (constant-time auth, RBAC, rate limit, idempotency)
    → intake normalization (PII redacted before model; raw kept server-side)
    → model: routing classification   [signals only — Zod-validated tool output]
    → CASA evaluatePreDraft           [deterministic gate #1]
    → model: agent draft              [customerMessage ≠ internalNote ≠ trendSignal]
    → server builds EXACT payloads    [recipients from secured intake, never model]
    → CASA evaluateExecution          [deterministic gate #2 on exact payloads]
    → human approve/edit/halt         [approval bound to sha256(canonical payload)]
    → allowlisted adapter dispatch    [Airtable create-record | Gmail draft-only | SMS]
    → verified IntegrationResult      [provider resource ID or FAILED/BLOCKED]
    → DecisionLedger append           [hash-chained JSONL, per tenant]
```

## Data flow — orchestrated path (Chief of Operations, additive)
```
User types an objective (Home or Chief thread)
  → Chief of Operations: deterministic intent parse → bounded work plan (≤10 items)
    → WorkItem created per task, persisted (work.{tenant}.json)
      → per item: trigger built from store record (customer/job/estimate/etc.)
        → existing pipeline: route → draft          [same CASA gates as above,
                                                       unchanged]
          → template flows attach exact payload + context block
            → CASA evaluateExecution (context-aware: casa-trades-1.1.0 pack)
              → ALLOW  → pipeline.execute (actor: chief_of_operations, system)
              → REVIEW → Approvals inbox (human approve/edit/decline/stop)
              → HALT   → work item stopped, plain-language reason
    → execution result recorded on the WorkItem
    → DecisionLedger append (WORK_ITEM_* events carry summaries only, never
                              raw customer content)
    → Chief reports outcome to the user (understood / doing / completed /
                                          needs approval / could not / next step)
```

The orchestrated path does not bypass or duplicate the gate — it is the same
CASA engine, the same adapters, and the same ledger, invoked once per
side-effecting action the Chief's plan produces. The Chief adds planning and
delegation; it adds no new authority.

## Data flow — external lead intake (webhook, additive)
```
Machine caller (web form service, Zapier/Make, call-transcription pipeline)
  → POST /api/intake/lead — dedicated operator-role Bearer token per source
    → ChiefOrchestrator.handleExternalLead()
      → runItem() — the SAME per-item pipeline every Chief intent uses:
          route (intake normalize + classifyRouting) → draft → CASA →
          ALLOW → execute | REVIEW → Approvals inbox | HALT → stopped
    → DecisionLedger append (identical event set to any other trigger)
    → response: { workItemId, status, gate, attentionRequired, nextAction }
```
No extraction or gate logic is duplicated for this path. Customer
name/service type/urgency come from the same Zod-validated `classifyRouting`
tool call every trigger uses; contact info comes from `normalizeIntake`'s
server-side regex extraction, never from model output. There is no
estimate-amount field anywhere in the contract — a `price` claim without
`pricingPolicies` evidence already routes to REVIEW via the existing
missing-evidence check, so an ungrounded dollar figure is never auto-sent.

## Trust boundaries (unchanged)
| Boundary | Holds | Never holds |
|---|---|---|
| Browser | UI state, approval interface, dev-token role switch | provider creds, model config, gate authority |
| Backend | secrets (env only), CASA engine, adapters, ledger | — |
| Providers | Anthropic / Airtable / Gmail / SMS via backend adapters only | direct browser access |

The orchestrator runs entirely inside the backend boundary — it is server
code, not a browser-side concept, and holds no secrets or gate authority the
rest of the backend didn't already have.

## Persistence layout
```
dataDir/
  ledger.{tenant}.jsonl     — append-only, hash-chained, the audit source of truth
  settings.{tenant}.json    — TenantSettings (zod-validated, defaults applied; no secrets)
  work.{tenant}.json        — WorkItem snapshot-on-change (working state, not evidence)
```
Settings and work-item files are convenience state for the interface —
snapshots that make current status fast to read. They are not evidence: the
ledger remains the single durable record of what actually happened. Losing a
settings or work file loses convenience, not history.

## Key decisions (alternatives rejected)
1. **JSONL hash-chain ledger** over SQLite triggers — zero native deps, app
   layer exposes append/read/verify/replay only. Rejected better-sqlite3
   (native build risk). Production path: Postgres + immutability trigger
   (Guardian pattern).
2. **Forced tool_use for model JSON** over text parsing — schema-constrained
   at the API, Zod-validated after. Rejected regex JSON recovery
   (directive-banned).
3. **Recipients from secured intake** over model output — the model cannot
   address an email or text; addresses/numbers are extracted server-side
   pre-redaction.
4. **The Chief reuses the existing per-specialist pipeline** over a separate
   orchestration engine — delegation calls the same route/draft/CASA/execute
   machinery every direct agent call already used, so the gate, adapters,
   and ledger did not need a second implementation.
5. **Work items are UI-convenience state, not a second ledger** — the
   DecisionLedger stays the only durable evidence store; `work.{tenant}.json`
   is a snapshot that can be rebuilt or dropped without losing audit
   history.

## Directive vocabulary → implemented types
The build directive describes a generic data model (Workflow, AgentAssignment,
Capability, Integration, PolicyVersion, GovernanceDecision, ProposedAction,
ExecutionResult, AuditEvent, …) with an explicit instruction to reuse existing
equivalents rather than duplicate them. Mapping:

| Directive term | Implemented as |
|---|---|
| ProposedAction | `ActionProposal` |
| GovernanceDecision | `CasaDecision` |
| Approval | `ApprovalRecord` / `ApprovalCardView` |
| ExecutionResult | `IntegrationResult` |
| AuditEvent | `LedgerEvent` |
| Workflow / AgentAssignment | `WorkItem` (carries `assignedAgent`, `coordinatingAgent`) |
| PolicyVersion | `policyVersion` string field on `CasaDecision` / `LedgerEvent` |
| Capability | the agent→action allowlist in the CASA engine |
| Integration | the `provider` field on `IntegrationResult` + adapter registry |

## Known state limitation
Decision working state (pending approvals, work-item status) is in-memory and
file-snapshot per instance; the ledger is the durable record. A restart drops
pending approvals and in-flight work-item state (they can be re-run from the
user's request), never executed history. Multi-instance deployment requires
moving working state + ledger to Postgres — the ledger interface is already
swappable for that migration.
