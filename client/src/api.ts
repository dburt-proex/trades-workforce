/**
 * Typed backend client. The ONLY network surface in the browser is /api/* on
 * this origin — no provider endpoints, no credentials, no model config here.
 */

// ── types mirrored from server contracts (type-only; server validates) ──────
export type Gate = "ALLOW" | "REVIEW" | "HALT";
export type ActionType = "COPY" | "CREATE_GMAIL_DRAFT" | "CREATE_AIRTABLE_RECORD" | "SEND_SMS";
export type AgentId = "receptionist" | "inside_sales" | "support" | "reputation" | "sms_followup";
export type RoleName = "viewer" | "operator" | "approver" | "admin" | "auditor";

export interface BusinessProfile {
  businessName: string; services: string; serviceArea: string;
  pricingPolicies: string; hours: string;
  emergencyLine: string | null; warrantyPolicy: string | null;
  refundPolicy: string | null; reviewUrl: string | null;
  bookingAvailability: string | null; escalationContacts: string | null;
}
export interface Classification {
  agent: string; urgency: string; customerName: string | null;
  serviceType: string | null; sentiment: string; channel: string;
  riskSignals: string[]; rationale: string; suggestedHandoff: string | null;
  confidence: number;
}
export interface Casa {
  decisionId: string; gate: Gate; policyVersion: string;
  matchedRules: string[]; riskSignals: string[]; reasonCodes: string[];
  requiredApproverRole: string | null; missingEvidence: string[];
  allowedActions: string[]; prohibitedActions: string[];
}
export type Payload =
  | { kind: "copy"; text: string }
  | { kind: "gmail_draft"; to: string; subject: string; body: string }
  | { kind: "airtable_record"; fields: Record<string, string | number | boolean> }
  | { kind: "sms"; to: string; body: string };
export interface Action {
  actionId: string; type: ActionType;
  destination: string; payload: Payload; payloadHash: string;
  reversible: boolean; requiresApproval: boolean;
}
export interface Draft {
  customerMessage: string; internalNote: string | null; trendSignal: string | null;
  claims: Array<{ type: string; text: string; evidenceField: string | null }>;
  requiredEvidence: string[]; proposedActions: string[];
}
export interface IntegrationResult {
  status: "SUCCEEDED" | "FAILED" | "BLOCKED" | "DUPLICATE";
  actionId: string; provider: string; externalResourceId: string | null;
  verifiedAt: string; errorCode: string | null; sanitizedMessage: string;
}
export interface LedgerView {
  events: Array<Record<string, unknown>>;
  replay: { timeline: Array<{ eventType: string; timestamp: string; gate: string | null; reasonCodes: string[] | null }>; finalState: string; approvals: number };
  integrity: { valid: boolean; length: number; brokenAt: string | null };
}

// ── Final Product v1 shapes (mirrored from shared/src/contracts.ts; FROZEN) ─
export type WorkItemStatus =
  | "ready" | "working" | "waiting_approval" | "waiting_info"
  | "completed" | "stopped" | "failed";

export interface WorkItem {
  workItemId: string;
  tenantId: string;
  objective: string;
  assignedAgent: AgentId;
  coordinatingAgent: "chief_of_operations";
  status: WorkItemStatus;
  decisionId: string | null;
  customerName: string | null;
  customerId: string | null;
  jobId: string | null;
  nextAction: string | null;
  attentionRequired: boolean;
  outcome: string | null;
  failureReason: string | null;
  retryCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ChiefReply {
  understood: string;
  doing: string;
  completed: string[];
  needsApproval: string[];
  couldNot: string[];
  nextStep: string;
}

export interface ChiefMessageResponse {
  reply: ChiefReply;
  workItems: WorkItem[];
  pendingApprovals: number;
}

export interface ActivityEntry {
  at: string;
  kind: string; // message_sent | draft_created | approval_decision | blocked | failed | work_completed | lead_routed | followup_scheduled
  summary: string;
  agent: string | null;
  workItemId: string | null;
  decisionId: string | null;
  outcome: string | null;
}

export interface Suggestion { label: string; request: string }
export interface AttentionItem {
  kind: "approval" | "stopped" | "failed" | "info_needed";
  summary: string;
  workItemId: string | null;
  decisionId: string | null;
  actionId: string | null;
}
export interface ChiefSummary {
  greeting: string;
  mode: string;
  counts: { open: number; waitingApproval: number; completedToday: number; failed: number };
  suggestions: Suggestion[];
  attention: AttentionItem[];
  recent: ActivityEntry[];
}

export interface ApprovalCardView {
  decisionId: string;
  actionId: string;
  workItemId: string | null;
  title: string;
  whatWillHappen: string;
  recipient: string | null;
  why: string;
  customerOrJob: string | null;
  exactContent: string;
  informationUsed: string[];
  urgency: string;
  ifDeclined: string;
  editable: boolean;
  payloadHash: string;
  actionType: ActionType;
  destination: string;
  expiresAt: string | null;
  requiredApproverRole: RoleName | null;
  technical: {
    gate: Gate;
    matchedRules: string[];
    reasonCodes: string[];
    policyVersion: string;
  };
}

export interface TenantSettings {
  profile: BusinessProfile;
  trade: string;
  tone: "friendly" | "professional" | "plain";
  quietHours: { start: string; end: string };
  smsFrequencyPerWeek: number;
  followUpDays: number;
  reviewRequestDelayHours: number;
  automation: {
    confirmations: boolean;
    reviewRequests: boolean;
    followUps: boolean;
    crmLogging: boolean;
  };
  onboardingComplete: boolean;
}

export interface ApprovalDecisionRequest {
  decisionId: string;
  actionId: string;
  payloadHash: string;
  decision: "approve" | "decline" | "edit";
  rationale: string | null;
  editedPayload: Payload | null;
}

export interface DecideResponse {
  item: WorkItem | null;
  result: IntegrationResult | null;
  casa: Casa | null;
  declined?: boolean;
}

export interface WorkItemDetail {
  item: WorkItem;
  approvals: ApprovalCardView[];
  activity: ActivityEntry[];
}

// dev tokens (server-injected only outside production; replace via TW_AUTH_TOKENS)
export const ROLE_TOKENS: Record<string, string> = {
  operator: "dev-operator", approver: "dev-approver",
  admin: "dev-admin", auditor: "dev-auditor",
};

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number) { super(message); }
}

