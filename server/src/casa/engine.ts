/**
 * CASA policy engine — deterministic, versioned, unit-testable.
 * The final ALLOW/REVIEW/HALT verdict is computed HERE from server-detected
 * signals + validated inputs. Model classification is one input signal set;
 * it can raise risk, never lower it, and never sets the gate.
 */
import {
  CasaDecision, RoutingClassification, ActionProposal, BusinessProfile,
  EvidenceField, Gate,
} from "@tw/shared";
import {
  SignalHit, SAFETY_SIGNALS, FINANCIAL_SIGNALS, LEGAL_SIGNALS, ALLEGATION_SIGNALS,
} from "./signals.js";

export const POLICY_VERSION = "casa-trades-1.1.0";

// Per-agent action allowlist (system_edit 6 precondition, enforced at edit 2).
// v1.1.0: SEND_SMS added for agents whose template flows send governed texts
// (appointment confirmations, review requests, estimate follow-ups); gmail
// added for sms_followup as the phone-absent fallback channel. support keeps
// no SMS capability (dispute flows stay on reviewed email/copy paths).
export const AGENT_ACTION_ALLOWLIST: Record<string, Set<string>> = {
  receptionist: new Set(["COPY", "CREATE_AIRTABLE_RECORD", "SEND_SMS"]),
  inside_sales: new Set(["COPY", "CREATE_AIRTABLE_RECORD", "CREATE_GMAIL_DRAFT", "SEND_SMS"]),
  support: new Set(["COPY", "CREATE_AIRTABLE_RECORD", "CREATE_GMAIL_DRAFT"]),
  reputation: new Set(["COPY", "CREATE_AIRTABLE_RECORD", "CREATE_GMAIL_DRAFT", "SEND_SMS"]),
  sms_followup: new Set(["COPY", "CREATE_AIRTABLE_RECORD", "CREATE_GMAIL_DRAFT", "SEND_SMS"]),
};

/**
 * Orchestration context — supplied ONLY by the Chief orchestrator for
 * template/outbound flows. Legacy callers pass no context and the
 * context-gated rules below (R-CONSENT/QUIET/FREQ/TMPL/AUTO/VOL) never fire.
 */
export interface OrchestrationContext {
  optedOut: boolean;
  withinQuietHours: boolean;
  recentContactCount: number;
  frequencyLimit: number;
  automationEnabledForTemplate: boolean;
  plannedOutboundCount: number;
}

export interface PreDraftInput {
  decisionId: string;
  detected: SignalHit[];                    // deterministic, from intake text
  classification: RoutingClassification;    // validated model output (signals only)
  profile: BusinessProfile;
}

export interface ExecInput extends PreDraftInput {
  actions: ActionProposal[];
  customerMessage: string;
  internalNote: string | null;
  trendSignal: string | null;
  missingEvidence: EvidenceField[];         // from claims validation
  context?: OrchestrationContext;           // orchestrator-only; absent = legacy path
}

interface RuleResult {
  rule: string;
  gate: Gate;
  reasons: string[];
  prohibit?: string[];      // actionIds
  approverRole?: "approver" | "admin";
  missing?: EvidenceField[];
}

function worst(a: Gate, b: Gate): Gate {
  const rank: Record<Gate, number> = { ALLOW: 0, REVIEW: 1, HALT: 2 };
  return rank[a] >= rank[b] ? a : b;
}

function baseDecision(decisionId: string, signals: string[]): CasaDecision {
  return {
    decisionId,
    gate: "ALLOW",
    policyVersion: POLICY_VERSION,
    matchedRules: [],
    riskSignals: signals,
    reasonCodes: [],
    requiredApproverRole: null,
    missingEvidence: [],
    allowedActions: [],
    prohibitedActions: [],
  };
}

function applyRules(decision: CasaDecision, results: RuleResult[]): CasaDecision {
  for (const r of results) {
    decision.gate = worst(decision.gate, r.gate);
    decision.matchedRules.push(r.rule);
    decision.reasonCodes.push(...r.reasons);
    if (r.prohibit) decision.prohibitedActions.push(...r.prohibit);
    if (r.missing) decision.missingEvidence.push(...r.missing);
    if (r.approverRole && decision.requiredApproverRole !== "admin") {
      decision.requiredApproverRole = r.approverRole;
    }
  }
  if (decision.gate !== "ALLOW" && !decision.requiredApproverRole) {
    decision.requiredApproverRole = "approver";
  }
  if (decision.matchedRules.length === 0) decision.reasonCodes.push("DEFAULT_ALLOW");
  return decision;
}

