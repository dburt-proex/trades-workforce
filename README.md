# Trades AI Workforce

Hire an AI operations team for your trades business. You type what needs to
get done — the **Chief of Operations** breaks it down, assigns it to the
right specialist, and gets it moving. Anything sensitive waits for your OK
before it goes out. Everything the team does is recorded, so you can always
see what happened and why.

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

This is a governed system, not a chatbot with a "send" button. Every action
the AI workforce could take on your behalf — sending a message, creating a
record, texting a customer — passes through a deterministic policy gate
before it can happen, and the model never grants itself permission to act.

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
