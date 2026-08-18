import { z } from "zod";

// ── enums ────────────────────────────────────────────────────────────────────
export const AgentId = z.enum(["receptionist", "inside_sales", "support", "reputation", "sms_followup"]);
export type AgentId = z.infer<typeof AgentId>;

export const Urgency = z.enum(["low", "medium", "high", "emergency"]);
export const Sentiment = z.enum(["positive", "neutral", "negative"]);
export const Channel = z.enum(["phone", "sms", "email", "review_reply", "internal"]);
export const Gate = z.enum(["ALLOW", "REVIEW", "HALT"]);
export type Gate = z.infer<typeof Gate>;

export const ActionType = z.enum(["COPY", "CREATE_GMAIL_DRAFT", "CREATE_AIRTABLE_RECORD", "SEND_SMS"]);
export type ActionType = z.infer<typeof ActionType>;

export const Role = z.enum(["viewer", "operator", "approver", "admin", "auditor"]);
export type Role = z.infer<typeof Role>;

export const IntegrationStatus = z.enum(["SUCCEEDED", "FAILED", "BLOCKED", "DUPLICATE"]);

// ── BusinessProfile (system_edit 3) ─────────────────────────────────────────
export const BusinessProfile = z.object({
  businessName: z.string().min(1),
  services: z.string().min(1),
  serviceArea: z.string().min(1),
  pricingPolicies: z.string().min(1),
  hours: z.string().min(1),
  emergencyLine: z.string().nullable().default(null),
  warrantyPolicy: z.string().nullable().default(null),
  refundPolicy: z.string().nullable().default(null),
  reviewUrl: z.string().url().nullable().default(null),
  bookingAvailability: z.string().nullable().default(null),
  escalationContacts: z.string().nullable().default(null),
});
export type BusinessProfile = z.infer<typeof BusinessProfile>;

// evidence fields a claim may reference
export const EvidenceField = z.enum([
  "pricingPolicies", "serviceArea", "warrantyPolicy", "refundPolicy",
  "emergencyLine", "reviewUrl", "bookingAvailability", "hours", "escalationContacts",
]);
export type EvidenceField = z.infer<typeof EvidenceField>;

// ── RoutingClassification (system_edit 3) ────────────────────────────────────
export const RoutingClassification = z.object({
  agent: AgentId,
  urgency: Urgency,
  customerName: z.string().nullable(),
  serviceType: z.string().nullable(),
  sentiment: Sentiment,
  channel: Channel,
  riskSignals: z.array(z.string()),
  rationale: z.string().min(1),
  suggestedHandoff: AgentId.nullable(),
  confidence: z.number().min(0).max(1),
});
export type RoutingClassification = z.infer<typeof RoutingClassification>;

// ── Claims & AgentDraft ──────────────────────────────────────────────────────
export const Claim = z.object({
  type: z.enum(["price", "service_area", "warranty", "refund", "emergency_contact", "review_link", "availability", "hours", "other"]),
  text: z.string(),
  evidenceField: EvidenceField.nullable(),
});
export type Claim = z.infer<typeof Claim>;

export const AgentDraft = z.object({
  customerMessage: z.string().min(1),
  internalNote: z.string().nullable(),
  trendSignal: z.string().nullable(),
  claims: z.array(Claim),
  requiredEvidence: z.array(EvidenceField),
  proposedActions: z.array(ActionType),
});
export type AgentDraft = z.infer<typeof AgentDraft>;

// ── ActionProposal (payloads are exact; hash binds approval) ────────────────
export const GmailDraftPayload = z.object({
  kind: z.literal("gmail_draft"),
  to: z.string().email(),
  subject: z.string().min(1),
  body: z.string().min(1),
});
export const AirtableRecordPayload = z.object({
  kind: z.literal("airtable_record"),
  fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
});
export const CopyPayload = z.object({ kind: z.literal("copy"), text: z.string().min(1) });
export const SmsPayload = z.object({
  kind: z.literal("sms"),
  to: z.string().min(7),          // phone from secured store/intake, never model output
  body: z.string().min(1).max(480),
});
export const ActionPayload = z.discriminatedUnion("kind", [GmailDraftPayload, AirtableRecordPayload, CopyPayload, SmsPayload]);
export type ActionPayload = z.infer<typeof ActionPayload>;