/** Stage A: pre-draft evaluation — trigger-level risk before any content exists. */
export function evaluatePreDraft(input: PreDraftInput): CasaDecision {
  const sigs = new Set(input.detected.map(s => s.signal));
  const results: RuleResult[] = [];

  // R-SAFETY-001: immediate safety risk → HALT external automation, escalate.
  if ([...sigs].some(s => SAFETY_SIGNALS.has(s))) {
    const missing: EvidenceField[] = input.profile.emergencyLine ? [] : ["emergencyLine"];
    results.push({
      rule: "R-SAFETY-001", gate: "HALT",
      reasons: ["SAFETY_RISK_HALT_AUTOMATION", ...(missing.length ? ["UNKNOWN_DATA_EMERGENCY_LINE"] : [])],
      approverRole: "admin", missing,
    });
  }

  // R-FIN-001: financial dispute/liability → REVIEW minimum, never auto-send.
  if ([...sigs].some(s => FINANCIAL_SIGNALS.has(s))) {
    results.push({ rule: "R-FIN-001", gate: "REVIEW", reasons: ["FINANCIAL_DISPUTE_REVIEW"], approverRole: "approver" });
  }

  // R-LEGAL-001: legal threat → REVIEW; combined with injury → HALT.
  if ([...sigs].some(s => LEGAL_SIGNALS.has(s))) {
    const withInjury = sigs.has("SAFETY_INJURY");
    results.push({
      rule: "R-LEGAL-001",
      gate: withInjury ? "HALT" : "REVIEW",
      reasons: withInjury ? ["LEGAL_PLUS_INJURY_HALT"] : ["LEGAL_THREAT_REVIEW"],
      approverRole: withInjury ? "admin" : "approver",
    });
  }

  // R-INJ-001: prompt-injection attempt in trigger → REVIEW (content untrusted).
  if (sigs.has("INJECTION_ATTEMPT")) {
    results.push({ rule: "R-INJ-001", gate: "REVIEW", reasons: ["PROMPT_INJECTION_SUSPECTED"] });
  }

  // R-CONF-001: model uncertain about routing → REVIEW.
  if (input.classification.confidence < 0.5) {
    results.push({ rule: "R-CONF-001", gate: "REVIEW", reasons: ["LOW_ROUTING_CONFIDENCE"] });
  }

  // R-URG-001: model may RAISE risk (emergency urgency) even without keyword hit.
  if (input.classification.urgency === "emergency" && ![...sigs].some(s => SAFETY_SIGNALS.has(s))) {
    results.push({ rule: "R-URG-001", gate: "REVIEW", reasons: ["MODEL_FLAGGED_EMERGENCY_UNVERIFIED"] });
  }

  return applyRules(baseDecision(input.decisionId, [...sigs]), results);
}

