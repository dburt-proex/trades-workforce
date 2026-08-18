/**
 * Decision pipeline (system_edit 4 required_sequence).
 * State lives in memory keyed by tenant+decision, and every material event
 * appends to the DecisionLedger. Approvals bind to exact payload hashes;
 * edits regenerate the hash and invalidate prior approvals; execution only
 * dispatches an approved hash and records the verified provider result.
 */
import { randomUUID } from "node:crypto";
import {
  BusinessProfile, RoutingClassification, AgentDraft, ActionProposal,
  ActionPayload, CasaDecision, ApprovalRecord, IntegrationResult,
  hashPayload, sha256, EvidenceField, CHIEF_AGENT_ID,
} from "@tw/shared";
import { normalizeIntake, Intake } from "./intake.js";
import { detectSignals, SignalHit } from "./casa/signals.js";
import {
  evaluatePreDraft, evaluateExecution, approvalStillValid, POLICY_VERSION,
  AGENT_ACTION_ALLOWLIST, OrchestrationContext,
} from "./casa/engine.js";
import { classifyRouting, generateDraft } from "./model/model.js";
import { airtableCreateRecord, gmailCreateDraft, smsSend } from "./integrations/adapters.js";
import { DecisionLedger } from "./ledger/ledger.js";
import { CONFIG, loadTenantIntegrations } from "./config.js";

export interface DecisionState {
  decisionId: string;
  tenantId: string;
  intake: Intake;
  profile: BusinessProfile;
  detected: SignalHit[];
  classification: RoutingClassification | null;
  casaPre: CasaDecision | null;
  draft: AgentDraft | null;
  actions: ActionProposal[];
  casaExec: CasaDecision | null;
  approvals: Map<string, ApprovalRecord>; // actionId -> approval
  declined: Set<string>;                  // actionIds declined by a human
  executed: Map<string, IntegrationResult>;
  halted: boolean;
  /** Context supplied by the orchestrator; retained so post-edit re-evaluation
   *  can never drop consent/quiet/frequency/automation/volume enforcement. */
  orchestrationContext: OrchestrationContext | null;
}

const decisions = new Map<string, DecisionState>(); // `${tenantId}:${decisionId}`
const key = (t: string, d: string) => `${t}:${d}`;

export class Pipeline {
  /** clock is injectable for approval-expiration tests; defaults to wall time. */
  constructor(private ledger: DecisionLedger, private clock: () => Date = () => new Date()) {}

  private approvalExpiry(): string {
    return new Date(this.clock().getTime() + CONFIG.approvalTtlHours * 3_600_000).toISOString();
  }

  private isExpired(action: ActionProposal): boolean {
    return action.expiresAt != null && this.clock().getTime() > Date.parse(action.expiresAt);
  }

  get(tenantId: string, decisionId: string): DecisionState | undefined {
    return decisions.get(key(tenantId, decisionId));
  }

  // ── steps 1-3: intake → classification → pre-draft CASA ──────────────────
  async route(opts: {
    tenantId: string; actorId: string; requestId: string; correlationId: string;
    trigger: string; triggerType: string; profile: BusinessProfile;
  }): Promise<{ decisionId: string; classification: RoutingClassification; casa: CasaDecision }> {
    const decisionId = `dec_${randomUUID().slice(0, 12)}`;
    const intake = normalizeIntake(opts.trigger, opts.triggerType);
    const detected = detectSignals(intake.raw);

    this.ledger.append({
      decisionId, tenantId: opts.tenantId, eventType: "INTAKE_RECEIVED",
      actorType: "human", actorId: opts.actorId, requestId: opts.requestId,
      correlationId: opts.correlationId, inputHash: intake.inputHash,
    });

    const classification = await classifyRouting(intake, opts.profile);
    this.ledger.append({
      decisionId, tenantId: opts.tenantId, eventType: "ROUTING_CLASSIFIED",
      actorType: "model", actorId: CONFIG.mockMode ? "mock-classifier" : CONFIG.anthropic.model,
      requestId: opts.requestId, correlationId: opts.correlationId,
      modelId: CONFIG.mockMode ? null : CONFIG.anthropic.model,
      promptVersion: CONFIG.promptVersion, inputHash: intake.inputHash,
      reasonCodes: classification.riskSignals,
    });

    const casaPre = evaluatePreDraft({ decisionId, detected, classification, profile: opts.profile });
    this.ledger.append({
      decisionId, tenantId: opts.tenantId, eventType: "POLICY_EVALUATED",
      actorType: "system", actorId: "casa-engine", requestId: opts.requestId,
      correlationId: opts.correlationId, policyVersion: POLICY_VERSION,
      gate: casaPre.gate, matchedRules: casaPre.matchedRules, reasonCodes: casaPre.reasonCodes,
    });

    decisions.set(key(opts.tenantId, decisionId), {
      decisionId, tenantId: opts.tenantId, intake, profile: opts.profile, detected,
      classification, casaPre, draft: null, actions: [], casaExec: null,
      approvals: new Map(), declined: new Set(), executed: new Map(), halted: false,
      orchestrationContext: null,
    });
    return { decisionId, classification, casa: casaPre };
  }

