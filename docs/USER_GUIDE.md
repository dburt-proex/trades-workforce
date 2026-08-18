# User Guide

This guide is for the business owner or office manager using Trades AI
Workforce day to day. It assumes no background in AI, software, or
governance — just what to type, what you'll see, and which decisions are
yours.

## The idea in one paragraph

You have an AI operations team led by a **Chief of Operations**. You tell the
Chief what needs to get done, in your own words. The Chief figures out the
steps, assigns them to the right specialist (front desk, sales, support,
reputation, or SMS follow-up), and gets moving. Routine, pre-approved work
goes out on its own. Anything sensitive, unusual, or costly stops and waits
for your OK. Everything is recorded.

## The four screens

### 1. Home
Your starting point. Shows a greeting, whether the system is in demo or live
mode, one big input box — **"What needs to get done?"** — a handful of
suggested requests, today's work at a glance, anything that needs your
attention, and recently completed work.

### 2. Chat (the Chief thread)
A conversation with the Chief. You type a request; the Chief replies in
plain language and shows structured cards for the work it's doing — not a
wall of logs. If it needs something from you (a missing detail, an
approval), it says so directly rather than guessing.

### 3. Approvals
Anything that isn't cleared for automatic action waits here. Each card
answers, in plain language:
- What will happen
- Who receives it
- Why it's being proposed
- Which customer or job it relates to
- The exact message or action, word for word
- What information was used to write it
- How urgent it is
- What happens if you decline
- Whether you can edit it before it goes out

### 4. Activity
A record of everything completed: messages sent, drafts created, leads
routed, follow-ups scheduled, approval decisions, anything blocked, and any
integration failures — each with the responsible specialist, a timestamp,
and the outcome. If you have admin or auditor access, an optional
**"Technical details"** section can be expanded on any entry for the
underlying decision ID, gate result, and policy version — you'll never need
it for daily use.

## What to type

The Chief understands plain requests. Examples that work out of the box:

1. "Follow up with every estimate open three days."
2. "Handle the missed calls from this morning."
3. "Find customers who haven't confirmed tomorrow's appointments."
4. "Respond to the negative review, but let me approve it first."
5. "Tell me which new leads need attention."
6. "Send review requests to customers whose jobs completed today."

You don't need to say which specialist should handle it, or how — that's the
Chief's job. If your request is too vague to act on safely, the Chief will
ask one specific question back rather than guess.

## What the statuses mean

| Status | Plain meaning |
|---|---|
| Ready | Understood, about to start |
| Working | In progress |
| Waiting for approval | Stopped for your decision — check Approvals |
| Waiting for information | The Chief needs one more detail from you before it can safely continue |
| Completed | Done |
| Stopped | You (or the Chief, on a serious problem) ended this item before completion |
| Failed | Could not complete — a plain-language reason is attached |

## How approvals work

When something needs your OK, you have four options:

- **Approve** — the exact action shown goes out, exactly as written.
- **Edit** — change the message or details; this creates a new version that
  goes back through the same safety check before anything sends. You always
  approve the version that actually goes out, never an earlier draft.
- **Decline** — nothing happens; the item is marked stopped with the reason
  given.
- **Stop the workflow** — end the whole request, not just one message, if
  circumstances have changed.

Approvals don't sit open forever. If one goes unanswered past its window, it
expires — the system will not act on stale consent. A fresh request would go
through the same check again.

## What the team will never do without you

Some things always wait for a person, no matter how routine the request
sounded:

- Anything custom — a message that isn't from an approved template
- A public reply to a negative review
- Discounts, pricing changes, or refund discussions
- Rescheduling that materially changes a commitment
- Anything involving a dispute or an upset customer
- A large batch of outbound messages at once
- Contacting a customer whose information looks uncertain or incomplete
- Contacting someone close to your contact-frequency limit
- Anything sensitive

And some things the team refuses outright — not judgment calls, hard stops:

- A real emergency (fire, gas, electrical, injury) — you'll be told to call
  911 or your emergency line, not routed through chat
- Threats of violence, or legal threats outside a reviewed workflow
- Discriminatory, deceptive, or harassing content
- Contacting someone who has opted out, or who never gave contact consent
- Making up records, reviews, or facts not in your business information
- Collecting payment without authorization
- Promising something outside your stated policies

## Getting started (onboarding)

The first time you sign in, a short setup walks you through the essentials —
nothing else:

- Company name and trade
- Service area and business hours
- Emergency-contact rules
- Services you offer
- Basic rules for qualifying a lead
- Who to escalate to when something needs a human
- The tone you want (friendly, professional, or plain)
- When review requests and follow-ups should go out
- Which communication systems are connected
- Which low-risk actions can run automatically — asked as plain yes/no
  questions, e.g. *"May the team automatically send appointment
  confirmations using an approved template?"* — never phrased as a
  technical permission

Sensible defaults are pre-filled; you're confirming or adjusting, not
starting from a blank form. You can change any of this later in Settings —
see **[ADMIN_GUIDE.md](ADMIN_GUIDE.md)**.
