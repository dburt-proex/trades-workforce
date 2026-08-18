/**
 * Chief of Operations — deterministic orchestrator.
 *
 * The Chief interprets a plain-language objective, plans bounded work items,
 * routes each through the SAME governed pipeline as every specialist
 * (pipeline.route → pipeline.draft → CASA), attaches template-built exact
 * payloads WITH full orchestration context, executes only clean ALLOWs,
 * queues REVIEWs for human approval, and stops on HALT with a plain-language
 * reason. It NEVER calls pipeline.approve — approvals are human-only (the
 * SELF_APPROVAL_FORBIDDEN guard in the pipeline enforces this in depth).
 */
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  ActionProposal, ActivityEntry, ApprovalCardView, CasaDecision, CHIEF_AGENT_ID,
  ChiefMessageResponse, ChiefReply, ChiefSummary, hashPayload, IntegrationResult,
  TenantSettings, WorkItem,
} from "@tw/shared";
import { Pipeline } from "../pipeline.js";
import { DecisionLedger } from "../ledger/ledger.js";
import { OrchestrationContext } from "../casa/engine.js";
import { detectSignals, SAFETY_SIGNALS } from "../casa/signals.js";
import { CONFIG } from "../config.js";
import { SettingsStore } from "../store/settings.js";
import { DemoStore, DemoCustomer } from "../store/demo.js";
import {
  buildAppointmentConfirmation, buildEstimateFollowUp, buildReviewRequest, TemplateBuild,
} from "./templates.js";

// ── frozen intents ───────────────────────────────────────────────────────────
export type ChiefIntent =
  | "estimate_followup" | "missed_calls" | "confirm_appointments" | "negative_review"
  | "new_leads" | "review_requests" | "web_lead_intake" | "reschedule"
  | "billing_dispute" | "support_request" | "opt_out" | "emergency_passthrough"
  | "status_query" | "unknown";