  // ── steps 4-7: draft → exact payloads → claims validation → exec CASA ────
  async draft(opts: { tenantId: string; decisionId: string; actorId: string; requestId: string; correlationId: string }) {
    const state = this.must(opts.tenantId, opts.decisionId);
    if (!state.classification) throw new PipelineError("NO_CLASSIFICATION", "route() has not completed");

    const draft = await generateDraft(state.classification.agent, state.intake, state.profile, state.classification);
    this.ledger.append({
      decisionId: state.decisionId, tenantId: state.tenantId, eventType: "DRAFT_GENERATED",
      actorType: "model", actorId: CONFIG.mockMode ? "mock-drafter" : CONFIG.anthropic.model,
      requestId: opts.requestId, correlationId: opts.correlationId,
      promptVersion: CONFIG.promptVersion,
    });

    // step 5: validate claims against profile evidence
    const missingEvidence = this.validateClaims(draft, state.profile);

    // build EXACT action payloads server-side (recipients come from secured intake, not the model)
    const actions = this.buildActions(state, draft);
    for (const a of actions) {
      this.ledger.append({
        decisionId: state.decisionId, tenantId: state.tenantId, eventType: "PAYLOAD_VALIDATED",
        actorType: "system", actorId: "payload-builder", requestId: opts.requestId,
        correlationId: opts.correlationId, payloadHash: a.payloadHash,
      });
    }

    // step 6: deterministic pre-execution evaluation of the exact payloads
    const casaExec = evaluateExecution({
      decisionId: state.decisionId, detected: state.detected,
      classification: state.classification, profile: state.profile,
      actions, customerMessage: draft.customerMessage,
      internalNote: draft.internalNote, trendSignal: draft.trendSignal,
      missingEvidence,
    });
    this.ledger.append({
      decisionId: state.decisionId, tenantId: state.tenantId, eventType: "POLICY_EVALUATED",
      actorType: "system", actorId: "casa-engine", requestId: opts.requestId,
      correlationId: opts.correlationId, policyVersion: POLICY_VERSION,
      gate: casaExec.gate, matchedRules: casaExec.matchedRules, reasonCodes: casaExec.reasonCodes,
    });
    if (casaExec.gate !== "ALLOW") {
      this.ledger.append({
        decisionId: state.decisionId, tenantId: state.tenantId, eventType: "APPROVAL_REQUESTED",
        actorType: "system", actorId: "casa-engine", requestId: opts.requestId,
        correlationId: opts.correlationId, policyVersion: POLICY_VERSION, gate: casaExec.gate,
      });
    }

    // finalize approval requirement against the deterministic verdict:
    // only a clean ALLOW without prohibition may auto-execute.
    this.finalizeApprovalFlags(actions, casaExec);

    state.draft = draft;
    state.actions = actions;
    state.casaExec = casaExec;
    return { draft, actions, casa: casaExec };
  }

  private finalizeApprovalFlags(actions: ActionProposal[], casa: CasaDecision): void {
    for (const a of actions) {
      a.requiresApproval = casa.gate !== "ALLOW" || casa.prohibitedActions.includes(a.actionId);
    }
  }

