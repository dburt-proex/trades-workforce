/**
 * Server configuration. Secrets live ONLY here (env) — never in the client
 * bundle, never in logs, never in API responses. Fail-closed in production.
 */
import { fileURLToPath } from "node:url";

export interface TenantIntegrationConfig {
  airtable: { baseId: string; tableId: string; fieldMap: Record<string, string> } | null;
  gmail: { refreshToken: string; clientId: string; clientSecret: string } | null;
}

export interface AuthToken { token: string; role: "viewer" | "operator" | "approver" | "admin" | "auditor"; tenantId: string; userId: string }

const env = (k: string, fallback = "") => (process.env[k] ?? fallback).trim();

export const CONFIG = {
  environment: env("TW_ENV", "development"),
  isProduction: env("TW_ENV") === "production",
  port: Number(env("PORT", "8080")),
  dataDir: env("TW_DATA_DIR", fileURLToPath(new URL("../../data", import.meta.url))),
  mockMode: env("TW_MOCK_MODE", env("ANTHROPIC_API_KEY") ? "false" : "true") === "true",
  anthropic: {
    apiKey: env("ANTHROPIC_API_KEY"),
    model: env("TW_MODEL_ID", "claude-sonnet-4-6"),
    baseUrl: env("ANTHROPIC_BASE_URL", "https://api.anthropic.com"),
    timeoutMs: Number(env("TW_MODEL_TIMEOUT_MS", "45000")),
  },
  promptVersion: "tw-prompts-1.0.0",
  rateLimit: {
    modelPerMin: Number(env("TW_RATE_MODEL_PER_MIN", "20")),
    writePerMin: Number(env("TW_RATE_WRITE_PER_MIN", "30")),
  },
  /** Hours before an un-executed ActionProposal (and any approval bound to it) expires. */
  approvalTtlHours: Number(env("TW_APPROVAL_TTL_HOURS", "24")),
  defaultTenantId: env("TW_TENANT_ID", "demo"),
};

/**
 * Auth tokens: TW_AUTH_TOKENS="token1:approver:tenantA:doobie,token2:auditor:tenantA:aud1"
 * Development default (mock) tokens are injected ONLY outside production.
 */
export function loadAuthTokens(): AuthToken[] {
  const raw = env("TW_AUTH_TOKENS");
  const parsed = raw
    ? raw.split(",").map(entry => {
        const [token, role, tenantId, userId] = entry.split(":");
        return { token, role: role as AuthToken["role"], tenantId, userId } as AuthToken;
      })
    : [];
  if (parsed.length === 0 && !CONFIG.isProduction) {
    return [
      { token: "dev-operator", role: "operator", tenantId: "demo", userId: "dev-op" },
      { token: "dev-approver", role: "approver", tenantId: "demo", userId: "dev-appr" },
      { token: "dev-admin", role: "admin", tenantId: "demo", userId: "dev-admin" },
      { token: "dev-auditor", role: "auditor", tenantId: "demo", userId: "dev-aud" },
    ];
  }
  return parsed;
}

/** Per-tenant integration allowlist config — destinations are fixed server-side. */
export function loadTenantIntegrations(): Record<string, TenantIntegrationConfig> {
  const airtableBase = env("TW_AIRTABLE_BASE_ID");
  const airtableTable = env("TW_AIRTABLE_TABLE_ID");
  const cfg: TenantIntegrationConfig = {
    airtable: airtableBase && airtableTable && env("AIRTABLE_PAT")
      ? {
          baseId: airtableBase,
          tableId: airtableTable,
          fieldMap: {
            customer: env("TW_AT_FIELD_CUSTOMER", "Customer"),
            triggerType: env("TW_AT_FIELD_TRIGGER", "Trigger Type"),
            agent: env("TW_AT_FIELD_AGENT", "Agent"),
            urgency: env("TW_AT_FIELD_URGENCY", "Urgency"),
            governance: env("TW_AT_FIELD_GOV", "Governance"),
            summary: env("TW_AT_FIELD_SUMMARY", "Summary"),
          },
        }
      : null,
    gmail: env("GMAIL_REFRESH_TOKEN") && env("GMAIL_CLIENT_ID") && env("GMAIL_CLIENT_SECRET")
      ? { refreshToken: env("GMAIL_REFRESH_TOKEN"), clientId: env("GMAIL_CLIENT_ID"), clientSecret: env("GMAIL_CLIENT_SECRET") }
      : null,
  };
  return { demo: cfg, [env("TW_TENANT_ID", "demo")]: cfg };
}

export function assertStartupSafe(): void {
  if (CONFIG.isProduction) {
    if (loadAuthTokens().length === 0) {
      throw new Error("TW_AUTH_TOKENS must be set in production. Refusing to start an unauthenticated control plane.");
    }
    if (CONFIG.mockMode) {
      throw new Error("TW_MOCK_MODE=true is not permitted in production.");
    }
  }
}
