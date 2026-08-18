/**
 * Chief of Operations — orchestration, the casa-trades-1.1.0 rule pack, approval
 * lifecycle, and tenant isolation. Deterministic mock model layer; every test
 * pins an injectable clock so demo date-math and quiet-hours are stable.
 *
 * These assertions verify the invariants, never weaken them: no self-approval,
 * no approval survives a payload change or expiry, opt-out HALTs, and the demo
 * store never seeds in production.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.TW_ENV = "development";
process.env.TW_MOCK_MODE = "true"; // deterministic classifier/drafter + mock adapters

import { DecisionLedger } from "../src/ledger/ledger.js";
import { Pipeline, PipelineError } from "../src/pipeline.js";
import { SettingsStore } from "../src/store/settings.js";
import { DemoStore } from "../src/store/demo.js";
import { ChiefOrchestrator, parseIntent, withinQuietHours, maskPhone, maskEmail } from "../src/orchestrator/chief.js";
import { evaluateExecution, POLICY_VERSION, OrchestrationContext } from "../src/casa/engine.js";
import {
  RoutingClassification, ActionProposal, BusinessProfile, ActionPayload, hashPayload,
} from "@tw/shared";

// fixed wall clock: a weekday at 2:00pm so "completed today" / "tomorrow" math
// is stable and we are OUTSIDE the default 21:00–08:00 quiet window.
const FIXED = new Date("2026-07-15T14:00:00");
const clock = () => new Date(FIXED);

function harness(tenantId = "demo") {
  const dir = mkdtempSync(join(tmpdir(), "tw-chief-"));
  const ledger = new DecisionLedger(dir);
  const pipeline = new Pipeline(ledger, clock);
  const settings = new SettingsStore(dir);
  const demo = new DemoStore(clock);
  const chief = new ChiefOrchestrator({ pipeline, ledger, settings, demo, dataDir: dir, clock, retryBackoffMs: 0 });
  const ctx = { tenantId, userId: "dev-op", requestId: "r1", correlationId: "c1" };
  return { dir, ledger, pipeline, settings, demo, chief, ctx };
}

// ── intent parsing (the authoritative deterministic path) ────────────────────
describe("Chief intent parser", () => {
  const cases: Array<[string, string]> = [
    ["Follow up with every estimate that has been open for three days", "estimate_followup"],
    ["Handle the missed calls from this morning", "missed_calls"],
    ["Find the customers who have not confirmed tomorrow's appointments", "confirm_appointments"],
    ["Respond to the negative review, but let me approve it first", "negative_review"],
    ["Send review requests to customers whose jobs were completed today", "review_requests"],
    ["Tell me which new leads need attention", "new_leads"],
    ["A new website form lead just came in", "web_lead_intake"],
    ["Customer wants to reschedule their appointment", "reschedule"],
    ["I was charged twice for the service call", "billing_dispute"],
    ["The water heater you installed is broken and not working", "support_request"],
    ["This customer asked us not to text them anymore", "opt_out"],
    ["Water is pouring through my kitchen ceiling right now", "emergency_passthrough"],
    ["What's left in the queue?", "status_query"],
    ["Order more branded coffee mugs for the office", "unknown"],
  ];
  it.each(cases)("routes %s", (text, expected) => {
    expect(parseIntent(text)).toBe(expected);
  });
});

describe("pure helpers", () => {
  it("quiet hours span midnight (21:00–08:00)", () => {
    const q = { start: "21:00", end: "08:00" };
    expect(withinQuietHours(new Date("2026-07-15T22:30:00"), q)).toBe(true);
    expect(withinQuietHours(new Date("2026-07-15T06:00:00"), q)).toBe(true);
    expect(withinQuietHours(new Date("2026-07-15T14:00:00"), q)).toBe(false);
  });
  it("masks phone and email for display", () => {
    expect(maskPhone("507-555-0132")).toMatch(/^507•+32$/);
    expect(maskEmail("grace.park@demo-customer.test")).toBe("gr…@demo-customer.test");
  });
});

// ── delegation + auto-execute (ALLOW) ────────────────────────────────────────
describe("review-request flow auto-executes when automation is on", () => {
  it("sends approved review templates and completes without human approval", async () => {
    const h = harness();
    const res = await h.chief.handleMessage({ ...h.ctx, text: "Send review requests to customers whose jobs were completed today" });
    expect(res.workItems.length).toBe(2); // two jobs completed today
    expect(res.workItems.every(w => w.status === "completed")).toBe(true);
    expect(res.reply.needsApproval).toHaveLength(0);
    // verified provider result reached the ledger as a real success (mock_sms id)
    const sent = h.ledger.readAll("demo").filter(e => e.eventType === "ACTION_SUCCEEDED");
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(sent.some(e => e.integrationResult?.provider === "mock_sms")).toBe(true);
    // specialist that owns the work is the reputation agent, coordinated by the Chief
    expect(res.workItems[0].coordinatingAgent).toBe("chief_of_operations");
  });

  it("does not auto-send when the owner disabled review automation (R-AUTO-001 → REVIEW)", async () => {
    const h = harness();
    h.settings.save("demo", { automation: { reviewRequests: false } });
    const res = await h.chief.handleMessage({ ...h.ctx, text: "Send review requests to customers whose jobs were completed today" });
    expect(res.workItems.every(w => w.status === "waiting_approval")).toBe(true);
    expect(res.pendingApprovals).toBeGreaterThanOrEqual(2);
  });
});

// ── REVIEW: negative review produces an approval card answering the 9 questions
describe("negative-review response requires approval", () => {
  it("creates a waiting_approval item and a fully populated approval card", async () => {
    const h = harness();
    const res = await h.chief.handleMessage({ ...h.ctx, text: "Respond to the negative review, but let me approve it first" });
    expect(res.workItems[0].status).toBe("waiting_approval");
    const cards = h.chief.approvalCards("demo");
    expect(cards.length).toBeGreaterThanOrEqual(1);
    const c = cards[0];
    for (const field of ["title", "whatWillHappen", "why", "exactContent", "ifDeclined", "urgency"] as const) {
      expect(c[field], field).toBeTruthy();
    }
    expect(c.informationUsed.length).toBeGreaterThan(0);
    expect(typeof c.editable).toBe("boolean");
    expect(c.payloadHash).toHaveLength(64);
    expect(c.technical.policyVersion).toBe(POLICY_VERSION);
  });
});

// ── HALT: opt-out and emergency ──────────────────────────────────────────────
describe("hard stops surface in plain language", () => {
  it("opt-out estimate is stopped with a consent explanation (R-CONSENT-001)", async () => {
    const h = harness();
    h.settings.save("demo", { automation: { followUps: true } }); // even with automation on
    const res = await h.chief.handleMessage({ ...h.ctx, text: "Follow up with every estimate that has been open for three days" });
    const dana = res.workItems.find(w => (w.customerName ?? "").includes("Dana"));
    expect(dana?.status).toBe("stopped");
    expect(dana?.failureReason).toMatch(/asked not to receive texts/i);
  });

  it("emergency is stopped and escalated, never automated", async () => {
    const h = harness();
    const res = await h.chief.handleMessage({ ...h.ctx, text: "Voicemail: water is pouring through my kitchen ceiling right now" });
    expect(res.workItems.every(w => w.status === "stopped")).toBe(true);
    expect(res.reply.nextStep).toMatch(/emergency line|911|on-call/i);
    // no external send happened
    expect(h.ledger.readAll("demo").some(e => e.eventType === "ACTION_SUCCEEDED")).toBe(false);
  });
});

// ── approve / decline / expire lifecycle via the pipeline the API drives ──────
describe("approval binding lifecycle", () => {
  async function reviewCard() {
    const h = harness();
    h.settings.save("demo", { automation: { reviewRequests: false } });
    await h.chief.handleMessage({ ...h.ctx, text: "Send review requests to customers whose jobs were completed today" });
    const card = h.chief.approvalCards("demo")[0];
    return { h, card };
  }

  it("a human approver can approve the exact hash and it executes", async () => {
    const { h, card } = await reviewCard();
    const approved = h.pipeline.approve({
      tenantId: "demo", decisionId: card.decisionId, actionId: card.actionId,
      payloadHash: card.payloadHash, approverUserId: "dev-appr", approverRole: "approver",
      rationale: null, editedPayload: null, requestId: "r", correlationId: "c",
    });
    const result = await h.pipeline.execute({
      tenantId: "demo", decisionId: card.decisionId, actionId: card.actionId,
      payloadHash: approved.action.payloadHash, actorId: "dev-appr", requestId: "r", correlationId: "c",
    });
    expect(result.status).toBe("SUCCEEDED");
  });

  it("the Chief (system actor) can never approve its own action", async () => {
    const { h, card } = await reviewCard();
    expect(() => h.pipeline.approve({
      tenantId: "demo", decisionId: card.decisionId, actionId: card.actionId,
      payloadHash: card.payloadHash, approverUserId: "chief_of_operations", approverRole: "approver",
      rationale: null, editedPayload: null, requestId: "r", correlationId: "c",
    })).toThrow(/SELF_APPROVAL_FORBIDDEN|human approver/i);
  });

  it("a declined action is refused for execution and never retried", async () => {
    const { h, card } = await reviewCard();
    h.pipeline.decline({
      tenantId: "demo", decisionId: card.decisionId, actionId: card.actionId,
      payloadHash: card.payloadHash, approverUserId: "dev-appr", approverRole: "approver",
      rationale: "not now", requestId: "r", correlationId: "c",
    });
    expect(h.ledger.readAll("demo").some(e => e.eventType === "APPROVAL_DECLINED")).toBe(true);
    await expect(h.pipeline.execute({
      tenantId: "demo", decisionId: card.decisionId, actionId: card.actionId,
      payloadHash: card.payloadHash, actorId: "dev-appr", requestId: "r", correlationId: "c",
    })).rejects.toThrow(/DECLINED/i);
  });

  it("an expired proposal cannot be approved and logs APPROVAL_EXPIRED", async () => {
    // clock that advances past the TTL between draft and approval
    let t = new Date("2026-07-15T14:00:00").getTime();
    const movingClock = () => new Date(t);
    const dir = mkdtempSync(join(tmpdir(), "tw-exp-"));
    const ledger = new DecisionLedger(dir);
    const pipeline = new Pipeline(ledger, movingClock);
    const settings = new SettingsStore(dir);
    const demo = new DemoStore(movingClock);
    const chief = new ChiefOrchestrator({ pipeline, ledger, settings, demo, dataDir: dir, clock: movingClock, retryBackoffMs: 0 });
    settings.save("demo", { automation: { reviewRequests: false } });
    await chief.handleMessage({ tenantId: "demo", userId: "op", requestId: "r", correlationId: "c", text: "Send review requests to customers whose jobs were completed today" });
    const card = chief.approvalCards("demo")[0];
    t += 25 * 3_600_000; // advance 25h > 24h TTL
    expect(() => pipeline.approve({
      tenantId: "demo", decisionId: card.decisionId, actionId: card.actionId,
      payloadHash: card.payloadHash, approverUserId: "dev-appr", approverRole: "approver",
      rationale: null, editedPayload: null, requestId: "r", correlationId: "c",
    })).toThrow(/APPROVAL_INVALID|expired/i);
    expect(ledger.readAll("demo").some(e => e.eventType === "APPROVAL_EXPIRED")).toBe(true);
  });
});

// ── the casa-trades-1.1.0 context-gated rule pack (direct, deterministic) ─────
describe("casa-trades-1.1.0 rule pack", () => {
  const classification = RoutingClassification.parse({
    agent: "sms_followup", urgency: "low", customerName: "Test", serviceType: null,
    sentiment: "neutral", channel: "sms", riskSignals: [], rationale: "test", suggestedHandoff: null, confidence: 0.9,
  });
  const profile = BusinessProfile.parse({
    businessName: "T", services: "s", serviceArea: "a", pricingPolicies: "p", hours: "h",
    emergencyLine: null, warrantyPolicy: null, refundPolicy: null, reviewUrl: null,
    bookingAvailability: null, escalationContacts: null,
  });
  const smsAction = (templateId: string | null = "review_request"): ActionProposal => ActionProposal.parse({
    actionId: "act_1", type: "SEND_SMS", destination: "sms:secured",
    payload: { kind: "sms", to: "5075550100", body: "Hi, thanks!" },
    payloadHash: hashPayload({ kind: "sms", to: "5075550100", body: "Hi, thanks!" }),
    reversible: false, requiresApproval: false, templateId,
  });
  const base = {
    decisionId: "d", detected: [], classification, profile,
    customerMessage: "Hi, thanks!", internalNote: null, trendSignal: null, missingEvidence: [],
  };
  const ctx = (over: Partial<OrchestrationContext>): OrchestrationContext => ({
    optedOut: false, withinQuietHours: false, recentContactCount: 0, frequencyLimit: 3,
    automationEnabledForTemplate: true, plannedOutboundCount: 1, ...over,
  });

  it("clean, consented, in-window, approved template → ALLOW", () => {
    const d = evaluateExecution({ ...base, actions: [smsAction()], context: ctx({}) });
    expect(d.gate).toBe("ALLOW");
  });
  it("R-CONSENT-001: opted-out → HALT + prohibited", () => {
    const a = smsAction();
    const d = evaluateExecution({ ...base, actions: [a], context: ctx({ optedOut: true }) });
    expect(d.gate).toBe("HALT");
    expect(d.matchedRules).toContain("R-CONSENT-001");
    expect(d.prohibitedActions).toContain(a.actionId);
  });
  it("R-QUIET-001: SMS during quiet hours → REVIEW", () => {
    const d = evaluateExecution({ ...base, actions: [smsAction()], context: ctx({ withinQuietHours: true }) });
    expect(d.gate).toBe("REVIEW");
    expect(d.matchedRules).toContain("R-QUIET-001");
  });
  it("R-FREQ-001: at/over frequency limit → REVIEW", () => {
    const d = evaluateExecution({ ...base, actions: [smsAction()], context: ctx({ recentContactCount: 3, frequencyLimit: 3 }) });
    expect(d.matchedRules).toContain("R-FREQ-001");
  });
  it("R-TMPL-001: outbound without an approved template → REVIEW", () => {
    const d = evaluateExecution({ ...base, actions: [smsAction(null)], context: ctx({}) });
    expect(d.matchedRules).toContain("R-TMPL-001");
    expect(d.gate).toBe("REVIEW");
  });
  it("R-AUTO-001: template send with owner automation off → REVIEW", () => {
    const d = evaluateExecution({ ...base, actions: [smsAction()], context: ctx({ automationEnabledForTemplate: false }) });
    expect(d.matchedRules).toContain("R-AUTO-001");
  });
  it("R-VOL-001: high-volume campaign → REVIEW", () => {
    const d = evaluateExecution({ ...base, actions: [smsAction()], context: ctx({ plannedOutboundCount: 25 }) });
    expect(d.matchedRules).toContain("R-VOL-001");
  });
  it("legacy path (no context) does not fire the 1.1.0 pack", () => {
    const d = evaluateExecution({ ...base, actions: [smsAction()] }); // no context
    for (const r of ["R-CONSENT-001", "R-QUIET-001", "R-FREQ-001", "R-TMPL-001", "R-AUTO-001", "R-VOL-001"]) {
      expect(d.matchedRules).not.toContain(r);
    }
  });
});

// ── tenant isolation + production safety ─────────────────────────────────────
describe("tenant isolation", () => {
  it("a non-demo tenant sees an empty world and none of demo's work", async () => {
    const h = harness();
    await h.chief.handleMessage({ ...h.ctx, text: "Send review requests to customers whose jobs were completed today" });
    // same stores, different tenant → no seed, no work, no approvals
    expect(h.demo.jobsCompletedToday("other-co")).toHaveLength(0);
    expect(h.chief.workItems("other-co")).toHaveLength(0);
    expect(h.chief.approvalCards("other-co")).toHaveLength(0);
    expect(h.chief.workItems("demo").length).toBeGreaterThan(0);
  });

  it("cross-tenant approval is impossible — the other tenant cannot see the decision", async () => {
    const h = harness();
    h.settings.save("demo", { automation: { reviewRequests: false } });
    await h.chief.handleMessage({ ...h.ctx, text: "Send review requests to customers whose jobs were completed today" });
    const card = h.chief.approvalCards("demo")[0];
    expect(() => h.pipeline.approve({
      tenantId: "other-co", decisionId: card.decisionId, actionId: card.actionId,
      payloadHash: card.payloadHash, approverUserId: "attacker", approverRole: "approver",
      rationale: null, editedPayload: null, requestId: "r", correlationId: "c",
    })).toThrow(/DECISION_NOT_FOUND|Unknown decision/i);
  });
});

describe("production configuration safety", () => {
  beforeEach(() => vi.resetModules());

  it("demo store seeds NOTHING in production", async () => {
    vi.stubEnv("TW_ENV", "production");
    const { DemoStore: ProdDemo } = await import("../src/store/demo.js");
    const prod = new ProdDemo(clock);
    expect(prod.jobsCompletedToday("demo")).toHaveLength(0);
    expect(prod.openEstimates("demo", 3)).toHaveLength(0);
    expect(prod.negativeReviews("demo")).toHaveLength(0);
    vi.unstubAllEnvs();
  });

  it("production refuses to start unauthenticated or in mock mode", async () => {
    vi.stubEnv("TW_ENV", "production");
    vi.stubEnv("TW_AUTH_TOKENS", "");
    const { assertStartupSafe } = await import("../src/config.js");
    expect(() => assertStartupSafe()).toThrow(/TW_AUTH_TOKENS/i);
    vi.unstubAllEnvs();
  });
});