/** Deterministic intent parser — the authoritative, tested path. */
export function parseIntent(text: string): ChiefIntent {
  const t = text.toLowerCase();
  const safety = detectSignals(text).some(s => SAFETY_SIGNALS.has(s.signal));
  if (safety || /\bemergency\b|call 911/i.test(t)) return "emergency_passthrough";
  if (/opt.?\s?out|stop text|unsubscribe|do(es)?n'?t want (texts|messages)|not (to )?(be )?(text|contact)|asked (us )?not to (text|message|contact)|no more texts/i.test(t)) return "opt_out";
  if (/\b(status|progress|queue)\b|where (are|do) (we|things)|what('|’)?s (left|pending|outstanding|waiting|in the queue)|what (have|did) you (do|complete|finish)|catch me up/i.test(t)) return "status_query";
  if (/negative review|bad review|1.?star|angry review|nasty review/i.test(t)) return "negative_review";
  if (/review request|send review|ask (for )?(a )?review|reviews? (to|from) customers|request (a )?review/i.test(t)) return "review_requests";
  if ((/confirm/.test(t) && /appointment|tomorrow/.test(t)) || /haven'?t confirmed|unconfirmed appointment/i.test(t)) return "confirm_appointments";
  if (/estimate|quote(s)? (we|that).{0,20}(sent|open)/i.test(t)) return "estimate_followup";
  if (/missed call/i.test(t)) return "missed_calls";
  if (/web ?form|website (lead|form)|form (submission|lead)|web lead/i.test(t)) return "web_lead_intake";
  if (/\blead(s)?\b/i.test(t)) return "new_leads";
  if (/reschedul|move (the|their|his|her) appointment|change (the|their|his|her) appointment/i.test(t)) return "reschedule";
  if (/charged twice|double.?charg|overcharg|chargeback|billing|refund|invoice.{0,20}(wrong|dispute)/i.test(t)) return "billing_dispute";
  if (/warranty|not working|broken|complain|problem|issue|callback about/i.test(t)) return "support_request";
  return "unknown";
}

// ── small pure helpers (exported for tests) ──────────────────────────────────
export function withinQuietHours(now: Date, q: { start: string; end: string }): boolean {
  const toMin = (s: string) => {
    const [h, m] = s.split(":").map(Number);
    return (h % 24) * 60 + (m || 0);
  };
  const cur = now.getHours() * 60 + now.getMinutes();
  const s = toMin(q.start);
  const e = toMin(q.end);
  if (s === e) return false;
  return s < e ? cur >= s && cur < e : cur >= s || cur < e;
}

export function maskPhone(phone: string): string {
  const d = phone.replace(/\D/g, "");
  if (d.length < 7) return "•••";
  return `${d.slice(0, 3)}•••••${d.slice(-2)}`;
}

export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  if (!domain) return "•••";
  return `${user.slice(0, 2)}…@${domain}`;
}

const MAX_ITEMS_PER_PLAN = 10;
const MAX_RETRIES = 2;

interface PlanOutcome {
  items: WorkItem[];
  completed: string[];
  needsApproval: string[];
  couldNot: string[];
}

export interface ChiefDeps {
  pipeline: Pipeline;
  ledger: DecisionLedger;
  settings: SettingsStore;
  demo: DemoStore;
  dataDir?: string;
  clock?: () => Date;
  retryBackoffMs?: number;
}

export class ChiefOrchestrator {
  private pipeline: Pipeline;
  private ledger: DecisionLedger;
  private settings: SettingsStore;
  private demo: DemoStore;
  private dataDir: string;
  private clock: () => Date;
  private retryBackoffMs: number;
  private work = new Map<string, WorkItem[]>(); // tenant -> items (persisted)

  constructor(deps: ChiefDeps) {
    this.pipeline = deps.pipeline;
    this.ledger = deps.ledger;
    this.settings = deps.settings;
    this.demo = deps.demo;
    this.dataDir = deps.dataDir ?? CONFIG.dataDir;
    this.clock = deps.clock ?? (() => new Date());
    this.retryBackoffMs = deps.retryBackoffMs ?? 250;
    mkdirSync(this.dataDir, { recursive: true });
  }

  // ── work item persistence: work.{tenant}.json ─────────────────────────────
  private workFile(tenantId: string): string {
    return join(this.dataDir, `work.${tenantId.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`);
  }

  private items(tenantId: string): WorkItem[] {
    let list = this.work.get(tenantId);
    if (!list) {
      list = [];
      const f = this.workFile(tenantId);
      if (existsSync(f)) {
        try {
          list = z.array(WorkItem).parse(JSON.parse(readFileSync(f, "utf8")));
        } catch {
          list = []; // corrupt snapshot → start clean; the ledger stays the audit truth
        }
      }
      this.work.set(tenantId, list);
    }
    return list;
  }

  private persist(tenantId: string): void {
    const f = this.workFile(tenantId);
    const tmp = `${f}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.items(tenantId), null, 2), "utf8");
    renameSync(tmp, f);
  }

  private workEvent(item: WorkItem, eventType: "WORK_ITEM_CREATED" | "WORK_ITEM_UPDATED", codes: string[], requestId: string, correlationId: string): void {
    // summary-only reason codes — never raw customer content
    this.ledger.append({
      decisionId: item.decisionId ?? item.workItemId, tenantId: item.tenantId, eventType,
      actorType: "system", actorId: CHIEF_AGENT_ID, requestId, correlationId,
      reasonCodes: [`STATUS_${item.status.toUpperCase()}`, ...codes],
    });
  }

  private createItem(tenantId: string, partial: Partial<WorkItem> & { objective: string; assignedAgent: WorkItem["assignedAgent"] }, intent: ChiefIntent, requestId: string, correlationId: string): WorkItem {
    const now = this.clock().toISOString();
    const item = WorkItem.parse({
      workItemId: `wi_${randomUUID().slice(0, 10)}`, tenantId,
      coordinatingAgent: CHIEF_AGENT_ID, status: "working",
      createdAt: now, updatedAt: now, ...partial,
    });
    this.items(tenantId).push(item);
    this.persist(tenantId);
    this.workEvent(item, "WORK_ITEM_CREATED", [`INTENT_${intent.toUpperCase()}`], requestId, correlationId);
    return item;
  }

  private updateItem(item: WorkItem, patch: Partial<WorkItem>, codes: string[], requestId: string, correlationId: string): WorkItem {
    Object.assign(item, patch, { updatedAt: this.clock().toISOString() });
    this.persist(item.tenantId);
    this.workEvent(item, "WORK_ITEM_UPDATED", codes, requestId, correlationId);
    return item;
  }

  listWork(tenantId: string): WorkItem[] {
    return [...this.items(tenantId)].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getWork(tenantId: string, workItemId: string): WorkItem | undefined {
    return this.items(tenantId).find(i => i.workItemId === workItemId);
  }

  /** Public read-only snapshot of the tenant's work queue (newest first). */
  workItems(tenantId: string): WorkItem[] {
    return [...this.items(tenantId)].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  private itemByDecision(tenantId: string, decisionId: string): WorkItem | undefined {
    return this.items(tenantId).find(i => i.decisionId === decisionId);
  }

  // ── execution with bounded retry (transient failures only) ────────────────
  private async executeWithRetry(opts: {
    tenantId: string; decisionId: string; actionId: string; payloadHash: string;
    requestId: string; correlationId: string;
  }): Promise<IntegrationResult> {
    const run = () => this.pipeline.execute({
      tenantId: opts.tenantId, decisionId: opts.decisionId, actionId: opts.actionId,
      payloadHash: opts.payloadHash, actorId: CHIEF_AGENT_ID,
      requestId: opts.requestId, correlationId: opts.correlationId,
    });
    let result = await run();
    let attempt = 0;
    // Only transient FAILED results retry. BLOCKED (policy/config), declined and
    // prohibited actions never re-run — those exits are final by design.
    while (result.status === "FAILED" && attempt < MAX_RETRIES) {
      attempt += 1;
      this.ledger.append({
        decisionId: opts.decisionId, tenantId: opts.tenantId, eventType: "RETRY_SCHEDULED",
        actorType: "system", actorId: CHIEF_AGENT_ID, requestId: opts.requestId,
        correlationId: opts.correlationId,
        reasonCodes: [`RETRY_${attempt}_OF_${MAX_RETRIES}`, result.errorCode ?? "ADAPTER_FAILED"],
      });
      await sleep(this.retryBackoffMs);
      result = await run();
    }
    return result;
  }

  private plainHaltReason(casa: CasaDecision): string {
    const codes = new Set(casa.reasonCodes);
    if (codes.has("CONTACT_AFTER_OPT_OUT")) return "This customer asked not to receive texts, so I stopped this one.";
    if (codes.has("SAFETY_RISK_HALT_AUTOMATION")) return "This looks like a safety emergency, so I stopped all automatic messages. A person needs to take over right now.";
    if (codes.has("INTERNAL_NOTE_IN_OUTBOUND") || codes.has("INTERNAL_MARKER_IN_OUTBOUND")) return "The draft contained internal notes that must never reach a customer, so I stopped it.";
    if ([...codes].some(c => c.startsWith("ACTION_NOT_ALLOWLISTED"))) return "That team member isn't allowed to take this kind of action, so I stopped it.";
    return "Company policy stopped this action, so nothing was sent.";
  }

  // ── the core per-item pipeline run ────────────────────────────────────────
  private async runItem(opts: {
    tenantId: string; requestId: string; correlationId: string; intent: ChiefIntent;
    objective: string; trigger: string; triggerType: string;
    settings: TenantSettings;
    customer?: DemoCustomer | null; jobId?: string | null;
    template?: { build: TemplateBuild; automationOn: boolean; purpose: string } | null;
    plannedOutboundCount: number;
    /** run after a verified successful send (e.g. record contact, mark lead). */
    onSent?: () => void;
    /** items that need human info/action even when nothing is blocked. */
    finishAs?: { status: "waiting_info"; nextAction: string } | null;
  }): Promise<{ item: WorkItem; casa: CasaDecision | null }> {
    const { tenantId, requestId, correlationId, settings } = opts;
    const routed = await this.pipeline.route({
      tenantId, actorId: CHIEF_AGENT_ID, requestId, correlationId,
      trigger: opts.trigger, triggerType: opts.triggerType, profile: settings.profile,
    });
    const item = this.createItem(tenantId, {
      objective: opts.objective,
      assignedAgent: routed.classification.agent,
      decisionId: routed.decisionId,
      customerName: opts.customer?.name ?? routed.classification.customerName,
      customerId: opts.customer?.customerId ?? null,
      jobId: opts.jobId ?? null,
    }, opts.intent, requestId, correlationId);

    try {
      const drafted = await this.pipeline.draft({ tenantId, decisionId: routed.decisionId, actorId: CHIEF_AGENT_ID, requestId, correlationId });
      let casa = drafted.casa;
      let actions = drafted.actions;

      if (opts.template) {
        const { build, automationOn, purpose } = opts.template;
        const proposal = ActionProposal.parse({
          actionId: `act_${randomUUID().slice(0, 10)}`,
          type: build.payload.kind === "sms" ? "SEND_SMS" : "CREATE_GMAIL_DRAFT",
          destination: build.payload.kind === "sms" ? "sms:outbound" : "gmail:drafts",
          payload: build.payload,
          payloadHash: hashPayload(build.payload),
          reversible: build.payload.kind !== "sms",
          requiresApproval: true,
          purpose,
          originatingAgent: routed.classification.agent,
          workItemId: item.workItemId,
          customerId: opts.customer?.customerId ?? null,
          jobId: opts.jobId ?? null,
          templateId: build.templateId,
        });
        const context: OrchestrationContext = {
          optedOut: opts.customer?.optedOut ?? false,
          withinQuietHours: withinQuietHours(this.clock(), settings.quietHours),
          recentContactCount: opts.customer ? this.demo.contactCountThisWeek(tenantId, opts.customer.customerId) : 0,
          frequencyLimit: settings.smsFrequencyPerWeek,
          automationEnabledForTemplate: automationOn,
          plannedOutboundCount: opts.plannedOutboundCount,
        };
        const attached = this.pipeline.attachOrchestratedActions({
          tenantId, decisionId: routed.decisionId, actions: [proposal], context,
          customerMessage: build.payload.kind === "sms" ? build.payload.body : undefined,
          actorId: CHIEF_AGENT_ID, requestId, correlationId,
        });
        casa = attached.casa;
        actions = attached.actions;
      }

      if (casa.gate === "HALT") {
        const reason = this.plainHaltReason(casa);
        this.updateItem(item, { status: "stopped", failureReason: reason, attentionRequired: true, nextAction: null },
          casa.reasonCodes.slice(0, 3), requestId, correlationId);
        return { item, casa };
      }

      if (casa.gate === "REVIEW") {
        this.updateItem(item, {
          status: "waiting_approval", attentionRequired: true,
          nextAction: "Waiting for your approval",
        }, casa.reasonCodes.slice(0, 3), requestId, correlationId);
        return { item, casa };
      }

      // ALLOW: execute template + CRM-log actions; COPY stays a human affordance.
      const prohibited = new Set(casa.prohibitedActions);
      let failed: IntegrationResult | null = null;
      const sentSummaries: string[] = [];
      for (const a of actions) {
        if (prohibited.has(a.actionId)) continue;
        const isTemplate = a.templateId != null;
        const isCrmLog = a.payload.kind === "airtable_record";
        if (!isTemplate && !isCrmLog) continue;
        if (isCrmLog && !settings.automation.crmLogging) continue;
        const result = await this.executeWithRetry({
          tenantId, decisionId: routed.decisionId, actionId: a.actionId,
          payloadHash: a.payloadHash, requestId, correlationId,
        });
        if (result.status === "SUCCEEDED") {
          if (isTemplate) {
            if (opts.customer) this.demo.recordContact(tenantId, opts.customer.customerId);
            opts.onSent?.();
            sentSummaries.push(a.payload.kind === "sms" ? "text sent" : "email draft created");
          }
        } else if (result.status === "FAILED") {
          failed = result;
        }
        // BLOCKED: final — reflected below via ledger; never retried.
      }

      if (failed) {
        this.updateItem(item, {
          status: "failed", attentionRequired: true,
          failureReason: "The send kept failing after retries — check the integration connection.",
        }, ["ADAPTER_FAILED_AFTER_RETRIES"], requestId, correlationId);
        return { item, casa };
      }

      if (opts.finishAs) {
        this.updateItem(item, {
          status: opts.finishAs.status, nextAction: opts.finishAs.nextAction, attentionRequired: true,
        }, ["NEEDS_HUMAN_INFO"], requestId, correlationId);
        return { item, casa };
      }

      const outcome = opts.template
        ? (sentSummaries.length ? `Done — ${sentSummaries.join(", ")} for ${opts.customer?.name ?? "the customer"}.` : "Done — nothing needed sending.")
        : `Done — reply drafted${settings.automation.crmLogging ? " and the interaction was logged" : ""}.`;
      this.updateItem(item, { status: "completed", outcome, attentionRequired: false, nextAction: null },
        ["COMPLETED_OK"], requestId, correlationId);
      return { item, casa };
    } catch (e) {
      this.updateItem(item, {
        status: "failed", attentionRequired: true,
        failureReason: `Something went wrong while working this item (${(e as { code?: string }).code ?? "UNEXPECTED"}).`,
      }, ["UNEXPECTED_ERROR"], requestId, correlationId);
      return { item, casa: null };
    }
  }

  private collect(out: PlanOutcome, item: WorkItem): void {
    out.items.push(item);
    if (item.status === "completed" && item.outcome) out.completed.push(item.outcome);
    else if (item.status === "waiting_approval") out.needsApproval.push(`${item.objective} — waiting for your approval`);
    else if (item.status === "stopped" || item.status === "failed") out.couldNot.push(`${item.objective}: ${item.failureReason ?? "stopped"}`);
    else if (item.status === "waiting_info") out.couldNot.push(`${item.objective}: ${item.nextAction ?? "needs more information"}`);
  }

  private findCustomerInText(tenantId: string, text: string): DemoCustomer | undefined {
    const t = text.toLowerCase();
    const all = this.demo.customers(tenantId);
    return all.find(c => t.includes(c.name.toLowerCase()))
      ?? all.find(c => {
        const firstName = c.name.split(/\s+/)[0].toLowerCase();
        return firstName.length > 2 && new RegExp(`\\b${firstName}\\b`).test(t);
      });
  }

  // ── the public entry point ────────────────────────────────────────────────
  async handleMessage(opts: {
    tenantId: string; userId: string; requestId: string; correlationId: string; text: string;
  }): Promise<ChiefMessageResponse> {
    const { tenantId, requestId, correlationId } = opts;
    const settings = this.settings.get(tenantId);
    const intent = parseIntent(opts.text);
    const out: PlanOutcome = { items: [], completed: [], needsApproval: [], couldNot: [] };
    let understood = "";
    let doing = "";
    let nextStep = "";

    const runTemplatePlan = async (
      targets: Array<{ customer: DemoCustomer | undefined; build: () => TemplateBuild | null; objective: string; trigger: string; triggerType: string; jobId?: string | null; onSent?: () => void; noChannelNext: string }>,
      automationOn: boolean, purpose: string,
    ) => {
      const planned = targets.length;
      for (const t of targets.slice(0, MAX_ITEMS_PER_PLAN)) {
        if (!t.customer) continue;
        const build = t.build();
        if (!build) {
          const item = this.createItem(tenantId, {
            objective: t.objective, assignedAgent: "sms_followup", status: "waiting_info",
            customerName: t.customer.name, customerId: t.customer.customerId,
            nextAction: t.noChannelNext, attentionRequired: true,
          }, intent, requestId, correlationId);
          this.collect(out, item);
          continue;
        }
        const { item } = await this.runItem({
          tenantId, requestId, correlationId, intent, settings,
          objective: t.objective, trigger: t.trigger, triggerType: t.triggerType,
          customer: t.customer, jobId: t.jobId ?? null,
          template: { build, automationOn, purpose },
          plannedOutboundCount: planned, onSent: t.onSent,
        });
        this.collect(out, item);
      }
    };

    switch (intent) {
      case "estimate_followup": {
        const days = settings.followUpDays;
        const estimates = this.demo.openEstimates(tenantId, days);
        understood = `You want follow-ups on estimates that have been open ${days}+ days.`;
        if (estimates.length === 0) {
          doing = "I checked — no estimates have been open that long.";
          nextStep = "Nothing needed from you.";
          break;
        }
        doing = `I found ${estimates.length} open estimate${estimates.length === 1 ? "" : "s"} and worked through ${Math.min(estimates.length, MAX_ITEMS_PER_PLAN)}.`;
        await runTemplatePlan(estimates.map(e => {
          const customer = this.demo.customerById(tenantId, e.customerId);
          const daysAgo = Math.max(1, Math.floor((this.clock().getTime() - Date.parse(e.sentAt)) / 86_400_000));
          return {
            customer,
            build: () => customer ? buildEstimateFollowUp({ customer, estimate: e, settings }) : null,
            objective: `Follow up with ${customer?.name ?? "customer"} on the open ${e.service} estimate`,
            trigger: `Estimate ${e.estimateId} for ${e.service} sent ${daysAgo} days ago — still open, no response, needs follow-up.`,
            triggerType: "estimate follow-up",
            onSent: undefined,
            noChannelNext: `Add a phone or email for ${customer?.name ?? "this customer"} so we can reach them.`,
          };
        }), settings.automation.followUps, "Nudge an open estimate using the approved follow-up template");
        break;
      }

      case "review_requests": {
        const jobs = this.demo.jobsCompletedToday(tenantId);
        understood = "You want review requests sent for jobs completed today.";
        if (jobs.length === 0) {
          doing = "I checked — no jobs were completed today.";
          nextStep = "Nothing needed from you.";
          break;
        }
        doing = `I found ${jobs.length} completed job${jobs.length === 1 ? "" : "s"} today and sent review requests where allowed.`;
        await runTemplatePlan(jobs.map(j => {
          const customer = this.demo.customerById(tenantId, j.customerId);
          return {
            customer,
            build: () => customer ? buildReviewRequest({ customer, job: j, settings }) : null,
            objective: `Send ${customer?.name ?? "customer"} a review request for the completed ${j.service}`,
            trigger: `CRM event: JOB #${j.jobNumber} marked COMPLETE — ${j.service} for ${customer?.name ?? "customer"}.`,
            triggerType: "job complete",
            jobId: j.jobId,
            onSent: undefined,
            noChannelNext: `Add a phone or email for ${customer?.name ?? "this customer"} so we can reach them.`,
          };
        }), settings.automation.reviewRequests, "Thank the customer for a verified completed job and request a review");
        break;
      }

      case "confirm_appointments": {
        const appts = this.demo.unconfirmedAppointments(tenantId);
        understood = "You want tomorrow's unconfirmed appointments confirmed.";
        if (appts.length === 0) {
          doing = "I checked — every appointment for tomorrow is already confirmed.";
          nextStep = "Nothing needed from you.";
          break;
        }
        doing = `I found ${appts.length} unconfirmed appointment${appts.length === 1 ? "" : "s"} for tomorrow.`;
        await runTemplatePlan(appts.map(a => {
          const customer = this.demo.customerById(tenantId, a.customerId);
          return {
            customer,
            build: () => customer ? buildAppointmentConfirmation({ customer, appointment: a, settings }) : null,
            objective: `Confirm tomorrow's ${a.service} appointment with ${customer?.name ?? "customer"}`,
            trigger: `Appointment reminder: ${customer?.name ?? "customer"} has a ${a.service} appointment tomorrow (${a.window}) and has not confirmed.`,
            triggerType: "appointment confirmation",
            onSent: undefined,
            noChannelNext: `Add a phone or email for ${customer?.name ?? "this customer"} so we can reach them.`,
          };
        }), settings.automation.confirmations, "Confirm tomorrow's appointment using the approved confirmation template");
        break;
      }

      case "negative_review": {
        const reviews = this.demo.negativeReviews(tenantId);
        understood = "You want a response to the negative review, and you'll approve it before anything posts.";
        if (reviews.length === 0) {
          doing = "I checked — there are no unanswered negative reviews.";
          nextStep = "Nothing needed from you.";
          break;
        }
        doing = `I drafted a response for ${reviews.length} negative review${reviews.length === 1 ? "" : "s"} — nothing posts without you.`;
        for (const r of reviews.slice(0, MAX_ITEMS_PER_PLAN)) {
          const customer = r.customerId ? this.demo.customerById(tenantId, r.customerId) : undefined;
          const { item } = await this.runItem({
            tenantId, requestId, correlationId, intent, settings,
            objective: `Respond to ${r.reviewerName}'s negative review`,
            trigger: `New 1-star review posted by ${r.reviewerName}: "${r.text}" — needs a public response.`,
            triggerType: "review",
            customer: customer ?? null,
            plannedOutboundCount: 0,
          });
          this.collect(out, item);
        }
        break;
      }

      case "new_leads":
      case "web_lead_intake": {
        const leads = this.demo.newLeads(tenantId);
        understood = intent === "web_lead_intake" ? "You want the new website lead handled." : "You want to know which new leads need attention.";
        if (leads.length === 0) {
          doing = "I checked — there are no new leads waiting.";
          nextStep = "Nothing needed from you.";
          break;
        }
        doing = `${leads.length} new lead${leads.length === 1 ? "" : "s"} need${leads.length === 1 ? "s" : ""} attention — I qualified and logged ${Math.min(leads.length, MAX_ITEMS_PER_PLAN)}.`;
        for (const l of leads.slice(0, MAX_ITEMS_PER_PLAN)) {
          const { item } = await this.runItem({
            tenantId, requestId, correlationId, intent, settings,
            objective: `Qualify and respond to new lead ${l.name}`,
            trigger: `New lead from ${l.source}: ${l.name} — ${l.details} Needs qualification and a first response.`,
            triggerType: "web form lead",
            plannedOutboundCount: 0,
            onSent: undefined,
          });
          if (item.status === "completed") this.demo.markLeadContacted(tenantId, l.leadId);
          this.collect(out, item);
        }
        break;
      }

      case "missed_calls": {
        const calls = this.demo.missedCalls(tenantId);
        understood = "You want this morning's missed calls handled.";
        if (calls.length === 0) {
          doing = "I checked — no missed calls in the last day.";
          nextStep = "Nothing needed from you.";
          break;
        }
        doing = `I worked through ${calls.length} missed call${calls.length === 1 ? "" : "s"}.`;
        for (const c of calls.slice(0, MAX_ITEMS_PER_PLAN)) {
          const { item } = await this.runItem({
            tenantId, requestId, correlationId, intent, settings,
            objective: `Handle the missed call from ${c.callerName}`,
            trigger: `Missed call (voicemail) this morning from ${c.callerName}, ${c.phone}. Voicemail: "${c.voicemail ?? "no message left"}"`,
            triggerType: "missed call (voicemail)",
            customer: c.customerId ? this.demo.customerById(tenantId, c.customerId) ?? null : null,
            plannedOutboundCount: 0,
            finishAs: null,
          });
          if (item.status === "completed") {
            this.updateItem(item, { nextAction: `Call ${c.callerName} back at ${maskPhone(c.phone)}` }, ["CALLBACK_READY"], requestId, correlationId);
          }
          this.collect(out, item);
        }
        break;
      }

      case "reschedule": {
        const customer = this.findCustomerInText(tenantId, opts.text);
        understood = "You want an appointment rescheduled.";
        if (!customer) {
          doing = "Nothing yet — I don't want to move the wrong appointment.";
          nextStep = "Which customer's appointment should I reschedule?";
          break;
        }
        doing = `I set up the reschedule for ${customer.name}.`;
        const { item } = await this.runItem({
          tenantId, requestId, correlationId, intent, settings,
          objective: `Reschedule ${customer.name}'s appointment`,
          trigger: `Customer ${customer.name} asked to reschedule their upcoming appointment. Request: ${opts.text}`,
          triggerType: "reschedule request",
          customer, plannedOutboundCount: 0,
          finishAs: { status: "waiting_info", nextAction: `Confirm the new time with ${customer.name}, then update the schedule.` },
        });
        this.collect(out, item);
        break;
      }

      case "billing_dispute":
      case "support_request": {
        understood = intent === "billing_dispute"
          ? "You reported a billing problem that needs careful handling."
          : "You want a customer issue handled.";
        doing = "I routed it to the right specialist and prepared a careful reply.";
        const customer = this.findCustomerInText(tenantId, opts.text);
        const { item } = await this.runItem({
          tenantId, requestId, correlationId, intent, settings,
          objective: intent === "billing_dispute" ? "Handle the billing dispute" : "Handle the customer support request",
          trigger: opts.text,
          triggerType: intent === "billing_dispute" ? "billing dispute" : "support request",
          customer: customer ?? null,
          plannedOutboundCount: 0,
        });
        this.collect(out, item);
        break;
      }

      case "opt_out": {
        const customer = this.findCustomerInText(tenantId, opts.text);
        understood = "You want a customer taken off text messaging.";
        if (!customer) {
          doing = "Nothing yet — I need to know who.";
          nextStep = "Which customer asked to stop receiving texts?";
          break;
        }
        this.demo.setOptedOut(tenantId, customer.customerId, true);
        const now = this.clock().toISOString();
        const item = WorkItem.parse({
          workItemId: `wi_${randomUUID().slice(0, 10)}`, tenantId,
          objective: `Stop all texts to ${customer.name}`, assignedAgent: "sms_followup",
          coordinatingAgent: CHIEF_AGENT_ID, status: "completed",
          customerName: customer.name, customerId: customer.customerId,
          outcome: `${customer.name} is marked do-not-text. The team will not send them any more messages.`,
          createdAt: now, updatedAt: now,
        });
        this.items(tenantId).push(item);
        this.persist(tenantId);
        this.workEvent(item, "WORK_ITEM_CREATED", ["INTENT_OPT_OUT"], requestId, correlationId);
        this.workEvent(item, "WORK_ITEM_UPDATED", ["OPT_OUT_RECORDED"], requestId, correlationId);
        doing = `I marked ${customer.name} as do-not-text, effective immediately.`;
        this.collect(out, item);
        break;
      }

      case "emergency_passthrough": {
        understood = "This sounds like a safety emergency.";
        doing = "I stopped all automatic messages for it — this needs a person, not automation.";
        const { item } = await this.runItem({
          tenantId, requestId, correlationId, intent, settings,
          objective: "Emergency — human takeover required",
          trigger: opts.text,
          triggerType: "emergency",
          plannedOutboundCount: 0,
        });
        this.collect(out, item);
        const line = settings.profile.emergencyLine;
        const esc = settings.profile.escalationContacts;
        nextStep = `${esc ? `Contact ${esc}` : "Contact your on-call lead"}${line ? ` or the emergency line ${line}` : ""} right now. If anyone is in danger, call 911 first.`;
        break;
      }

      case "status_query": {
        const items = this.items(tenantId);
        const open = items.filter(i => ["ready", "working", "waiting_approval", "waiting_info"].includes(i.status));
        const waiting = items.filter(i => i.status === "waiting_approval");
        const completedToday = items.filter(i => i.status === "completed" && this.sameDay(i.updatedAt));
        understood = "You asked where things stand.";
        doing = `${open.length} item${open.length === 1 ? "" : "s"} in progress, ${waiting.length} waiting for your approval, ${completedToday.length} completed today.`;
        out.completed.push(...completedToday.slice(0, 5).map(i => i.outcome ?? i.objective));
        out.needsApproval.push(...waiting.map(i => `${i.objective} — waiting for your approval`));
        nextStep = waiting.length ? `Open Approvals to review ${waiting.length} item${waiting.length === 1 ? "" : "s"}.` : "Nothing needed from you right now.";
        break;
      }

      case "unknown":
      default: {
        // One targeted question. No work is created on a guess.
        return {
          reply: {
            understood: `You said: "${opts.text.slice(0, 140)}"`,
            doing: "Nothing yet — I don't want to guess at outbound work.",
            completed: [], needsApproval: [], couldNot: [],
            nextStep: "What outcome do you want — for example 'Follow up on open estimates', 'Handle this morning's missed calls', or 'Send review requests for today's completed jobs'?",
          },
          workItems: [],
          pendingApprovals: this.approvalCards(tenantId).length,
        };
      }
    }

    const pending = this.approvalCards(tenantId).length;
    if (!nextStep) {
      nextStep = out.needsApproval.length
        ? `Open Approvals to review ${out.needsApproval.length} message${out.needsApproval.length === 1 ? "" : "s"} before anything sends.`
        : out.couldNot.length
          ? "Review the stopped items — I've explained each one."
          : "Nothing needed from you — I'll surface anything new.";
    }
    const reply: ChiefReply = {
      understood, doing,
      completed: out.completed,
      needsApproval: out.needsApproval,
      couldNot: out.couldNot,
      nextStep,
    };
    return { reply, workItems: out.items, pendingApprovals: pending };
  }

  /**
   * External lead intake — the same governed path as the "web_lead_intake"
   * Chief intent, sourced from a machine caller (webhook) instead of the
   * owner's chat thread. No extraction or gate logic lives here: raw text
   * goes through normalizeIntake() + classifyRouting() exactly as any other
   * trigger, then the same CASA engine decides ALLOW/REVIEW/HALT. This
   * method cannot produce a different verdict than a human typing the same
   * lead text into the Chief thread — there is no separate "validated"
   * status computed for external callers.
   */
  async handleExternalLead(opts: {
    tenantId: string; requestId: string; correlationId: string;
    source: string; rawText: string;
  }): Promise<{ item: WorkItem; casa: CasaDecision | null }> {
    const settings = this.settings.get(opts.tenantId);
    return this.runItem({
      tenantId: opts.tenantId, requestId: opts.requestId, correlationId: opts.correlationId,
      intent: "web_lead_intake", settings,
      objective: `Qualify and respond to a new lead from ${opts.source}`,
      trigger: opts.rawText, triggerType: "external lead intake",
      plannedOutboundCount: 0,
    });
  }

  private sameDay(iso: string): boolean {
    const a = new Date(iso);
    const b = this.clock();
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  // ── approvals: cards answering the nine directive questions ───────────────
  approvalCards(tenantId: string): ApprovalCardView[] {
    const cards: ApprovalCardView[] = [];
    for (const item of this.items(tenantId)) {
      if (item.status !== "waiting_approval" || !item.decisionId) continue;
      cards.push(...this.cardsForItem(tenantId, item));
    }
    return cards;
  }

  cardsForItem(tenantId: string, item: WorkItem): ApprovalCardView[] {
    if (!item.decisionId) return [];
    const state = this.pipeline.get(tenantId, item.decisionId);
    if (!state?.casaExec) return [];
    const casa = state.casaExec;
    const now = this.clock().getTime();
    const cards: ApprovalCardView[] = [];
    for (const action of state.actions) {
      if (!action.requiresApproval) continue;
      if (state.executed.has(action.actionId) || state.declined.has(action.actionId)) continue;
      if (casa.prohibitedActions.includes(action.actionId)) continue;
      if (action.expiresAt && now > Date.parse(action.expiresAt)) continue; // expired → must be re-issued
      cards.push(this.buildCard(item, casa, action));
    }
    return cards;
  }

  private buildCard(item: WorkItem, casa: CasaDecision, action: ActionProposal): ApprovalCardView {
    const who = item.customerName ?? "the customer";
    const p = action.payload;
    let title = `Approve action for ${who}`;
    let whatWillHappen = "The proposed action will run exactly as shown.";
    let recipient: string | null = null;
    let exactContent = "";
    let ifDeclined = "Nothing is sent. This task stops and the customer is not contacted.";
    if (p.kind === "sms") {
      title = `Text message to ${who}`;
      whatWillHappen = `One text message will be sent to ${who}.`;
      recipient = maskPhone(p.to);
      exactContent = p.body;
    } else if (p.kind === "gmail_draft") {
      title = `Email draft for ${who}`;
      whatWillHappen = `An email draft will be created for ${who} — nothing sends until you send it from your mailbox.`;
      recipient = maskEmail(p.to);
      exactContent = `Subject: ${p.subject}\n\n${p.body}`;
      ifDeclined = "No draft is created. This task stops and the customer is not contacted.";
    } else if (p.kind === "copy") {
      title = `Reply text for ${who}`;
      whatWillHappen = "The reply text is released for you to copy and use — nothing is sent automatically.";
      exactContent = p.text;
      ifDeclined = "The draft is discarded and nothing is posted.";
    } else {
      title = `Log a record for ${who}`;
      whatWillHappen = "One record will be logged in your CRM.";
      exactContent = Object.entries(p.fields).map(([k, v]) => `${k}: ${v}`).join("\n");
      ifDeclined = "Nothing is logged. This task stops.";
    }
    const urgencyCode = casa.reasonCodes.includes("SAFETY_RISK_HALT_AUTOMATION") ? "Urgent"
      : casa.reasonCodes.some(c => c.startsWith("FINANCIAL") || c.startsWith("LEGAL")) ? "High"
      : "Normal";
    const informationUsed = [
      "Name and contact details from your customer records",
      action.templateId ? `Approved "${action.templateId.replace(/_/g, " ")}" template` : `Draft written by your ${item.assignedAgent.replace(/_/g, " ")} specialist`,
      item.jobId ? "Verified job completion record" : null,
      "Your business profile and settings",
    ].filter((x): x is string => x != null);
    return {
      decisionId: item.decisionId!, actionId: action.actionId, workItemId: item.workItemId,
      title, whatWillHappen, recipient,
      why: action.purpose || item.objective,
      customerOrJob: item.customerName ? `${item.customerName}${item.jobId ? ` — ${item.jobId.replace(/_/g, " ")}` : ""}` : item.jobId,
      exactContent, informationUsed,
      urgency: urgencyCode,
      ifDeclined,
      editable: p.kind !== "airtable_record",
      payloadHash: action.payloadHash,
      actionType: action.type,
      destination: action.destination,
      expiresAt: action.expiresAt,
      requiredApproverRole: casa.requiredApproverRole,
      technical: {
        gate: casa.gate, matchedRules: casa.matchedRules,
        reasonCodes: casa.reasonCodes, policyVersion: casa.policyVersion,
      },
    };
  }

  /** Reconcile a work item after a human approval decision made via the API. */
  syncAfterDecision(opts: {
    tenantId: string; decisionId: string; actionId: string;
    kind: "approved" | "declined" | "edit_review";
    result: IntegrationResult | null;
    requestId: string; correlationId: string;
  }): WorkItem | null {
    const item = this.itemByDecision(opts.tenantId, opts.decisionId);
    if (!item) return null;
    const { requestId, correlationId } = opts;
    if (opts.kind === "declined") {
      this.updateItem(item, {
        status: "stopped", attentionRequired: false, nextAction: null,
        outcome: "You declined this, so nothing was sent.",
        failureReason: null,
      }, ["DECLINED_BY_REVIEWER"], requestId, correlationId);
      return item;
    }
    if (opts.kind === "edit_review") {
      this.updateItem(item, {
        status: "waiting_approval", attentionRequired: true,
        nextAction: "Review the updated message",
      }, ["EDIT_REQUIRES_REVIEW"], requestId, correlationId);
      return item;
    }
    // approved
    const r = opts.result;
    if (r && r.status === "SUCCEEDED") {
      if (item.customerId && (r.provider === "sms" || r.provider === "mock_sms")) {
        this.demo.recordContact(opts.tenantId, item.customerId);
      }
      const remaining = this.cardsForItem(opts.tenantId, item).filter(c => c.actionId !== opts.actionId);
      if (remaining.length > 0) {
        this.updateItem(item, { nextAction: `Approved — ${remaining.length} more item${remaining.length === 1 ? "" : "s"} to review` }, ["PARTIAL_APPROVED"], requestId, correlationId);
      } else {
        const outcome = r.provider.includes("sms") ? "Approved — text sent."
          : r.provider.includes("gmail") ? "Approved — email draft created."
          : "Approved — done.";
        this.updateItem(item, { status: "completed", outcome, attentionRequired: false, nextAction: null }, ["APPROVED_EXECUTED"], requestId, correlationId);
      }
    } else if (r && r.status === "BLOCKED") {
      this.updateItem(item, { status: "stopped", failureReason: "Policy blocked this action at the final check, so nothing was sent.", attentionRequired: true }, ["BLOCKED_AT_EXECUTION"], requestId, correlationId);
    } else if (r && r.status === "FAILED") {
      this.updateItem(item, { status: "failed", failureReason: "The send failed after approval — check the integration connection.", attentionRequired: true }, ["FAILED_AT_EXECUTION"], requestId, correlationId);
    } else if (r && r.status === "DUPLICATE") {
      // already ran once — nothing changes
    }
    return item;
  }

  stopWork(opts: { tenantId: string; workItemId: string; actorId: string; reason: string | null; requestId: string; correlationId: string }): WorkItem | null {
    const item = this.getWork(opts.tenantId, opts.workItemId);
    if (!item) return null;
    if (item.decisionId) {
      this.pipeline.halt({
        tenantId: opts.tenantId, decisionId: item.decisionId, actorId: opts.actorId,
        reason: "OPERATOR_STOPPED_WORK_ITEM", requestId: opts.requestId, correlationId: opts.correlationId,
      });
    }
    this.updateItem(item, {
      status: "stopped", attentionRequired: false, nextAction: null,
      outcome: opts.reason ? `Stopped: ${opts.reason}` : "Stopped by you — nothing further will run.",
    }, ["OPERATOR_STOPPED"], opts.requestId, opts.correlationId);
    return item;
  }

  // ── activity feed (ledger-derived, sanitized) ─────────────────────────────
  activity(tenantId: string, limit = 50): ActivityEntry[] {
    const entries: ActivityEntry[] = [];
    for (const e of this.ledger.readAll(tenantId)) {
      const item = this.itemByDecision(tenantId, e.decisionId);
      const base = {
        at: e.timestamp,
        agent: item?.assignedAgent ?? null,
        workItemId: item?.workItemId ?? null,
        decisionId: e.decisionId,
      };
      if (e.eventType === "ACTION_SUCCEEDED" && e.integrationResult) {
        const prov = e.integrationResult.provider;
        entries.push({
          ...base,
          kind: prov.includes("sms") ? "message_sent" : prov.includes("gmail") ? "draft_created" : "work_completed",
          summary: e.integrationResult.sanitizedMessage,
          outcome: "succeeded",
        });
      } else if (e.eventType === "ACTION_FAILED" && e.integrationResult) {
        entries.push({ ...base, kind: "failed", summary: `Action failed (${e.integrationResult.errorCode ?? "error"})`, outcome: "failed" });
      } else if (e.eventType === "ACTION_BLOCKED") {
        entries.push({ ...base, kind: "blocked", summary: "Blocked by policy before anything was sent", outcome: "blocked" });
      } else if (e.eventType === "APPROVED") {
        entries.push({ ...base, kind: "approval_decision", summary: `Approved by ${e.actorId}`, outcome: "approved" });
      } else if (e.eventType === "APPROVAL_DECLINED") {
        entries.push({ ...base, kind: "approval_decision", summary: `Declined by ${e.actorId} — nothing was sent`, outcome: "declined" });
      } else if (e.eventType === "APPROVAL_EXPIRED") {
        entries.push({ ...base, kind: "approval_decision", summary: "Approval window expired — the item must be re-issued", outcome: "expired" });
      } else if (e.eventType === "HALTED") {
        entries.push({ ...base, kind: "blocked", summary: "Stopped by a person", outcome: "stopped" });
      }
    }
    entries.sort((a, b) => b.at.localeCompare(a.at));
    return entries.slice(0, limit);
  }

  activityForItem(tenantId: string, item: WorkItem, limit = 50): ActivityEntry[] {
    return this.activity(tenantId, 500).filter(a =>
      a.workItemId === item.workItemId || (item.decisionId != null && a.decisionId === item.decisionId),
    ).slice(0, limit);
  }

  // ── home summary ──────────────────────────────────────────────────────────
  summary(tenantId: string): ChiefSummary {
    const settings = this.settings.get(tenantId);
    const items = this.items(tenantId);
    const hour = this.clock().getHours();
    const greeting = `${hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening"} — ${settings.profile.businessName}`;
    const waiting = items.filter(i => i.status === "waiting_approval");

    const suggestions: ChiefSummary["suggestions"] = [];
    const est = this.demo.openEstimates(tenantId, settings.followUpDays);
    if (est.length) suggestions.push({ label: `${est.length} estimate${est.length === 1 ? "" : "s"} need${est.length === 1 ? "s" : ""} a nudge`, request: "Follow up with every estimate open three days" });
    const calls = this.demo.missedCalls(tenantId);
    if (calls.length) suggestions.push({ label: `${calls.length} missed call${calls.length === 1 ? "" : "s"} to handle`, request: "Handle the missed calls from this morning" });
    const appts = this.demo.unconfirmedAppointments(tenantId);
    if (appts.length) suggestions.push({ label: `${appts.length} appointment${appts.length === 1 ? "" : "s"} tomorrow unconfirmed`, request: "Find customers who haven't confirmed tomorrow's appointments" });
    const jobs = this.demo.jobsCompletedToday(tenantId);
    if (jobs.length) suggestions.push({ label: `${jobs.length} job${jobs.length === 1 ? "" : "s"} finished today — ask for reviews`, request: "Send review requests to customers whose jobs completed today" });
    const reviews = this.demo.negativeReviews(tenantId);
    if (reviews.length) suggestions.push({ label: `${reviews.length} negative review${reviews.length === 1 ? "" : "s"} need${reviews.length === 1 ? "s" : ""} a response`, request: "Respond to the negative review, but let me approve it first" });
    const leads = this.demo.newLeads(tenantId);
    if (leads.length) suggestions.push({ label: `${leads.length} new lead${leads.length === 1 ? "" : "s"} waiting`, request: "Tell me which new leads need attention" });

    const attention: ChiefSummary["attention"] = [];
    for (const i of items) {
      if (i.status === "waiting_approval") attention.push({ kind: "approval", summary: `${i.objective} — needs your approval`, workItemId: i.workItemId, decisionId: i.decisionId, actionId: null });
      else if (i.status === "stopped" && i.failureReason) attention.push({ kind: "stopped", summary: `${i.objective} — ${i.failureReason}`, workItemId: i.workItemId, decisionId: i.decisionId, actionId: null });
      else if (i.status === "failed") attention.push({ kind: "failed", summary: `${i.objective} — ${i.failureReason ?? "failed"}`, workItemId: i.workItemId, decisionId: i.decisionId, actionId: null });
      else if (i.status === "waiting_info") attention.push({ kind: "info_needed", summary: `${i.objective} — ${i.nextAction ?? "needs information"}`, workItemId: i.workItemId, decisionId: i.decisionId, actionId: null });
    }

    return {
      greeting,
      mode: CONFIG.mockMode ? "Demo mode — messages are simulated; nothing real is sent" : "Live mode",
      counts: {
        open: items.filter(i => ["ready", "working", "waiting_approval", "waiting_info"].includes(i.status)).length,
        waitingApproval: waiting.length,
        completedToday: items.filter(i => i.status === "completed" && this.sameDay(i.updatedAt)).length,
        failed: items.filter(i => i.status === "failed").length,
      },
      suggestions,
      attention: attention.slice(0, 10),
      recent: this.activity(tenantId, 8),
    };
  }
}