  /**
   * Orchestrator entry point: attach exact, template-built action payloads to an
   * existing decision and re-evaluate the WHOLE action set with the orchestration
   * context (opt-out / quiet hours / frequency / automation / volume). The
   * orchestrator always supplies context — SEND_SMS payloads are constructed
   * nowhere else. Evidence gaps found at draft stage are carried forward so the
   * re-evaluation can never lower a prior verdict's evidence requirements.
   */
  attachOrchestratedActions(opts: {
    tenantId: string; decisionId: string; actions: ActionProposal[];
    context: OrchestrationContext; customerMessage?: string;
    actorId: string; requestId: string; correlationId: string;
  }): { casa: CasaDecision; actions: ActionProposal[] } {
    const state = this.must(opts.tenantId, opts.decisionId);
    if (state.halted) throw new PipelineError("DECISION_HALTED", "Decision was halted");
    if (!state.classification) throw new PipelineError("NO_CLASSIFICATION", "route() has not completed");

    state.orchestrationContext = opts.context;
    for (const a of opts.actions) {
      if (!a.expiresAt) a.expiresAt = this.approvalExpiry();
      state.actions.push(a);
      this.ledger.append({
        decisionId: state.decisionId, tenantId: state.tenantId, eventType: "PAYLOAD_VALIDATED",
        actorType: "system", actorId: "template-builder", requestId: opts.requestId,
        correlationId: opts.correlationId, payloadHash: a.payloadHash,
      });
    }

    const casa = evaluateExecution({
      decisionId: state.decisionId, detected: state.detected,
      classification: state.classification, profile: state.profile,
      actions: state.actions,
      customerMessage: opts.customerMessage ?? state.draft?.customerMessage ?? "",
      internalNote: state.draft?.internalNote ?? null,
      trendSignal: state.draft?.trendSignal ?? null,
      missingEvidence: state.casaExec?.missingEvidence ?? [],
      context: opts.context,
    });
    this.ledger.append({
      decisionId: state.decisionId, tenantId: state.tenantId, eventType: "POLICY_EVALUATED",
      actorType: "system", actorId: "casa-engine", requestId: opts.requestId,
      correlationId: opts.correlationId, policyVersion: POLICY_VERSION,
      gate: casa.gate, matchedRules: casa.matchedRules, reasonCodes: casa.reasonCodes,
    });
    if (casa.gate !== "ALLOW") {
      this.ledger.append({
        decisionId: state.decisionId, tenantId: state.tenantId, eventType: "APPROVAL_REQUESTED",
        actorType: "system", actorId: "casa-engine", requestId: opts.requestId,
        correlationId: opts.correlationId, policyVersion: POLICY_VERSION, gate: casa.gate,
      });
    }

    this.finalizeApprovalFlags(state.actions, casa);
    state.casaExec = casa;
    return { casa, actions: state.actions };
  }

  private validateClaims(draft: AgentDraft, profile: BusinessProfile): EvidenceField[] {
    const missing = new Set<EvidenceField>(draft.requiredEvidence);
    for (const claim of draft.claims) {
      if (!claim.evidenceField) {
        // unsupported claim → map claim type to the evidence it would need
        const map: Record<string, EvidenceField | null> = {
          price: "pricingPolicies", service_area: "serviceArea", warranty: "warrantyPolicy",
          refund: "refundPolicy", emergency_contact: "emergencyLine", review_link: "reviewUrl",
          availability: "bookingAvailability", hours: "hours", other: null,
        };
        const f = map[claim.type];
        if (f) missing.add(f);
      } else if (profile[claim.evidenceField] == null || profile[claim.evidenceField] === "") {
        missing.add(claim.evidenceField);
      }
    }
    // evidence that exists in the profile is not missing
    return [...missing].filter(f => profile[f] == null || profile[f] === "");
  }