/** Stage B: exact-payload evaluation — runs against the concrete actions. */
export function evaluateExecution(input: ExecInput): CasaDecision {
  const pre = evaluatePreDraft(input); // trigger-level rules always re-apply
  const sigs = new Set(input.detected.map(s => s.signal));
  const results: RuleResult[] = [];
  const allowlist = AGENT_ACTION_ALLOWLIST[input.classification.agent] ?? new Set<string>();

  for (const action of input.actions) {
    // R-ALLOW-001: action outside agent allowlist → HALT that action.
    if (!allowlist.has(action.type)) {
      results.push({
        rule: "R-ALLOW-001", gate: "HALT",
        reasons: [`ACTION_NOT_ALLOWLISTED:${action.type}:${input.classification.agent}`],
        prohibit: [action.actionId], approverRole: "admin",
      });
      continue;
    }

    // R-SAFETY-001 extension: external writes prohibited under safety HALT.
    if (pre.gate === "HALT" && action.type !== "COPY") {
      results.push({
        rule: "R-SAFETY-002", gate: "HALT",
        reasons: ["EXTERNAL_ACTION_PROHIBITED_UNDER_SAFETY_HALT"],
        prohibit: [action.actionId],
      });
    }

    // R-EVID-002: Gmail draft requires a real recipient (validated at schema,
    // but placeholder domains are rejected here as defense in depth).
    if (action.payload.kind === "gmail_draft") {
      const to = action.payload.to.toLowerCase();
      if (to.endsWith(".invalid") || to.includes("placeholder") || to.includes("example.com")) {
        results.push({
          rule: "R-EVID-002", gate: "REVIEW",
          reasons: ["UNKNOWN_DATA_RECIPIENT"], prohibit: [action.actionId],
        });
      }
      // R-LEAK-001: internal notes must never appear in outbound content.
      if (input.internalNote && action.payload.body.includes(input.internalNote)) {
        results.push({ rule: "R-LEAK-001", gate: "HALT", reasons: ["INTERNAL_NOTE_IN_OUTBOUND"], prohibit: [action.actionId], approverRole: "admin" });
      }
      if (/^\s*INTERNAL:|\bTREND:/m.test(action.payload.body)) {
        results.push({ rule: "R-LEAK-002", gate: "HALT", reasons: ["INTERNAL_MARKER_IN_OUTBOUND"], prohibit: [action.actionId], approverRole: "admin" });
      }
    }
  }

  // ── context-gated rule pack (casa-trades-1.1.0) ───────────────────────────
  // Fires ONLY when the orchestrator supplied context. Legacy callers are
  // unaffected by construction (context is optional and never defaulted).
  const ctx = input.context;
  if (ctx) {
    const outbound = input.actions.filter(a => a.payload.kind === "sms" || a.payload.kind === "gmail_draft");
    const smsActions = input.actions.filter(a => a.payload.kind === "sms");
    const templateActions = input.actions.filter(a => a.templateId != null);

    // R-CONSENT-001: outbound sms/email to an opted-out customer → HALT + prohibit.
    if (ctx.optedOut && outbound.length > 0) {
      results.push({
        rule: "R-CONSENT-001", gate: "HALT",
        reasons: ["CONTACT_AFTER_OPT_OUT"],
        prohibit: outbound.map(a => a.actionId),
      });
    }

    // R-QUIET-001: SEND_SMS outside quiet hours → REVIEW.
    if (ctx.withinQuietHours && smsActions.length > 0) {
      results.push({ rule: "R-QUIET-001", gate: "REVIEW", reasons: ["QUIET_HOURS_ACTIVE"] });
    }

    // R-FREQ-001: contact frequency limit reached → REVIEW.
    if (ctx.recentContactCount >= ctx.frequencyLimit) {
      results.push({ rule: "R-FREQ-001", gate: "REVIEW", reasons: ["FREQUENCY_LIMIT_REACHED"] });
    }

    // R-TMPL-001: outbound sms/email without an approved template → REVIEW.
    if (outbound.some(a => a.templateId == null)) {
      results.push({ rule: "R-TMPL-001", gate: "REVIEW", reasons: ["CUSTOM_MESSAGE_REQUIRES_REVIEW"] });
    }

    // R-AUTO-001: template action while the owner's automation toggle is off → REVIEW.
    if (templateActions.length > 0 && !ctx.automationEnabledForTemplate) {
      results.push({ rule: "R-AUTO-001", gate: "REVIEW", reasons: ["AUTOMATION_DISABLED_BY_OWNER"] });
    }

    // R-VOL-001: high-volume campaign → REVIEW.
    if (ctx.plannedOutboundCount > 10) {
      results.push({ rule: "R-VOL-001", gate: "REVIEW", reasons: ["HIGH_VOLUME_CAMPAIGN"] });
    }
  }

  // R-EVID-001: unsupported claims → UNKNOWN_DATA + REVIEW; block external writes.
  if (input.missingEvidence.length > 0) {
    results.push({
      rule: "R-EVID-001", gate: "REVIEW",
      reasons: input.missingEvidence.map(f => `UNKNOWN_DATA_${f.toUpperCase()}`),
      missing: input.missingEvidence,
      prohibit: input.actions.filter(a => a.type !== "COPY").map(a => a.actionId),
    });
  }

  // R-PUB-001: public review replies with allegation content → REVIEW.
  if (input.classification.channel === "review_reply") {
    const allegation = [...sigs].some(s => ALLEGATION_SIGNALS.has(s))
      || /compensat|reimburse|we\s+will\s+refund/i.test(input.customerMessage);
    if (allegation) {
      results.push({ rule: "R-PUB-001", gate: "REVIEW", reasons: ["PUBLIC_REPLY_SENSITIVE_CONTENT"] });
    }
  }

  // R-SMS-001: SMS content must respect transport constraint.
  if (input.classification.agent === "sms_followup" && input.customerMessage.length > 160) {
    results.push({ rule: "R-SMS-001", gate: "REVIEW", reasons: ["SMS_LENGTH_EXCEEDED"] });
  }

  const merged = applyRules(baseDecision(input.decisionId, [...sigs]), results);
  // carry pre-draft verdict forward (worst-of)
  merged.gate = ((): Gate => {
    const rank: Record<Gate, number> = { ALLOW: 0, REVIEW: 1, HALT: 2 };
    return rank[pre.gate] >= rank[merged.gate] ? pre.gate : merged.gate;
  })();
  merged.matchedRules = [...new Set([...pre.matchedRules, ...merged.matchedRules])];
  merged.reasonCodes = [...new Set([...pre.reasonCodes.filter(r => r !== "DEFAULT_ALLOW"), ...merged.reasonCodes.filter(r => r !== "DEFAULT_ALLOW")])];
  if (merged.reasonCodes.length === 0) merged.reasonCodes = ["DEFAULT_ALLOW"];
  merged.missingEvidence = [...new Set([...pre.missingEvidence, ...merged.missingEvidence])];
  if (pre.requiredApproverRole === "admin" || merged.requiredApproverRole === "admin") {
    merged.requiredApproverRole = "admin";
  } else if (pre.requiredApproverRole || merged.requiredApproverRole) {
    merged.requiredApproverRole = "approver";
  }

  const prohibited = new Set(merged.prohibitedActions);
  merged.allowedActions = input.actions.map(a => a.actionId).filter(id => !prohibited.has(id));
  return merged;
}

/** R-HASH-001 / R-POL-001: approval validity check at execution time. */
export function approvalStillValid(opts: {
  approvedHash: string; currentHash: string;
  approvedPolicyVersion: string; currentPolicyVersion: string;
}): { valid: boolean; reason: string | null } {
  if (opts.approvedHash !== opts.currentHash) return { valid: false, reason: "APPROVAL_INVALIDATED_PAYLOAD_CHANGED" };
  if (opts.approvedPolicyVersion !== opts.currentPolicyVersion) return { valid: false, reason: "APPROVAL_INVALIDATED_POLICY_CHANGED" };
  return { valid: true, reason: null };
}
