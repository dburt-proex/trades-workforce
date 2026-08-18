# Admin Guide

Settings, roles, and access control for whoever administers Trades AI
Workforce for the business. Day-to-day use is covered in
[USER_GUIDE.md](USER_GUIDE.md); this guide is for setup and ongoing
configuration.

## Settings reference

All settings apply to how the Chief and specialists behave for the business.
Every automation control is phrased as a plain yes/no permission, not a
technical capability.

| Setting | Options | Default | What it controls |
|---|---|---|---|
| Tone | friendly / professional / plain | professional | The voice used in drafted messages |
| Quiet hours | start / end time | 21:00–08:00 | No outbound SMS is sent inside this window — enforced by policy, not just the interface |
| Contact frequency | 1–14 per week | 3 | Maximum times a customer is contacted per week before further contact needs approval |
| Follow-up timing | 1–30 days | 3 days | How long an estimate sits open before a follow-up is proposed |
| Review-request delay | 0–168 hours | 24 hours | How long after a job is marked complete before a review request is proposed |
| Automation: confirmations | on/off | on | *"May the team automatically send appointment confirmations using an approved template?"* |
| Automation: review requests | on/off | on | *"May the team automatically send review requests after a completed job?"* |
| Automation: follow-ups | on/off | off | *"May the team automatically send estimate follow-ups without asking each time?"* |
| Automation: CRM logging | on/off | on | *"May the team log activity to your CRM/Airtable automatically?"* |

Turning an automation toggle off doesn't stop the Chief from doing the
underlying work — it means the resulting action lands in Approvals instead
of going out on its own. Quiet hours, frequency limits, and template rules
are enforced by the policy engine itself, not only the interface, so they
hold no matter which route a request comes through (chat, API, or MCP). See
[GOVERNANCE.md](GOVERNANCE.md) for the rule IDs behind each control.

## Roles

| Role | Can do |
|---|---|
| **Operator** | Talk to the Chief, view work items and outcomes. Cannot approve a restricted action. |
| **Approver** | Everything Operator can do, plus review and decide on approvals within their authority. |
| **Administrator** | Everything above, plus configure company info, users, integrations, templates, and automation settings. |
| **Auditor** | Read-only access to decisions, approvals, evidence, policy, and the ledger. Cannot act or approve. |

A user can hold more than one role. A fifth role, **viewer**, predates this
build as a minimal read-only baseline; the four roles above are what matter
for daily operation. Role checks are explicit at every action — no role
promotes itself.

One rule with no exception: **the system itself can never hold approval
authority.** The Chief of Operations is not a valid approver identity under
any circumstance, regardless of how roles are assigned.

## Dev tokens vs. production tokens

Outside production, four dev tokens are active automatically — no setup
required: `dev-operator`, `dev-approver`, `dev-admin`, `dev-auditor`. They let
you try every role during setup or a demo without configuring anything.

In production, you set real tokens via `TW_AUTH_TOKENS` — a comma-separated
list, each entry formatted:

```
token:role:tenantId:userId
```

Example:
```
TW_AUTH_TOKENS=s3cretA:approver:hartline:doobie,s3cretB:auditor:hartline:aud1
```

Valid roles: `viewer | operator | approver | admin | auditor`. Issue one
token per real person — don't share tokens across people, since the ledger
records the acting identity from the token used. Production refuses to start
without at least one valid token configured; see
[DEPLOYMENT.md](DEPLOYMENT.md).

## Technical-details disclosure

Admin and auditor roles can expand a **"Technical details"** accordion on
Activity and Approvals entries — collapsed by default, never required for
normal use. It shows: decision ID, gate result (ALLOW/REVIEW/HALT), policy
version, payload hash, approval identity, ledger verification status, and
tool/adapter metadata. This is the same evidence an auditor could pull
directly from the ledger, surfaced in the interface instead of raw files.

## Demo data isolation

Demo mode seeds realistic sample data — customers, jobs, estimates,
appointments, missed calls, leads, and reviews, including at least one
opted-out customer and one negative review — so every screen has something
to show. Seeded records are clearly labeled `[DEMO]`.

This seed data is mock/dev only. In production mode the store starts empty
regardless of code path — there is no scenario where demo records reach a live
business's data. Verified by test (`demo store seeds NOTHING in production`).
