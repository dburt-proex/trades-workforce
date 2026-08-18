# Integrations

Status of every external system this build can talk to. "Real" means it can
be pointed at your actual account, right now, with the credentials in
`.env.example`. "Mock" means it simulates the behavior for demo/dev — no
external calls, deterministic, and clearly labeled.

| Integration | Status | Scope | Notes |
|---|---|---|---|
| **Airtable** | Real | Create-record only, to one fixed base/table you configure | No update, delete, or read-back of other records — write-only logging to a destination you set once |
| **Gmail** | Real | Draft-only | The adapter exposes no send method at all — a created draft still requires a human to open Gmail and send it. This is a code-level guarantee, not a permission the app simply chooses not to use. |
| **SMS** | Mock/dev only | — | In mock mode, SMS actions succeed deterministically (`mock_sms`) for demo/testing. **In production, SMS returns `BLOCKED` / `INTEGRATION_NOT_CONFIGURED`** — there is no live SMS provider wired into this build. This is a disclosed, known limitation, not a silent gap. |
| **Anthropic (model)** | Real with a key / deterministic mock without | — | With `ANTHROPIC_API_KEY` set, classification and drafting are model-generated (schema-constrained, Zod-validated). Without a key, a deterministic mock classifier/drafter stands in — same interface, same governance gates, no external call. Production refuses to run in mock mode regardless. |

## Setup steps

### Airtable
1. Create (or choose) a base and table to receive logged activity.
2. Generate a Personal Access Token with write access to that base.
3. Set: `AIRTABLE_PAT`, `TW_AIRTABLE_BASE_ID`, `TW_AIRTABLE_TABLE_ID`.
4. Optional: rename the field mappings (`TW_AT_FIELD_CUSTOMER`,
   `TW_AT_FIELD_TRIGGER`, `TW_AT_FIELD_AGENT`, `TW_AT_FIELD_URGENCY`,
   `TW_AT_FIELD_GOV`, `TW_AT_FIELD_SUMMARY`) to match your table's column
   names — defaults assume columns named accordingly.

### Gmail
1. Create OAuth credentials in Google Cloud Console for a Gmail account you
   control.
2. Obtain a refresh token scoped to Gmail compose/draft access.
3. Set: `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`.
4. Every action this adapter can take creates a draft; sending is always a
   separate, human step inside Gmail itself.

### SMS (known limitation — not yet configurable)
There is no production SMS provider in this build. The governance rules for
SMS — consent (R-CONSENT-001), quiet hours (R-QUIET-001), frequency
(R-FREQ-001), and template requirements (R-TMPL-001 / R-AUTO-001) — are
specified in [GOVERNANCE.md](GOVERNANCE.md) and are designed to apply to
every SMS action regardless of whether a real carrier is attached `[to
verify at merge: rule pack test coverage]`. What's missing is the carrier
connection itself. Wiring a provider (Twilio is the recommended backlog item
— see [HANDOFF.md](../HANDOFF.md)) means adding a real adapter that:
- Authenticates with the provider using its own env-scoped credentials
- Returns real message IDs on success
- Reports provider failures as `FAILED`, not silently as `SUCCEEDED`
- Never changes what CASA already enforces (consent, quiet hours, frequency,
  templates) — the gate stays in front of the adapter, not inside it

Until then, any plan that would send an SMS in production reports the action
as blocked with a plain-language reason — it does not fail silently and it
does not fall back to mock behavior.

### Anthropic model
1. Set `ANTHROPIC_API_KEY`.
2. Optionally set `TW_MODEL_ID` to pin a specific model version (defaults to
   a pinned version if unset).
3. Leaving the key unset (or setting `TW_MOCK_MODE=true` outside production)
   runs the deterministic mock classifier/drafter instead — useful for
   demos, tests, and offline development. Production refuses to run in mock
   mode at all; see [DEPLOYMENT.md](DEPLOYMENT.md).