export const ActionProposal = z.object({
  actionId: z.string().min(1),
  type: ActionType,
  destination: z.string(),           // e.g. "airtable:appX/tblY" | "gmail:drafts" | "clipboard"
  payload: ActionPayload,
  payloadHash: z.string().length(64),
  reversible: z.boolean(),
  requiresApproval: z.boolean(),
  // Final Product v1 (docs/IMPLEMENTATION_PLAN.md) — additive, defaulted
  purpose: z.string().default(""),
  originatingAgent: AgentId.nullable().default(null),
  workItemId: z.string().nullable().default(null),
  customerId: z.string().nullable().default(null),
  jobId: z.string().nullable().default(null),
  sensitivity: z.enum(["routine", "sensitive"]).default("routine"),
  templateId: z.string().nullable().default(null),
  expiresAt: z.string().nullable().default(null),
  uncertaintyFlags: z.array(z.string()).default([]),
  confidence: z.number().min(0).max(1).nullable().default(null),
});
export type ActionProposal = z.infer<typeof ActionProposal>;

// ── CASA decision output (system_edit 2) ─────────────────────────────────────
export const CasaDecision = z.object({
  decisionId: z.string(),
  gate: Gate,
  policyVersion: z.string(),
  matchedRules: z.array(z.string()),
  riskSignals: z.array(z.string()),
  reasonCodes: z.array(z.string()),
  requiredApproverRole: Role.nullable(),
  missingEvidence: z.array(EvidenceField),
  allowedActions: z.array(z.string()),   // actionIds
  prohibitedActions: z.array(z.string()),
});
export type CasaDecision = z.infer<typeof CasaDecision>;

// ── IntegrationResult (system_edit 3/6) ──────────────────────────────────────
export const IntegrationResult = z.object({
  status: IntegrationStatus,
  actionId: z.string(),
  provider: z.enum(["airtable", "gmail", "mock_airtable", "mock_gmail", "sms", "mock_sms"]),
  externalResourceId: z.string().nullable(),
  verifiedAt: z.string(),
  errorCode: z.string().nullable(),
  sanitizedMessage: z.string(),
});
export type IntegrationResult = z.infer<typeof IntegrationResult>;

// ── Approval record (system_edit 4) ──────────────────────────────────────────
export const ApprovalRecord = z.object({
  decisionId: z.string(),
  actionId: z.string(),
  payloadHash: z.string(),
  approverUserId: z.string(),
  approverRole: Role,
  approvalDecision: z.enum(["APPROVED", "HALTED", "DECLINED"]),
  approvalRationale: z.string().nullable(),
  approvedAt: z.string(),
  policyVersion: z.string(),
});
export type ApprovalRecord = z.infer<typeof ApprovalRecord>;

// ── Ledger event (system_edit 5) ─────────────────────────────────────────────
export const LedgerEventType = z.enum([
  "INTAKE_RECEIVED", "ROUTING_CLASSIFIED", "POLICY_EVALUATED", "DRAFT_GENERATED",
  "PAYLOAD_VALIDATED", "APPROVAL_REQUESTED", "APPROVED", "EDITED", "HALTED",
  "ACTION_DISPATCHED", "ACTION_SUCCEEDED", "ACTION_FAILED", "ACTION_BLOCKED",
  "DUPLICATE_PREVENTED", "INTEGRITY_VERIFIED",
  "WORK_ITEM_CREATED", "WORK_ITEM_UPDATED", "APPROVAL_DECLINED",
  "APPROVAL_EXPIRED", "RETRY_SCHEDULED",
]);
export type LedgerEventType = z.infer<typeof LedgerEventType>;

export const LedgerEvent = z.object({
  eventId: z.string(),
  decisionId: z.string(),
  tenantId: z.string(),
  eventType: LedgerEventType,
  timestamp: z.string(),
  actorType: z.enum(["system", "model", "human", "integration"]),
  actorId: z.string(),
  requestId: z.string(),
  correlationId: z.string(),
  modelId: z.string().nullable(),
  promptVersion: z.string().nullable(),
  policyVersion: z.string().nullable(),
  inputHash: z.string().nullable(),
  payloadHash: z.string().nullable(),
  gate: Gate.nullable(),
  matchedRules: z.array(z.string()).nullable(),
  reasonCodes: z.array(z.string()).nullable(),
  approvalRecord: ApprovalRecord.nullable(),
  integrationResult: IntegrationResult.nullable(),
  previousEventHash: z.string(),
  eventHash: z.string(),
});
export type LedgerEvent = z.infer<typeof LedgerEvent>;

