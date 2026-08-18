/**
 * Integration adapters (system_edit 6).
 * AirtableInteractionLogger: create ONE record in the server-configured
 *   base/table with a fixed field map. No table creation/deletion, no schema
 *   ops, no arbitrary destinations — the destination isn't even a parameter.
 * GmailDraftCreator: create DRAFT only. The adapter has no send method.
 *   Honest scope note: Google's gmail.compose scope technically permits send;
 *   send-prevention is enforced at this adapter layer + tests, and documented.
 * Success = verified provider resource ID from a structured response —
 * never model-authored confirmation text.
 */
import { randomUUID } from "node:crypto";
import { IntegrationResult, GmailDraftPayload, AirtableRecordPayload, SmsPayload } from "@tw/shared";
import { CONFIG, TenantIntegrationConfig } from "../config.js";
import type { z } from "zod";

type GmailPayload = z.infer<typeof GmailDraftPayload>;
type AirtablePayload = z.infer<typeof AirtableRecordPayload>;
type SmsPayloadT = z.infer<typeof SmsPayload>;

function result(partial: Omit<IntegrationResult, "verifiedAt">): IntegrationResult {
  return IntegrationResult.parse({ ...partial, verifiedAt: new Date().toISOString() });
}

// ── Airtable ─────────────────────────────────────────────────────────────────
export async function airtableCreateRecord(
  actionId: string,
  payload: AirtablePayload,
  cfg: TenantIntegrationConfig["airtable"],
): Promise<IntegrationResult> {
  if (CONFIG.mockMode) {
    return result({
      status: "SUCCEEDED", actionId, provider: "mock_airtable",
      externalResourceId: `mock_rec_${randomUUID().slice(0, 8)}`,
      errorCode: null, sanitizedMessage: "[MOCK] record created in configured table",
    });
  }
  if (!cfg) {
    return result({ status: "BLOCKED", actionId, provider: "airtable", externalResourceId: null, errorCode: "INTEGRATION_NOT_CONFIGURED", sanitizedMessage: "Airtable is not configured for this tenant" });
  }
  const url = `https://api.airtable.com/v0/${cfg.baseId}/${cfg.tableId}`; // fixed destination
  const res = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.AIRTABLE_PAT ?? ""}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ records: [{ fields: payload.fields }], typecast: true }),
  });
  const data = (await res.json()) as { records?: Array<{ id?: string }>; error?: { type?: string } };
  const recordId = data.records?.[0]?.id ?? null;
  if (!res.ok || !recordId) {
    return result({ status: "FAILED", actionId, provider: "airtable", externalResourceId: null, errorCode: data.error?.type ?? `HTTP_${res.status}`, sanitizedMessage: "Airtable create failed" });
  }
  // verification: provider returned a concrete record ID for the fixed table
  return result({ status: "SUCCEEDED", actionId, provider: "airtable", externalResourceId: recordId, errorCode: null, sanitizedMessage: `Record created in ${cfg.tableId}` });
}

// ── SMS ──────────────────────────────────────────────────────────────────────
/**
 * SMS dispatch. Mock mode returns a verified mock resource ID from the clearly
 * labeled mock_sms provider. Production has NO real SMS provider yet (Twilio is
 * backlog) and therefore BLOCKS with INTEGRATION_NOT_CONFIGURED — it never
 * pretends to send. The recipient number always comes from the secured store /
 * intake, never from model output (enforced upstream by payload construction).
 */
export async function smsSend(
  actionId: string,
  payload: SmsPayloadT,
  _cfg: null | undefined = null,
): Promise<IntegrationResult> {
  if (CONFIG.mockMode) {
    const last4 = payload.to.replace(/\D/g, "").slice(-4);
    return result({
      status: "SUCCEEDED", actionId, provider: "mock_sms",
      externalResourceId: `mock_sms_${randomUUID().slice(0, 8)}`,
      errorCode: null, sanitizedMessage: `[MOCK] SMS sent (to …${last4})`,
    });
  }
  return result({
    status: "BLOCKED", actionId, provider: "sms", externalResourceId: null,
    errorCode: "INTEGRATION_NOT_CONFIGURED",
    sanitizedMessage: "SMS sending is not configured for this environment",
  });
}

// ── Gmail ────────────────────────────────────────────────────────────────────
async function gmailAccessToken(cfg: NonNullable<TenantIntegrationConfig["gmail"]>): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: cfg.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = (await res.json()) as { access_token?: string; error?: string };
  if (!res.ok || !data.access_token) throw new Error(`GMAIL_AUTH_FAILED:${data.error ?? res.status}`);
  return data.access_token;
}

function buildMime(p: GmailPayload): string {
  const msg = [`To: ${p.to}`, `Subject: ${p.subject}`, "Content-Type: text/plain; charset=UTF-8", "", p.body].join("\r\n");
  return Buffer.from(msg, "utf8").toString("base64url");
}

export async function gmailCreateDraft(
  actionId: string,
  payload: GmailPayload,
  cfg: TenantIntegrationConfig["gmail"],
): Promise<IntegrationResult> {
  // recipient hard checks — defense in depth beyond schema + CASA
  const to = payload.to.toLowerCase();
  if (to.endsWith(".invalid") || to.includes("placeholder")) {
    return result({ status: "BLOCKED", actionId, provider: CONFIG.mockMode ? "mock_gmail" : "gmail", externalResourceId: null, errorCode: "INVALID_RECIPIENT", sanitizedMessage: "Draft blocked: unverified recipient" });
  }
  if (CONFIG.mockMode) {
    return result({
      status: "SUCCEEDED", actionId, provider: "mock_gmail",
      externalResourceId: `mock_draft_${randomUUID().slice(0, 8)}`,
      errorCode: null, sanitizedMessage: `[MOCK] draft created (to ${payload.to})`,
    });
  }
  if (!cfg) {
    return result({ status: "BLOCKED", actionId, provider: "gmail", externalResourceId: null, errorCode: "INTEGRATION_NOT_CONFIGURED", sanitizedMessage: "Gmail is not configured for this tenant" });
  }
  const token = await gmailAccessToken(cfg);
  // drafts.create ONLY. This adapter intentionally has no send capability.
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ message: { raw: buildMime(payload) } }),
  });
  const data = (await res.json()) as { id?: string; error?: { status?: string } };
  if (!res.ok || !data.id) {
    return result({ status: "FAILED", actionId, provider: "gmail", externalResourceId: null, errorCode: data.error?.status ?? `HTTP_${res.status}`, sanitizedMessage: "Gmail draft creation failed" });
  }
  return result({ status: "SUCCEEDED", actionId, provider: "gmail", externalResourceId: data.id, errorCode: null, sanitizedMessage: `Draft ${data.id} created (not sent)` });
}