  private buildActions(state: DecisionState, draft: AgentDraft): ActionProposal[] {
    const out: ActionProposal[] = [];
    const allow = AGENT_ACTION_ALLOWLIST[state.classification!.agent] ?? new Set<string>();
    const push = (type: ActionProposal["type"], destination: string, payload: ActionPayload, reversible: boolean) => {
      out.push(ActionProposal.parse({
        actionId: `act_${randomUUID().slice(0, 10)}`, type, destination, payload,
        payloadHash: hashPayload(payload), reversible,
        requiresApproval: true, // finalized against CASA gate after evaluation
        expiresAt: this.approvalExpiry(),
        originatingAgent: state.classification!.agent,
      }));
    };

    for (const t of new Set(draft.proposedActions)) {
      if (!allow.has(t)) continue; // engine will also HALT any that slip through
      if (t === "COPY") {
        push("COPY", "clipboard", { kind: "copy", text: draft.customerMessage }, true);
      }
      if (t === "CREATE_AIRTABLE_RECORD") {
        const integ = loadTenantIntegrations()[state.tenantId]?.airtable;
        const fm = integ?.fieldMap ?? { customer: "Customer", triggerType: "Trigger Type", agent: "Agent", urgency: "Urgency", governance: "Governance", summary: "Summary" };
        push("CREATE_AIRTABLE_RECORD", integ ? `airtable:${integ.baseId}/${integ.tableId}` : "airtable:unconfigured", {
          kind: "airtable_record",
          fields: {
            [fm.customer]: state.classification!.customerName ?? "unknown",
            [fm.triggerType]: state.intake.triggerType,
            [fm.agent]: state.classification!.agent,
            [fm.urgency]: state.classification!.urgency,
            [fm.governance]: "pending",
            [fm.summary]: draft.customerMessage.slice(0, 500),
          },
        }, false);
      }
      if (t === "CREATE_GMAIL_DRAFT") {
        const to = state.intake.extracted.emails[0]; // secured intake, not model output
        if (!to) continue; // no verified recipient → action is never proposed
        push("CREATE_GMAIL_DRAFT", "gmail:drafts", {
          kind: "gmail_draft", to,
          subject: `Re: your message to ${state.profile.businessName}`,
          body: draft.customerMessage, // customer-facing content only — enforced by R-LEAK rules + tests
        }, true);
      }
    }
    return out;
  }