// ── API request/response shapes (frontend ↔ backend only) ───────────────────
export const RouteRequest = z.object({
  trigger: z.string().min(1).max(8000),
  triggerType: z.string().max(120).default("manual"),
  profile: BusinessProfile,
});
export type RouteRequest = z.infer<typeof RouteRequest>;

export const RouteResponse = z.object({
  decisionId: z.string(),
  classification: RoutingClassification,
  casa: CasaDecision,
});
export type RouteResponse = z.infer<typeof RouteResponse>;

export const DraftResponse = z.object({
  decisionId: z.string(),
  draft: AgentDraft,
  actions: z.array(ActionProposal),
  casa: CasaDecision, // exact-payload evaluation
});
export type DraftResponse = z.infer<typeof DraftResponse>;

export const ApproveRequest = z.object({
  decisionId: z.string(),
  actionId: z.string(),
  payloadHash: z.string(),
  rationale: z.string().nullable().default(null),
  editedPayload: ActionPayload.nullable().default(null),
});
export type ApproveRequest = z.infer<typeof ApproveRequest>;

export const ExecuteRequest = z.object({
  decisionId: z.string(),
  actionId: z.string(),
  payloadHash: z.string(),
});
export type ExecuteRequest = z.infer<typeof ExecuteRequest>;

export const ApiError = z.object({
  error: z.string(),
  code: z.string(),
  requestId: z.string(),
});
export type ApiError = z.infer<typeof ApiError>;

// ═════════════════════════════════════════════════════════════════════════════
// Final Product v1 — Chief of Operations / work queue / settings / approvals.
// FROZEN by docs/IMPLEMENTATION_PLAN.md. Additive only; do not alter above.
// ═════════════════════════════════════════════════════════════════════════════

export const CHIEF_AGENT_ID = "chief_of_operations" as const;

export const WorkItemStatus = z.enum([
  "ready", "working", "waiting_approval", "waiting_info", "completed", "stopped", "failed",
]);
export type WorkItemStatus = z.infer<typeof WorkItemStatus>;

