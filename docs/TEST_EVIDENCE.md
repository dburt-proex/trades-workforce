# Test Evidence

## Baseline (verified 2026-07-17, Windows, node 24.16 / npm 11.13)

These numbers are from the verified pre-orchestrator baseline and are not
placeholders.

| Check | Command | Result |
|---|---|---|
| Build | `npm run build` | Passes — client tsc + vite, 32 modules |
| Typecheck | `npm run typecheck` | Passes — server, shared, mcp |
| Tests | `npm test` | **39/39 passing** — 30 server + 9 mcp |
| Server test breakdown | (within `npm run test -w server`) | 21 CASA unit/adversarial · 7 pipeline/ledger/e2e/tenant/replay · 2 bundle scans |
| MCP test breakdown | (within `npm run test -w mcp`) | 9 e2e: MCP client → MCP server → live ephemeral backend, including governance denials |
| Server boot (mock mode) | `npm start` (no `ANTHROPIC_API_KEY`) | `/api/health` → `{ok, mode:"mock", env:"development"}` |
| Windows path fix | — | `.pathname` → `fileURLToPath` corrected in `server/src/config.ts`, `server/src/app.ts` |

Two defects were found and fixed during the MCP e2e hardening pass that
produced the 39-test baseline: an idempotency-middleware bug that cached
error responses (letting a stale 403 replay after approval — now only 2xx is
cached), and a `SAFETY_WATER` detector gap ("water is pouring" auxiliary-verb
phrasing was missed).

## Final result (verified 2026-07-18, Windows, node 24.16 / npm 11.13)

| Check | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | **Passes** — server, shared, mcp |
| Tests | `npm test` | **76/76 passing** — 67 server + 9 mcp |
| Build | `npm run build` | **Passes** — client tsc + vite |
| Server test files | `npm run test -w server` | client-scan (2) · casa (21) · pipeline (7) · **orchestrator (37, new)** = 67 |

The orchestrator suite (`server/test/orchestrator.test.ts`, 37 tests) is the new
coverage for this build. Existing 30 server + 9 mcp tests still pass unchanged
(no assertions weakened; the only edit to an existing file was correcting the
client-scan test's own Windows path helper).

## New coverage — final product v1

Verified by `server/test/orchestrator.test.ts` unless noted. Live API smoke
tests (below) corroborate the end-to-end HTTP paths.

| Category | Requirement | Status |
|---|---|---|
| Agent routing / intent | 14 intents parse to the right handler (incl. unknown→question) | ✅ `Chief intent parser` (14 cases) |
| Chief delegation | Objective → WorkItems → specialist pipeline per item | ✅ review/estimate/negative-review/missed-call flows |
| CASA ALLOW | Consented + in-window + approved template + automation on → ALLOW | ✅ `rule pack › clean … → ALLOW` |
| R-CONSENT-001 | Opted-out → HALT + prohibit | ✅ direct + `opt-out estimate is stopped` |
| R-QUIET-001 | SMS in quiet hours → REVIEW | ✅ direct rule test + `withinQuietHours` unit |
| R-FREQ-001 | At/over frequency limit → REVIEW | ✅ direct rule test |
| R-TMPL-001 | Outbound w/o approved template → REVIEW | ✅ direct rule test |
| R-AUTO-001 | Template send, owner automation off → REVIEW | ✅ direct + `does not auto-send when …` |
| R-VOL-001 | >10 planned outbound → REVIEW | ✅ direct rule test |
| Legacy path unaffected | No context → 1.1.0 pack never fires | ✅ `legacy path … does not fire` |
| Exact-payload binding | Approval binds to sha256(payload); wrong hash rejected | ✅ approve test + existing pipeline suite |
| Mutation invalidation | Edit re-hashes + re-evaluates, prior approval void | ✅ existing pipeline suite (`APPROVAL_HASH_MISMATCH`) |
| Approval expiration | Past `expiresAt` → APPROVAL_INVALID + `APPROVAL_EXPIRED` ledgered | ✅ `expired proposal cannot be approved` |
| Self-approval prohibition | Chief/system actor approve → `SELF_APPROVAL_FORBIDDEN` | ✅ `the Chief … can never approve` |
| Decline | Declined action refused for execution, `APPROVAL_DECLINED` ledgered | ✅ `a declined action is refused` |
| Tenant isolation | Non-demo tenant sees empty world; cross-tenant approve → `DECISION_NOT_FOUND` | ✅ `tenant isolation` (2 tests) |
| Emergency escalation | `emergency_passthrough` → stopped + escalation next step, no send | ✅ `emergency is stopped and escalated` |
| Production config refusal | No tokens in production → refuse to start | ✅ `production refuses to start …` |
| Mock-adapter production refusal | Demo store seeds nothing in production | ✅ `demo store seeds NOTHING in production` |
| Ledger continuity | New `WORK_ITEM_*`/`APPROVAL_DECLINED`/`APPROVAL_EXPIRED` events chain; tamper detected | ✅ orchestrator ledger asserts + existing `ledger integrity` |

## Live API smoke test (mock mode, `npm start`, verified 2026-07-18)

| Flow | Request | Observed |
|---|---|---|
| Health / readiness | `GET /api/health`, `/api/ready` | `{ok, mode:"mock"}` · `{ready:true}` |
| Home summary | `GET /api/chief/summary` | greeting + 6 plain-language suggestions |
| Review requests (ALLOW) | "Send review requests to customers whose jobs were completed today" | 2 items **completed**, `mock_sms` sends, 0 approvals needed |
| Negative review (REVIEW) | "Respond to the negative review, but let me approve it first" | item **waiting_approval**, card with all 9 fields |
| Approve → execute | `POST /api/approvals/decide` (approver) | `SUCCEEDED`, item advanced |
| Estimate follow-up + opt-out | "Follow up with every estimate open three days" | 2 waiting_approval, 1 **stopped** (Dana, opted out — plain reason) |
| Emergency (HALT) | "water is pouring through my ceiling right now" | **stopped**; next step → on-call lead + 911 |
| Ledger | `GET /api/ledger/verify` (auditor) | `valid=true`, 155 events |

## Not covered by automated tests (honest gaps)

- **Frontend**: no client test suite exists; the React UI is verified by
  `tsc --noEmit`, production build, and manual browser inspection (onboarding +
  home rendered, light theme, plain language) — not by automated interaction or
  automated accessibility assertions.
- **Real SMS/review-platform delivery**: only the mock adapter path is exercised;
  production SMS returns `BLOCKED INTEGRATION_NOT_CONFIGURED` by design (Twilio
  wiring is backlog — see `docs/INTEGRATIONS.md`).
- **Retry limit / high-volume (>10) live path**: rule logic is unit-tested; the
  demo store does not seed a >10-recipient campaign, so the cap is proven by the
  R-VOL-001 direct test, not an end-to-end campaign.
