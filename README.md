# Trades AI Workforce

Hire an AI operations team for your trades business. You type what needs to
get done — the **Chief of Operations** breaks it down, assigns it to the
right specialist, and gets it moving. Anything sensitive waits for your OK
before it goes out. Everything the team does is recorded, so you can always
see what happened and why.

This is a governed system, not a chatbot with a "send" button: every action
the AI could take on your behalf passes through a deterministic policy gate
— code, not a prompt — before it can happen, and the model can never grant
itself permission to act.

## What it does

- **You ask in plain language.** "Follow up with every estimate open three
  days." "Send review requests to customers whose jobs completed today."
  "Respond to the negative review, but let me approve it first."
- **The Chief handles the busywork.** It figures out what's needed, hands
  pieces of the work to the right specialist (front desk, sales, support,
  reputation, or SMS follow-up), and tracks everything in progress.
- **You stay in control.** Routine, pre-approved actions (like a confirmation
  text using a template you've already approved) go out on their own.
  Anything custom, sensitive, or unusual — a discount, a public review
  reply, a material reschedule — waits in your **Approvals** list until you
  approve it, edit it, decline it, or stop it.
- **Nothing happens off the books.** Every message sent, draft created, and
  decision made is logged, so you (or anyone with auditor access) can see
  exactly what the team did and why.
- **Leads can arrive without a human typing them in.** A web form, an
  email-parsing service, or a call-transcription pipeline can post directly
  to a webhook — it runs through the exact same gate as everything else.
  See [External lead intake](#external-lead-intake) below.

## Architecture at a glance

```mermaid
flowchart TB
    A1["Owner types a request<br/>(Chief thread)"] --> CHIEF
    A2["Time-based signals:<br/>open estimates, completed jobs,<br/>unconfirmed appointments, reviews"] --> CHIEF
    A3["External lead webhook<br/>POST /api/intake/lead"] --> CHIEF

    CHIEF{{"Chief of Operations<br/>parses intent · plans work · delegates<br/>never self-approves"}}

    CHIEF --> S1[Receptionist]
    CHIEF --> S2["Inside Sales"]
    CHIEF --> S3[Support]
    CHIEF --> S4[Reputation]
    CHIEF --> S5["SMS Follow-up"]

    S1 & S2 & S3 & S4 & S5 --> CASA{{"CASA policy gate<br/>deterministic code, not a prompt"}}

    CASA -->|ALLOW| EXEC["Execute automatically"]
    CASA -->|REVIEW| APPR["Approvals inbox — human decides"]
    CASA -->|HALT| STOP["Stopped, plain-language reason"]

    APPR -->|approve / edit| EXEC
    APPR -->|decline| STOP

    EXEC --> D1["Airtable — real"]
    EXEC --> D2["Gmail draft — real, draft-only"]
    EXEC --> D3["SMS — mock; BLOCKED in production<br/>until a provider is wired in"]

    EXEC --> LEDGER[("Hash-chained ledger<br/>append-only, per tenant")]
    STOP --> LEDGER
    APPR --> LEDGER
```

## How a request gets governed

Every trigger — regardless of source — runs the same two-gate pipeline.
Nothing skips it, including work the Chief plans for itself.

```mermaid
sequenceDiagram
    participant T as Trigger (any source)
    participant P as Pipeline
    participant M as Model (classify + draft)
    participant C as CASA engine
    participant H as Human approver
    participant Adp as Adapter
    participant L as Ledger

    T->>P: raw trigger text
    P->>P: normalizeIntake()<br/>PII redacted for the model, raw kept server-side
    P->>M: classifyRouting(redacted text)
    M-->>P: RoutingClassification (Zod-validated tool output)
    P->>C: evaluatePreDraft()
    C-->>P: gate #1 — ALLOW / REVIEW / HALT
    P->>L: append POLICY_EVALUATED

    P->>M: generateDraft()
    M-->>P: AgentDraft + claims
    P->>P: build EXACT action payloads<br/>(recipients from secured intake, never the model)
    P->>C: evaluateExecution(payloads)
    C-->>P: gate #2 — final verdict
    P->>L: append POLICY_EVALUATED

    alt gate = ALLOW
        P->>Adp: execute(action)
        Adp-->>P: verified IntegrationResult
        P->>L: append ACTION_SUCCEEDED / FAILED
    else gate = REVIEW
        P->>H: approval card — exact content, recipient, why, what happens if declined
        H-->>P: approve (bound to payload hash) / decline
        P->>Adp: execute — only if approved and hash still matches
        Adp-->>P: verified IntegrationResult
        P->>L: append APPROVED / DECLINED, ACTION_SUCCEEDED
    else gate = HALT
        P->>L: append HALTED — no external action, ever
    end
```

## Data model

<details>
<summary>Expand — how the core records relate (click to view)</summary>

```mermaid
flowchart LR
    WI["WorkItem<br/>the owner-visible unit of work"]
    DEC["Decision<br/>one classify → draft → gate run"]
    AP["ActionProposal<br/>one exact, hashed payload"]
    CASAD["CasaDecision<br/>ALLOW/REVIEW/HALT + matched rules"]
    AR["ApprovalRecord<br/>bound to payloadHash"]
    IR["IntegrationResult<br/>verified provider outcome"]
    LE["LedgerEvent<br/>hash-chained, append-only"]

    WI -->|"drives one"| DEC
    DEC -->|"proposes N"| AP
    DEC -->|"evaluated by"| CASAD
    AP -->|"approved via"| AR
    AR -.->|"invalidated if payloadHash<br/>changes or TTL expires"| AP
    AP -->|"dispatched to produce"| IR
    DEC -->|"every step appends a"| LE
    AR -->|"appends a"| LE
    IR -->|"appends a"| LE
```

The ledger is the only durable evidence store. `WorkItem` is file-snapshot
convenience state (`work.<tenant>.json`, rewritten on every create/update) —
rebuildable, not audit history. Pending-approval state is not: the live
`Decision` (including the in-flight `approvals` map in
`server/src/pipeline.ts`) lives only in an in-process `Map` and is never
written to disk anywhere in this codebase. A restart wipes it irrecoverably —
a `WorkItem` can reload from its JSON snapshot still showing `status:
waiting_approval`, but `pipeline.get()` returns nothing for its
`decisionId`, so there is no approval card, no exact payload, and nothing
left to execute. Full detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

</details>

## Work item lifecycle

<details>
<summary>Expand — status transitions (click to view)</summary>

```mermaid
stateDiagram-v2
    [*] --> working
    working --> waiting_approval: gate = REVIEW
    working --> waiting_info: needs owner input
    working --> completed: gate = ALLOW, executed OK
    working --> stopped: gate = HALT
    working --> failed: adapter failed after retries
    waiting_approval --> completed: approved + executed OK
    waiting_approval --> stopped: declined
    waiting_approval --> failed: approved, execution failed
    stopped --> [*]
    completed --> [*]
    failed --> [*]
```

`ready` is defined in the `WorkItemStatus` enum and referenced in read-side
"open work" filters (`chief.ts`), but no code path ever assigns it —
`createItem()` always sets `working` (or an explicit override such as
`waiting_info`). It's defined but currently unreachable, so it's omitted
from the transition diagram above.

`waiting_info` is currently a dead end, not a detour back to `working`: it's
set via the `finishAs` param in `chief.ts`, but no code path reads that
status to resume the item. There is no "supply missing info" API today —
until one is built, a `waiting_info` item stays there (or is manually
stopped via `POST /work/:workItemId/stop`).

</details>

## Run it (3 commands, no credentials needed)

```bash
npm install
npm run build
npm start
```

Open **http://localhost:8080**. This starts in demo mode: no API keys, no
integration accounts, nothing to configure. Dev sign-in tokens
(`dev-operator`, `dev-approver`, `dev-admin`, `dev-auditor`) are active
automatically so you can try each role. Sample customers, jobs, and a few
realistic situations (an open review, an unconfirmed appointment, a missed
call) are pre-loaded so the main screens — Home, Chief thread, Approvals,
Activity — have something to show you right away.

## External lead intake

`POST /api/intake/lead` lets a machine caller — a web form service, an
email-parsing pipeline, Zapier/Make, a call-transcription service — post raw
lead text directly, in place of an owner typing it into the Chief thread.

```bash
curl -X POST http://localhost:8080/api/intake/lead \
  -H "Authorization: Bearer dev-operator" \
  -H "Content-Type: application/json" \
  -d '{"raw_text": "Hi, interested in a quote for a water heater install. Email: jordan@example.com", "source": "web_form"}'
```

No separate extraction or validation logic runs for this path — it calls the
same `route → draft → CASA → execute-if-ALLOW` pipeline as every other
trigger. A clean lead can auto-complete under ALLOW; anything with a risk
signal (financial, legal, safety) gates REVIEW or HALT exactly as it would
if an owner had typed the same text. Issue a dedicated operator-role token
per external source (see `.env.example`) so it's independently revocable and
attributable in the ledger.

## Go live

Demo mode never contacts a real inbox, texting provider, or spreadsheet —
it's for trying the product safely. When you're ready to connect your real
accounts (real email drafts, real Airtable logging, a real number for texts),
see **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** for required accounts,
environment variables, and the one-service Render deploy.

## Learn the product

- **[docs/USER_GUIDE.md](docs/USER_GUIDE.md)** — the four screens, what to
  type, what approvals mean, the onboarding walkthrough.
- **[docs/ADMIN_GUIDE.md](docs/ADMIN_GUIDE.md)** — settings, roles, tokens,
  demo-data isolation.
- **[docs/CHIEF_OF_OPERATIONS.md](docs/CHIEF_OF_OPERATIONS.md)** — how the
  Chief plans and delegates work.
- **[docs/INTEGRATIONS.md](docs/INTEGRATIONS.md)** — what's real today
  (Airtable, Gmail drafts) and what's a known limitation (SMS is mock/dev
  only until a provider is wired in).

---

## Under the hood (for technical reviewers)

- **The gate is code, not a prompt.** A rules engine (CASA) evaluates every
  proposed action and returns ALLOW, REVIEW, or HALT. The model classifies,
  drafts, and recommends; it cannot lower a gate or approve its own work.
- **Approvals bind to the exact content.** A human approval is tied to a
  hash of the exact message/action approved. If the content changes, the
  approval is invalid and it goes back through the gate.
- **Everything is logged.** Every decision — routed, drafted, gated,
  approved/declined, executed, blocked — is appended to a hash-chained,
  tamper-evident ledger, one per business (tenant).
- **Production has guardrails.** The server refuses to start in production
  without real auth tokens, and refuses to run on mock integrations.

Full detail: **[docs/GOVERNANCE.md](docs/GOVERNANCE.md)** (the rule table)
and **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** (data flow and trust
boundaries). Test/build verification evidence: **[docs/TEST_EVIDENCE.md](docs/TEST_EVIDENCE.md)**.
Full build report: **[docs/IMPLEMENTATION_REPORT.md](docs/IMPLEMENTATION_REPORT.md)**.

## Known limitations

Stated plainly rather than left implicit — see [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md)
and `HANDOFF.md` for the full, current list:

- SMS is mock-only; production sending is intentionally `BLOCKED
  INTEGRATION_NOT_CONFIGURED` until a real provider is wired in — it never
  silently pretends to succeed.
- No background scheduler yet — timed follow-ups (e.g. "3 days after an
  estimate") only run when the Chief is asked, not on their own clock.
- Working state is not uniformly durable: work-item status is file-snapshot
  per instance (`work.<tenant>.json`) and reloads after a restart, but
  pending-approval state (the in-flight `Decision`/`approvals` map in
  `pipeline.ts`) is in-memory only and does not survive a restart. Neither
  gap touches executed history — the ledger is the durable record of what
  already happened.
- No client-side automated test suite (server + mcp are covered; frontend's
  current gate is `tsc --noEmit`).
