/**
 * Trades AI Workforce — MCP server.
 * Exposes the governed pipeline as tools. This server is an authenticated
 * CLIENT of the workforce HTTP API: CASA gating, RBAC, hash-bound approvals,
 * and the DecisionLedger apply to every tool call exactly as they do to the
 * human console. Nothing here can bypass or lower a gate.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { MCP_CONFIG, approvalEnabled } from "./config.js";
import { apiCall, WorkforceApiError } from "./client.js";

// ── demo default profile (fictional; override per-call) ─────────────────────
const DEFAULT_PROFILE = {
  businessName: "Hartline Plumbing & Heating",
  services: "plumbing repair, water heaters, furnace & AC service, drain cleaning",
  serviceArea: "Rochester MN + 25 miles",
  pricingPolicies: "Service call $189 (waived if work proceeds). Water heater install from $1,850.",
  hours: "Mon-Sat 7am-6pm",
  emergencyLine: "507-555-0100" as string | null,
  warrantyPolicy: "1 year parts and labor on all installs" as string | null,
  refundPolicy: null as string | null,
  reviewUrl: "https://g.page/hartline/review" as string | null,
  bookingAvailability: null as string | null,
  escalationContacts: "On-call lead: Tony" as string | null,
};

const profileShape = {
  businessName: z.string().optional(), services: z.string().optional(),
  serviceArea: z.string().optional(), pricingPolicies: z.string().optional(),
  hours: z.string().optional(), emergencyLine: z.string().nullable().optional(),
  warrantyPolicy: z.string().nullable().optional(), refundPolicy: z.string().nullable().optional(),
  reviewUrl: z.string().nullable().optional(), bookingAvailability: z.string().nullable().optional(),
  escalationContacts: z.string().nullable().optional(),
};

function ok(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload as Record<string, unknown>,
  };
}
function err(e: unknown) {
  const w = e instanceof WorkforceApiError ? e : new WorkforceApiError("UNEXPECTED", String(e), 0);
  const hint =
    w.code === "APPROVAL_REQUIRED" ? "This action is gated. Use workforce_approve_action first (if enabled), or ask the human to approve in the console." :
    w.code === "ROLE_FORBIDDEN" ? "The configured token lacks this role. Approval tools require TW_MCP_APPROVER_TOKEN." :
    w.code === "APPROVAL_HASH_MISMATCH" || w.code === "HASH_MISMATCH" ? "The payload changed. Re-run workforce_generate_draft and use the new payloadHash." :
    w.code === "DECISION_HALTED" ? "This decision was halted; no further execution is permitted." :
    w.code === "BACKEND_UNREACHABLE" ? "Start the backend (npm start) or set TW_API_BASE." : "";
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ error: w.code, message: w.message, hint }, null, 2) }],
    isError: true,
  };
}

export function buildMcpServer(): McpServer {
  const server = new McpServer({ name: "trades-workforce", version: "1.0.0" });

  server.registerTool(
    "workforce_health",
    {
      title: "Workforce health",
      description: "Check backend connectivity and whether it runs in mock or live model mode. Call first if other tools fail.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        const res = await fetch(`${MCP_CONFIG.apiBase}/api/health`);
        return ok({ ...(await res.json()), apiBase: MCP_CONFIG.apiBase, approvalToolsEnabled: approvalEnabled() });
      } catch (e) { return err(new WorkforceApiError("BACKEND_UNREACHABLE", (e as Error).message, 0)); }
    },
  );

  server.registerTool(
    "workforce_route_trigger",
    {
      title: "Route a business trigger",
      description:
        "Submit an incoming trigger (voicemail transcript, email, review, SMS, CRM event) for classification and CASA pre-draft governance. Returns decisionId, the routed agent, and the gate: ALLOW proceeds freely; REVIEW requires human/approver sign-off before external writes; HALT prohibits external automation (safety). The gate is deterministic server policy — it cannot be argued with or overridden from here. Profile fields override the fictional Hartline demo profile; set a field to null to mark evidence ABSENT (agents then cannot claim it).",
      inputSchema: {
        trigger: z.string().min(1).max(8000).describe("Raw trigger text, e.g. 'Voicemail: water coming through my kitchen ceiling…'"),
        triggerType: z.string().max(120).default("manual").describe("Source label, e.g. 'email', 'missed call (voicemail)', 'public review', 'job complete'"),
        profile: z.object(profileShape).optional().describe("Partial business-profile override merged over the demo profile"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ trigger, triggerType, profile }) => {
      try {
        const merged = { ...DEFAULT_PROFILE, ...(profile ?? {}) };
        const out = await apiCall<{ decisionId: string; classification: unknown; casa: { gate: string } }>({
          path: "/workforce/route", token: MCP_CONFIG.operatorToken,
          body: { trigger, triggerType, profile: merged },
        });
        return ok(out);
      } catch (e) { return err(e); }
    },
  );

  server.registerTool(
    "workforce_generate_draft",
    {
      title: "Generate agent draft + exact action payloads",
      description:
        "For an existing decisionId, generate the routed agent's draft and the EXACT action payloads with their payloadHash values, plus the execution-stage CASA verdict. customerMessage is the only outbound content; internalNote/trendSignal never leave the business. Actions listed in casa.prohibitedActions cannot execute; casa.missingEvidence lists UNKNOWN_DATA profile fields blocking external writes. Approval (when required) binds to payloadHash exactly as returned here.",
      inputSchema: { decisionId: z.string().min(1).describe("From workforce_route_trigger") },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ decisionId }) => {
      try {
        return ok(await apiCall({ path: "/workforce/draft", token: MCP_CONFIG.operatorToken, body: { decisionId } }));
      } catch (e) { return err(e); }
    },
  );

  server.registerTool(
    "workforce_halt_decision",
    {
      title: "Halt a decision",
      description: "Permanently halt a decision: no further approvals or executions. Use when a trigger should be handled entirely by a human. Irreversible for the decision.",
      inputSchema: {
        decisionId: z.string().min(1),
        reason: z.string().max(300).default("HALTED_VIA_MCP"),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ decisionId, reason }) => {
      try {
        return ok(await apiCall({ path: "/workforce/halt", token: MCP_CONFIG.operatorToken, body: { decisionId, reason } }));
      } catch (e) { return err(e); }
    },
  );

  server.registerTool(
    "workforce_get_ledger",
    {
      title: "Read decision ledger (replay)",
      description: "Auditor view of one decision: full event timeline reconstructed from the append-only hash-chained ledger, executed actions with verified external resource IDs, and chain integrity status.",
      inputSchema: { decisionId: z.string().min(1) },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ decisionId }) => {
      try {
        const out = await apiCall<{ replay: unknown; integrity: unknown }>({
          path: `/ledger/${encodeURIComponent(decisionId)}`, method: "GET", token: MCP_CONFIG.auditorToken,
        });
        return ok({ replay: out.replay, integrity: out.integrity });
      } catch (e) { return err(e); }
    },
  );

  server.registerTool(
    "workforce_verify_ledger",
    {
      title: "Verify ledger chain integrity",
      description: "Walk the tenant's entire hash chain. valid=false with brokenAt indicates tampering or corruption.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        return ok(await apiCall({ path: "/ledger/verify", method: "GET", token: MCP_CONFIG.auditorToken }));
      } catch (e) { return err(e); }
    },
  );

  // ── OPT-IN approval capability ────────────────────────────────────────────
  if (approvalEnabled()) {
    server.registerTool(
      "workforce_approve_action",
      {
        title: "Approve an exact action payload",
        description:
          "Approve ONE action by its exact payloadHash from workforce_generate_draft. The approval is cryptographically bound to that hash and the current policy version; any payload or policy change invalidates it. No edit path via MCP — edits happen in the human console. Only registered because TW_MCP_APPROVER_TOKEN is configured; the MCP client's human confirmation of this tool call IS the human approval step, so state the hash and content plainly when asking.",
        inputSchema: {
          decisionId: z.string().min(1),
          actionId: z.string().min(1),
          payloadHash: z.string().length(64).describe("Exact 64-char hash from workforce_generate_draft"),
          rationale: z.string().max(500).nullable().default(null),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async ({ decisionId, actionId, payloadHash, rationale }) => {
        try {
          return ok(await apiCall({
            path: "/workforce/approve", token: MCP_CONFIG.approverToken,
            body: { decisionId, actionId, payloadHash, rationale, editedPayload: null },
          }));
        } catch (e) { return err(e); }
      },
    );

    server.registerTool(
      "workforce_execute_action",
      {
        title: "Execute an approved action",
        description:
          "Dispatch an approved action to its allowlisted adapter: 'airtable' creates one record in the server-configured table; 'gmail' creates a DRAFT only (the adapter has no send capability). Returns the verified provider resource ID, or BLOCKED/APPROVAL_REQUIRED if governance disallows. Duplicate calls return DUPLICATE without a second write. COPY actions have no server execution.",
        inputSchema: {
          decisionId: z.string().min(1),
          actionId: z.string().min(1),
          payloadHash: z.string().length(64),
          integration: z.enum(["airtable", "gmail"]).describe("Adapter matching the action type"),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
      },
      async ({ decisionId, actionId, payloadHash, integration }) => {
        try {
          return ok(await apiCall({
            path: integration === "airtable" ? "/integrations/airtable/log" : "/integrations/gmail/draft",
            token: MCP_CONFIG.approverToken, idem: `mcp:${decisionId}:${actionId}`,
            body: { decisionId, actionId, payloadHash },
          }));
        } catch (e) { return err(e); }
      },
    );
  }

  return server;
}
