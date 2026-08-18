# @tw/mcp — Trades Workforce MCP Server

Lets Claude (Desktop, Code, or any MCP client) operate the governed workforce.
**The MCP server is an authenticated HTTP client of the API** — CASA gates,
RBAC, hash-bound approvals, and the DecisionLedger apply to Claude exactly as
to the human console. Nothing in this layer can lower a gate.

## Capability model = which tokens you configure
| Env | Grants tools | Default |
|---|---|---|
| `TW_MCP_OPERATOR_TOKEN` | route / draft / halt | `dev-operator` |
| `TW_MCP_AUDITOR_TOKEN` | ledger read / verify | `dev-auditor` |
| `TW_MCP_APPROVER_TOKEN` | **approve / execute** | *unset → tools not registered* |

Setting the approver token delegates the approval click to the MCP client's
human tool-confirmation prompt — the exact `payloadHash` is visible in the call
the human confirms, preserving hash-bound approval semantics. Leave it unset
for the safe default: Claude drafts and audits; humans approve in the console.

## Tools
`workforce_health` · `workforce_route_trigger` · `workforce_generate_draft` ·
`workforce_halt_decision` · `workforce_get_ledger` · `workforce_verify_ledger`
· *(opt-in)* `workforce_approve_action` · `workforce_execute_action`

## Claude Desktop (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "trades-workforce": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/trades-workforce/mcp/src/index.ts"],
      "env": { "TW_API_BASE": "http://localhost:8080" }
    }
  }
}
```

## Claude Code
```bash
claude mcp add trades-workforce -e TW_API_BASE=http://localhost:8080 \
  -- npx tsx /absolute/path/trades-workforce/mcp/src/index.ts
```

Backend must be running (`npm start` at repo root). Test: `npm test -w mcp`
(9-test e2e: MCP client → MCP server → live API, including governance denials).