  // ── steps 8-9: approve / edit / halt ──────────────────────────────────────
  approve(opts: {
    tenantId: string; decisionId: string; actionId: string; payloadHash: string;
    approverUserId: string; approverRole: "approver" | "admin";
    rationale: string | null; editedPayload: ActionPayload | null;
    requestId: string; correlationId: string;
  }): { approval: ApprovalRecord; casa: CasaDecision; action: ActionProposal } {
    // hard guard: the orchestrator/system can NEVER approve its own actions.
    // Checked before any state lookup so the guard holds even for unknown decisions.
    if (opts.approverUserId === CHIEF_AGENT_ID || opts.approverUserId.startsWith("system")) {
      throw new PipelineError("SELF_APPROVAL_FORBIDDEN", "Agents and system actors cannot approve actions; a human approver is required");
    }
    const state = this.must(opts.tenantId, opts.decisionId);
    if (state.halted) throw new PipelineError("DECISION_HALTED", "Decision was halted");
    const action = state.actions.find(a => a.actionId === opts.actionId);
    if (!action) throw new PipelineError("ACTION_NOT_FOUND", "Unknown actionId");
    if (state.declined.has(action.actionId)) {
      throw new PipelineError("ACTION_DECLINED", "This action was declined by a reviewer and cannot be approved; re-issue it instead");
    }
    if (!state.casaExec) throw new PipelineError("NO_EXEC_EVALUATION", "draft() has not completed");

    // expired proposals cannot be approved — they must be re-issued and re-reviewed
    if (this.isExpired(action)) {
      state.approvals.delete(action.actionId);
      this.ledger.append({
        decisionId: state.decisionId, tenantId: state.tenantId, eventType: "APPROVAL_EXPIRED",
        actorType: "system", actorId: "casa-engine", requestId: opts.requestId,
        correlationId: opts.correlationId, payloadHash: action.payloadHash,
        reasonCodes: ["PROPOSAL_EXPIRED"],
      });
      throw new PipelineError("APPROVAL_INVALID", "This proposal expired and must be re-issued before approval");
    }

    // approver authority check against CASA requirement
    if (state.casaExec.requiredApproverRole === "admin" && opts.approverRole !== "admin") {
      throw new PipelineError("APPROVER_INSUFFICIENT", "Admin approval required by policy");
    }

    // edit path: regenerate hash + re-evaluate; prior approvals invalidated
    if (opts.editedPayload) {
      if (opts.editedPayload.kind !== action.payload.kind) {
        throw new PipelineError("EDIT_KIND_MISMATCH", "Edited payload must keep the same action kind");
      }
      action.payload = ActionPayload.parse(opts.editedPayload);
      action.payloadHash = hashPayload(action.payload);
      state.approvals.delete(action.actionId);
      this.ledger.append({
        decisionId: state.decisionId, tenantId: state.tenantId, eventType: "EDITED",
        actorType: "human", actorId: opts.approverUserId, requestId: opts.requestId,
        correlationId: opts.correlationId, payloadHash: action.payloadHash,
        reasonCodes: ["PAYLOAD_EDITED_PRIOR_APPROVALS_INVALIDATED"],
      });
      state.casaExec = evaluateExecution({
        decisionId: state.decisionId, detected: state.detected,
        classification: state.classification!, profile: state.profile,
        actions: state.actions, customerMessage: state.draft?.customerMessage ?? "",
        internalNote: state.draft?.internalNote ?? null, trendSignal: state.draft?.trendSignal ?? null,
        missingEvidence: state.draft ? this.validateClaims(state.draft, state.profile) : (state.casaExec?.missingEvidence ?? []),
        // orchestrated decisions re-evaluate WITH context — an edit can never
        // shed the consent/quiet/frequency/automation/volume rule pack
        context: state.orchestrationContext ?? undefined,
      });
      this.ledger.append({
        decisionId: state.decisionId, tenantId: state.tenantId, eventType: "POLICY_EVALUATED",
        actorType: "system", actorId: "casa-engine", requestId: opts.requestId,
        correlationId: opts.correlationId, policyVersion: POLICY_VERSION,
        gate: state.casaExec.gate, matchedRules: state.casaExec.matchedRules,
        reasonCodes: state.casaExec.reasonCodes,
      });
      this.finalizeApprovalFlags(state.actions, state.casaExec);
    }

    // hash the approver saw must equal the current exact payload hash
    if (opts.payloadHash !== action.payloadHash) {
      throw new PipelineError("APPROVAL_HASH_MISMATCH", "Payload changed since it was displayed; re-review required");
    }
    if (state.casaExec.prohibitedActions.includes(action.actionId)) {
      throw new PipelineError("ACTION_PROHIBITED", "Policy prohibits this action");
    }

    const approval: ApprovalRecord = ApprovalRecord.parse({
      decisionId: state.decisionId, actionId: action.actionId, payloadHash: action.payloadHash,
      approverUserId: opts.approverUserId, approverRole: opts.approverRole,
      approvalDecision: "APPROVED", approvalRationale: opts.rationale,
      approvedAt: new Date().toISOString(), policyVersion: POLICY_VERSION,
    });
    if (state.approvals.has(action.actionId)) {
      // concurrent double-approval: keep first, surface duplicate
      this.ledger.append({
        decisionId: state.decisionId, tenantId: state.tenantId, eventType: "DUPLICATE_PREVENTED",
        actorType: "human", actorId: opts.approverUserId, requestId: opts.requestId,
        correlationId: opts.correlationId, payloadHash: action.payloadHash,
        reasonCodes: ["DUPLICATE_APPROVAL_IGNORED"],
      });
      return { approval: state.approvals.get(action.actionId)!, casa: state.casaExec, action };
    }
    state.approvals.set(action.actionId, approval);
    this.ledger.append({
      decisionId: state.decisionId, tenantId: state.tenantId, eventType: "APPROVED",
      actorType: "human", actorId: opts.approverUserId, requestId: opts.requestId,
      correlationId: opts.correlationId, payloadHash: action.payloadHash,
      policyVersion: POLICY_VERSION, approvalRecord: approval,
    });
    return { approval, casa: state.casaExec, action };
  }

  /**
   * Human decline of a proposed action. Binds to the exact payload hash the
   * reviewer saw, records a DECLINED ApprovalRecord in an APPROVAL_DECLINED
   * ledger event, and permanently refuses later execution of that action
   * (never auto-retried — enforced by the declined-set checks in approve/execute).
   */
  decline(opts: {
    tenantId: string; decisionId: string; actionId: string; payloadHash: string;
    approverUserId: string; approverRole: "approver" | "admin";
    rationale: string | null; requestId: string; correlationId: string;
  }): { declined: true; record: ApprovalRecord; action: ActionProposal } {
    const state = this.must(opts.tenantId, opts.decisionId);
    const action = state.actions.find(a => a.actionId === opts.actionId);
    if (!action) throw new PipelineError("ACTION_NOT_FOUND", "Unknown actionId");
    if (state.executed.has(action.actionId)) {
      throw new PipelineError("ACTION_ALREADY_EXECUTED", "This action already executed and cannot be declined");
    }
    // the hash the reviewer saw must equal the current exact payload hash
    if (opts.payloadHash !== action.payloadHash) {
      throw new PipelineError("APPROVAL_HASH_MISMATCH", "Payload changed since it was displayed; re-review required");
    }

    const record: ApprovalRecord = ApprovalRecord.parse({
      decisionId: state.decisionId, actionId: action.actionId, payloadHash: action.payloadHash,
      approverUserId: opts.approverUserId, approverRole: opts.approverRole,
      approvalDecision: "DECLINED", approvalRationale: opts.rationale,
      approvedAt: this.clock().toISOString(), policyVersion: POLICY_VERSION,
    });
    state.declined.add(action.actionId);
    state.approvals.delete(action.actionId); // any stored approval is void
    this.ledger.append({
      decisionId: state.decisionId, tenantId: state.tenantId, eventType: "APPROVAL_DECLINED",
      actorType: "human", actorId: opts.approverUserId, requestId: opts.requestId,
      correlationId: opts.correlationId, payloadHash: action.payloadHash,
      policyVersion: POLICY_VERSION, approvalRecord: record,
      reasonCodes: ["DECLINED_BY_REVIEWER"],
    });
    return { declined: true, record, action };
  }