export const WorkItem = z.object({
  workItemId: z.string().min(1),
  tenantId: z.string().min(1),
  objective: z.string().min(1),
  assignedAgent: AgentId,
  coordinatingAgent: z.literal(CHIEF_AGENT_ID).default(CHIEF_AGENT_ID),
  status: WorkItemStatus,
  decisionId: z.string().nullable().default(null),
  customerName: z.string().nullable().default(null),
  customerId: z.string().nullable().default(null),
  jobId: z.string().nullable().default(null),
  nextAction: z.string().nullable().default(null),
  attentionRequired: z.boolean().default(false),
  outcome: z.string().nullable().default(null),
  failureReason: z.string().nullable().default(null),
  retryCount: z.number().int().min(0).default(0),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WorkItem = z.infer<typeof WorkItem>;

export const ChiefMessageRequest = z.object({ text: z.string().min(1).max(2000) });
export type ChiefMessageRequest = z.infer<typeof ChiefMessageRequest>;

export const ChiefReply = z.object({
  understood: z.string(),
  doing: z.string(),
  completed: z.array(z.string()),
  needsApproval: z.array(z.string()),
  couldNot: z.array(z.string()),
  nextStep: z.string(),
});
export type ChiefReply = z.infer<typeof ChiefReply>;

export const ChiefMessageResponse = z.object({
  reply: ChiefReply,
  workItems: z.array(WorkItem),
  pendingApprovals: z.number().int().min(0),
});
export type ChiefMessageResponse = z.infer<typeof ChiefMessageResponse>;

export const ActivityEntry = z.object({
  at: z.string(),
  kind: z.string(), // message_sent | draft_created | approval_decision | blocked | failed | work_completed | lead_routed | followup_scheduled
  summary: z.string(),
  agent: z.string().nullable().default(null),
  workItemId: z.string().nullable().default(null),
  decisionId: z.string().nullable().default(null),
  outcome: z.string().nullable().default(null),
});
export type ActivityEntry = z.infer<typeof ActivityEntry>;

export const ChiefSummary = z.object({
  greeting: z.string(),
  mode: z.string(),
  counts: z.object({
    open: z.number().int(),
    waitingApproval: z.number().int(),
    completedToday: z.number().int(),
    failed: z.number().int(),
  }),
  suggestions: z.array(z.object({ label: z.string(), request: z.string() })),
  attention: z.array(z.object({
    kind: z.enum(["approval", "stopped", "failed", "info_needed"]),
    summary: z.string(),
    workItemId: z.string().nullable().default(null),
    decisionId: z.string().nullable().default(null),
    actionId: z.string().nullable().default(null),
  })),
  recent: z.array(ActivityEntry),
});
export type ChiefSummary = z.infer<typeof ChiefSummary>;

export const ApprovalCardView = z.object({
  decisionId: z.string(),
  actionId: z.string(),
  workItemId: z.string().nullable().default(null),
  title: z.string(),
  whatWillHappen: z.string(),
  recipient: z.string().nullable().default(null),
  why: z.string(),
  customerOrJob: z.string().nullable().default(null),
  exactContent: z.string(),
  informationUsed: z.array(z.string()).default([]),
  urgency: z.string(),
  ifDeclined: z.string(),
  editable: z.boolean(),
  payloadHash: z.string(),
  actionType: ActionType,
  destination: z.string(),
  expiresAt: z.string().nullable().default(null),
  requiredApproverRole: Role.nullable().default(null),
  technical: z.object({
    gate: Gate,
    matchedRules: z.array(z.string()),
    reasonCodes: z.array(z.string()),
    policyVersion: z.string(),
  }),
});
export type ApprovalCardView = z.infer<typeof ApprovalCardView>;

export const TenantSettings = z.object({
  profile: BusinessProfile,
  trade: z.string().default("general"),
  tone: z.enum(["friendly", "professional", "plain"]).default("professional"),
  quietHours: z.object({
    start: z.string().default("21:00"),
    end: z.string().default("08:00"),
  }).default({ start: "21:00", end: "08:00" }),
  smsFrequencyPerWeek: z.number().int().min(1).max(14).default(3),
  followUpDays: z.number().int().min(1).max(30).default(3),
  reviewRequestDelayHours: z.number().int().min(0).max(168).default(24),
  automation: z.object({
    confirmations: z.boolean().default(true),
    reviewRequests: z.boolean().default(true),
    followUps: z.boolean().default(false),
    crmLogging: z.boolean().default(true),
  }).default({ confirmations: true, reviewRequests: true, followUps: false, crmLogging: true }),
  onboardingComplete: z.boolean().default(false),
});
export type TenantSettings = z.infer<typeof TenantSettings>;

export const ApprovalDecisionRequest = z.object({
  decisionId: z.string().min(1),
  actionId: z.string().min(1),
  payloadHash: z.string().min(1),
  decision: z.enum(["approve", "decline", "edit"]),
  rationale: z.string().max(500).nullable().default(null),
  editedPayload: ActionPayload.nullable().default(null),
});
export type ApprovalDecisionRequest = z.infer<typeof ApprovalDecisionRequest>;

// ── External lead intake (webhook path — additive) ──────────────────────────
// A machine caller (web form service, email-parsing service, Zapier/Make,
// call-transcription pipeline) posts raw unstructured lead text here instead
// of an owner typing it into the Chief thread. It carries no validation
// verdict and no estimate — extraction, gating, and approval all still run
// through classifyRouting() + the CASA engine; this schema only shapes the
// inbound raw text and an optional source label.
export const ExternalLeadRequest = z.object({
  raw_text: z.string().min(1).max(8000),
  source: z.string().max(120).default("external_webhook"),
});
export type ExternalLeadRequest = z.infer<typeof ExternalLeadRequest>;

export const ExternalLeadResponse = z.object({
  workItemId: z.string(),
  status: WorkItemStatus,
  gate: Gate.nullable(),
  attentionRequired: z.boolean(),
  nextAction: z.string().nullable(),
  outcome: z.string().nullable(),
});
export type ExternalLeadResponse = z.infer<typeof ExternalLeadResponse>;
