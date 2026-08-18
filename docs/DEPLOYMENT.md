# Deployment

## Render (recommended path)

`render.yaml` at the repo root defines one web service:

- **Build**: `npm install && npm run build`
- **Start**: `npm start`
- **Health check**: `/api/health`
- **Persistent disk**: 1GB mounted at `/var/data`, with `TW_DATA_DIR` pointed
  at it — this is what makes the ledger and settings/work state survive a
  redeploy or restart.

Deploying is: connect the repo to Render, let it read `render.yaml`, then
fill in the secrets it marks `sync: false` in the Render dashboard — they are
not committed to the repo.

## Health & readiness endpoints

- `GET /api/health` — existing liveness check; this is what Render's
  `healthCheckPath` polls.
- `GET /api/ready` — readiness check distinct from liveness: returns 200
  `{ready:true}` only if the ledger directory is writable and settings are
  loadable, else 503. No auth required. Useful for a load balancer or
  orchestration platform that wants to hold traffic until the data directory
  is actually usable, not just the process running. Verified: returns
  `{ready:true}` on a healthy mock boot.

## Required environment variables

| Variable | Required in production | Notes |
|---|---|---|
| `TW_ENV` | Yes — must be `production` | Enables production refusals (below) |
| `TW_AUTH_TOKENS` | Yes | `token:role:tenantId:userId`, comma-separated. No default in production — startup refuses without at least one. |
| `ANTHROPIC_API_KEY` | Yes, to run live (non-mock) | Without it, mock mode would be implied — and production refuses to run in mock mode, so this is effectively required to start at all in production. |
| `TW_MODEL_ID` | No | Defaults to the pinned model version |
| `AIRTABLE_PAT`, `TW_AIRTABLE_BASE_ID`, `TW_AIRTABLE_TABLE_ID` | Only if using the Airtable adapter | See [INTEGRATIONS.md](INTEGRATIONS.md) |
| `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` | Only if using the Gmail adapter | Draft-only; see INTEGRATIONS.md |
| `TW_DATA_DIR` | Yes, in any persistent deployment | Where the ledger + settings/work JSON live; must point at a persistent disk |
| `TW_APPROVAL_TTL_HOURS` | No | Approval expiry window; defaults to 24h. Listed in `render.yaml`. |
| `TW_TENANT_ID`, `TW_RATE_MODEL_PER_MIN`, `TW_RATE_WRITE_PER_MIN` | No | Tenant default + rate-limit tuning; sensible defaults apply |

## Production refusals (by design, not a bug)

The server will not start in production if:
- `TW_AUTH_TOKENS` is empty or unset
- Mock mode is active (`TW_MOCK_MODE=true`, or implied by a missing
  `ANTHROPIC_API_KEY`)

This is intentional: a production deployment with no real auth or running on
simulated integrations is a governance failure, not a degraded-but-working
state, so the system refuses to boot rather than silently operate unsafely.

## Backup & recovery

Everything durable lives under `TW_DATA_DIR`:

```
{dataDir}/
  ledger.{tenant}.jsonl     — append-only, hash-chained decision history (the record of truth)
  settings.{tenant}.json    — current tenant settings
  work.{tenant}.json        — current work-item snapshot (rebuildable convenience state)
```

**Backup strategy**: copy the entire `dataDir` on a schedule (Render disk
snapshots, or a cron job copying to object storage). Because the ledger is
append-only JSONL, incremental backup (copy only new lines since the last
backup) is safe — you cannot corrupt history by re-copying.

**Restore steps**:
1. Provision a fresh disk (or Render service) with `TW_DATA_DIR` pointed at
   an empty mount.
2. Copy the backed-up `dataDir` contents into place, preserving filenames
   (ledger/settings/work files are named per tenant).
3. Start the service normally (`npm start`).
4. Re-verify ledger integrity before trusting the restored history: call
   `GET /api/ledger/verify` (or the per-tenant equivalent) and confirm
   `valid: true` before resuming normal operation.
5. If `settings.{tenant}.json` or `work.{tenant}.json` were lost or are
   stale, they regenerate with defaults / rebuild from user action
   respectively — only the ledger is treated as unrecoverable if lost.

**What backup does not need to cover**: nothing sensitive lives outside
`dataDir` — secrets are environment variables managed by the platform
(Render), never written to disk by the app itself.