async function call<T>(path: string, opts: { method?: string; body?: unknown; role: string; idem?: string }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${ROLE_TOKENS[opts.role] ?? opts.role}`,
      ...(opts.idem ? { "idempotency-key": opts.idem } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const data = await res.json();
  if (!res.ok) throw new ApiError(data.code ?? "ERROR", data.error ?? `HTTP ${res.status}`, res.status);
  return data as T;
}

export const api = {
  health: () => fetch("/api/health").then(r => r.json()) as Promise<{ ok: boolean; mode: string }>,
  ready: () =>
    fetch("/api/ready").then(r => r.json().catch(() => ({ ready: false }))) as Promise<{ ready: boolean }>,

  // legacy console routes (kept for back-compat; not used by the primary UX)
  route: (trigger: string, triggerType: string, profile: BusinessProfile) =>
    call<{ decisionId: string; classification: Classification; casa: Casa }>("/workforce/route", { role: "operator", body: { trigger, triggerType, profile } }),
  draft: (decisionId: string) =>
    call<{ decisionId: string; draft: Draft; actions: Action[]; casa: Casa }>("/workforce/draft", { role: "operator", body: { decisionId } }),
  approve: (decisionId: string, actionId: string, payloadHash: string, rationale: string | null, editedPayload: Payload | null, role: "approver" | "admin") =>
    call<{ approval: { payloadHash: string; approverUserId: string }; casa: Casa; action: Action }>("/workforce/approve", { role, body: { decisionId, actionId, payloadHash, rationale, editedPayload } }),
  halt: (decisionId: string, reason: string) =>
    call<{ halted: boolean }>("/workforce/halt", { role: "operator", body: { decisionId, reason } }),
  execute: (kind: "airtable" | "gmail", decisionId: string, actionId: string, payloadHash: string, role: "approver" | "admin") =>
    call<IntegrationResult>(`/integrations/${kind}/${kind === "airtable" ? "log" : "draft"}`, { role, idem: `${decisionId}:${actionId}`, body: { decisionId, actionId, payloadHash } }),
  ledger: (decisionId: string) =>
    call<LedgerView>(`/ledger/${decisionId}`, { role: "auditor", method: "GET" }),

  // Final Product v1 routes (frozen in docs/IMPLEMENTATION_PLAN.md)
  chiefMessage: (text: string) =>
    call<ChiefMessageResponse>("/chief/message", { role: "operator", body: { text } }),
  chiefSummary: () =>
    call<ChiefSummary>("/chief/summary", { role: "operator", method: "GET" }),
  work: () =>
    call<{ items: WorkItem[] }>("/work", { role: "operator", method: "GET" }),
  workItem: (id: string) =>
    call<WorkItemDetail>(`/work/${encodeURIComponent(id)}`, { role: "operator", method: "GET" }),
  stopWork: (id: string, reason?: string) =>
    call<{ stopped: boolean; item: WorkItem }>(`/work/${encodeURIComponent(id)}/stop`, { role: "operator", body: reason ? { reason } : {} }),
  approvals: () =>
    call<{ items: ApprovalCardView[] }>("/approvals", { role: "operator", method: "GET" }),
  decide: (req: ApprovalDecisionRequest, role: "approver" | "admin" = "approver") =>
    call<DecideResponse>("/approvals/decide", {
      role,
      idem: `${req.decisionId}:${req.actionId}:${req.decision}:${req.payloadHash}`,
      body: req,
    }),
  activity: () =>
    call<{ items: ActivityEntry[] }>("/activity", { role: "operator", method: "GET" }),
  getSettings: () =>
    call<TenantSettings>("/settings", { role: "operator", method: "GET" }),
  putSettings: (s: TenantSettings) =>
    call<TenantSettings>("/settings", { role: "admin", method: "PUT", body: s }),
};

// ── client-side canonical hash (must match server shared/hash.ts) ───────────
function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalize((value as Record<string, unknown>)[k])}`).join(",")}}`;
}
export async function hashPayload(payload: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalize(payload));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}