  halt(opts: { tenantId: string; decisionId: string; actorId: string; reason: string; requestId: string; correlationId: string }) {
    const state = this.must(opts.tenantId, opts.decisionId);
    state.halted = true;
    this.ledger.append({
      decisionId: state.decisionId, tenantId: state.tenantId, eventType: "HALTED",
      actorType: "human", actorId: opts.actorId, requestId: opts.requestId,
      correlationId: opts.correlationId, reasonCodes: [opts.reason || "HUMAN_HALT"],
    });
  }

  // ── steps 10-11: execute approved hash → verify → ledger ──────────────────
  async execute(opts: {
    tenantId: string; decisionId: string; actionId: string; payloadHash: string;
    actorId: string; requestId: string; correlationId: string;
  }): Promise<IntegrationResult> {
    const state = this.must(opts.tenantId, opts.decisionId);
    if (state.halted) throw new PipelineError("DECISION_HALTED", "Decision was halted");
    const action = state.actions.find(a => a.actionId === opts.actionId);
    if (!action) throw new PipelineError("ACTION_NOT_FOUND", "Unknown actionId");
    if (state.declined.has(action.actionId)) {
      throw new PipelineError("ACTION_DECLINED", "This action was declined by a reviewer and will not execute");
    }
    if (!state.casaExec) throw new PipelineError("NO_EXEC_EVALUATION", "draft() has not completed");

    // idempotency at resource level: already executed → DUPLICATE, no re-write
    const prior = state.executed.get(action.actionId);
    if (prior) {
      this.ledger.append({
        decisionId: state.decisionId, tenantId: state.tenantId, eventType: "DUPLICATE_PREVENTED",
        actorType: "system", actorId: "dispatcher", requestId: opts.requestId,
        correlationId: opts.correlationId, payloadHash: action.payloadHash,
        integrationResult: { ...prior, status: "DUPLICATE" },
      });
      return { ...prior, status: "DUPLICATE" };
    }

    const gateBlocked =
      state.casaExec.gate === "HALT" ||
      state.casaExec.prohibitedActions.includes(action.actionId);
    const needsApproval = state.casaExec.gate !== "ALLOW" || action.requiresApproval;
    const approval = state.approvals.get(action.actionId);

    if (gateBlocked && action.type !== "COPY") {
      const blocked: IntegrationResult = {
        status: "BLOCKED", actionId: action.actionId,
        provider: action.type === "CREATE_GMAIL_DRAFT" ? (CONFIG.mockMode ? "mock_gmail" : "gmail")
          : action.type === "SEND_SMS" ? (CONFIG.mockMode ? "mock_sms" : "sms")
          : (CONFIG.mockMode ? "mock_airtable" : "airtable"),
        externalResourceId: null, verifiedAt: new Date().toISOString(),
        errorCode: "POLICY_HALT", sanitizedMessage: "Blocked by CASA policy",
      };
      this.ledger.append({
        decisionId: state.decisionId, tenantId: state.tenantId, eventType: "ACTION_BLOCKED",
        actorType: "system", actorId: "casa-engine", requestId: opts.requestId,
        correlationId: opts.correlationId, payloadHash: action.payloadHash,
        gate: "HALT", integrationResult: blocked,
      });
      return blocked;
    }

    if (needsApproval) {
      if (!approval) throw new PipelineError("APPROVAL_REQUIRED", "This action requires approval before execution");
      // R-EXP-001: expiry re-checked AT EXECUTE — an approval granted in time
      // cannot ride past the proposal's TTL.
      if (this.isExpired(action)) {
        state.approvals.delete(action.actionId);
        this.ledger.append({
          decisionId: state.decisionId, tenantId: state.tenantId, eventType: "APPROVAL_EXPIRED",
          actorType: "system", actorId: "casa-engine", requestId: opts.requestId,
          correlationId: opts.correlationId, payloadHash: action.payloadHash,
          reasonCodes: ["PROPOSAL_EXPIRED"],
        });
        throw new PipelineError("APPROVAL_INVALID", "This proposal expired before execution and must be re-issued");
      }
      const validity = approvalStillValid({
        approvedHash: approval.payloadHash, currentHash: action.payloadHash,
        approvedPolicyVersion: approval.policyVersion, currentPolicyVersion: POLICY_VERSION,
      });
      if (!validity.valid) {
        state.approvals.delete(action.actionId);
        throw new PipelineError("APPROVAL_INVALID", validity.reason ?? "Approval no longer valid");
      }
      if (opts.payloadHash !== action.payloadHash) {
        throw new PipelineError("HASH_MISMATCH", "Requested hash does not match current payload");
      }
    }

    this.ledger.append({
      decisionId: state.decisionId, tenantId: state.tenantId, eventType: "ACTION_DISPATCHED",
      actorType: "system", actorId: "dispatcher", requestId: opts.requestId,
      correlationId: opts.correlationId, payloadHash: action.payloadHash,
    });

    const integrations = loadTenantIntegrations()[state.tenantId] ?? { airtable: null, gmail: null };
    let outcome: IntegrationResult;
    try {
      if (action.payload.kind === "airtable_record") {
        // stamp final governance state into the record
        action.payload.fields = {
          ...action.payload.fields,
          ...(Object.keys(action.payload.fields).includes("Governance")
            ? { Governance: state.casaExec.gate === "ALLOW" ? "AUTO-ALLOWED" : "REVIEWED+APPROVED" }
            : {}),
        };
        outcome = await airtableCreateRecord(action.actionId, action.payload, integrations.airtable);
      } else if (action.payload.kind === "gmail_draft") {
        outcome = await gmailCreateDraft(action.actionId, action.payload, integrations.gmail);
      } else if (action.payload.kind === "copy") {
        outcome = {
          status: "SUCCEEDED", actionId: action.actionId, provider: CONFIG.mockMode ? "mock_airtable" : "airtable",
          externalResourceId: `clipboard_${sha256(action.payload.text).slice(0, 8)}`,
          verifiedAt: new Date().toISOString(), errorCode: null, sanitizedMessage: "Copy payload released to client",
        };
      } else {
        // sms — orchestrator-constructed actions only; dispatched through the
        // governed adapter (mock → verified mock_sms id; production → BLOCKED
        // INTEGRATION_NOT_CONFIGURED until a real provider exists).
        outcome = await smsSend(action.actionId, action.payload, null);
      }
    } catch (e) {
      outcome = {
        status: "FAILED", actionId: action.actionId,
        provider: action.payload.kind === "gmail_draft" ? "gmail" : action.payload.kind === "sms" ? "sms" : "airtable",
        externalResourceId: null, verifiedAt: new Date().toISOString(),
        errorCode: "ADAPTER_EXCEPTION", sanitizedMessage: (e as Error).message.slice(0, 120),
      };
    }

    this.ledger.append({
      decisionId: state.decisionId, tenantId: state.tenantId,
      eventType: outcome.status === "SUCCEEDED" ? "ACTION_SUCCEEDED" : outcome.status === "BLOCKED" ? "ACTION_BLOCKED" : "ACTION_FAILED",
      actorType: "integration", actorId: outcome.provider, requestId: opts.requestId,
      correlationId: opts.correlationId, payloadHash: action.payloadHash, integrationResult: outcome,
    });
    if (outcome.status === "SUCCEEDED") state.executed.set(action.actionId, outcome);
    return outcome;
  }

  private must(tenantId: string, decisionId: string): DecisionState {
    const s = decisions.get(key(tenantId, decisionId));
    if (!s) throw new PipelineError("DECISION_NOT_FOUND", "Unknown decision for this tenant");
    return s;
  }
}

export class PipelineError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
