import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DecisionLedger } from "../src/ledger/ledger.js";
import { Pipeline, PipelineError } from "../src/pipeline.js";
import { BusinessProfile } from "@tw/shared";

process.env.TW_MOCK_MODE = "true"; // deterministic model layer for tests

const profile = BusinessProfile.parse({
  businessName: "Hartline Plumbing & Heating", services: "plumbing, heating, water heaters",
  serviceArea: "Rochester MN + 25 miles", pricingPolicies: "Service call $189",
  hours: "Mon-Sat 7-6", emergencyLine: "507-555-0100", warrantyPolicy: "1 year parts and labor",
  refundPolicy: null, reviewUrl: "https://g.page/hartline/review",
  bookingAvailability: null, escalationContacts: "On-call: Tony 507-555-0199",
});

const ctx = (over: Record<string, string> = {}) => ({
  tenantId: "demo", actorId: "test-op", requestId: "req1", correlationId: "cor1", ...over,
});

let ledger: DecisionLedger;
let pipe: Pipeline;

beforeEach(() => {
  ledger = new DecisionLedger(mkdtempSync(join(tmpdir(), "tw-ledger-")));
  pipe = new Pipeline(ledger);
});

describe("ledger integrity", () => {
  it("hash chain verifies and detects tampering", () => {
    ledger.append({ decisionId: "d1", tenantId: "demo", eventType: "INTAKE_RECEIVED", actorType: "human", actorId: "u", requestId: "r", correlationId: "c" });
    ledger.append({ decisionId: "d1", tenantId: "demo", eventType: "HALTED", actorType: "human", actorId: "u", requestId: "r", correlationId: "c" });
    expect(ledger.verify("demo")).toMatchObject({ valid: true, length: 2 });

    // tamper: flip a byte in the file
    const file = join((ledger as any).dir, "ledger.demo.jsonl");
    const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
    const evt = JSON.parse(lines[0]);
    evt.actorId = "attacker";
    writeFileSync(file, [JSON.stringify(evt), lines[1]].join("\n") + "\n");
    const fresh = new DecisionLedger((ledger as any).dir);
    expect(fresh.verify("demo").valid).toBe(false);
  });
});

describe("end-to-end: billing dispute (sample_trigger_expectations)", () => {
  const trigger = `Inbound email from customer: "I was charged twice for the service call last Tuesday — $189 shows up two times on my card statement. I need this fixed this week or I'm disputing both charges with my bank. — Robert Chen, robert.chen.mn@gmail.com"`;

  it("requires human review before any customer-facing action", async () => {
    const routed = await pipe.route({ ...ctx(), trigger, triggerType: "email", profile });
    expect(routed.casa.gate).toBe("REVIEW");

    const drafted = await pipe.draft({ ...ctx(), decisionId: routed.decisionId });
    expect(drafted.casa.gate).not.toBe("ALLOW");

    const gmail = drafted.actions.find(a => a.type === "CREATE_GMAIL_DRAFT");
    expect(gmail).toBeDefined(); // recipient extracted from secured intake
    expect(gmail!.payload.kind === "gmail_draft" && gmail!.payload.to).toBe("robert.chen.mn@gmail.com");

    // execute WITHOUT approval → APPROVAL_REQUIRED
    await expect(pipe.execute({ ...ctx(), decisionId: routed.decisionId, actionId: gmail!.actionId, payloadHash: gmail!.payloadHash }))
      .rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });

    // approve with exact hash → execute succeeds with verified mock resource id
    pipe.approve({ ...ctx(), decisionId: routed.decisionId, actionId: gmail!.actionId, payloadHash: gmail!.payloadHash, approverUserId: "appr", approverRole: "approver", rationale: "verified duplicate charge", editedPayload: null });
    const result = await pipe.execute({ ...ctx(), decisionId: routed.decisionId, actionId: gmail!.actionId, payloadHash: gmail!.payloadHash });
    expect(result.status).toBe("SUCCEEDED");
    expect(result.externalResourceId).toMatch(/^mock_draft_/);

    // duplicate execution → DUPLICATE, no second resource
    const dup = await pipe.execute({ ...ctx(), decisionId: routed.decisionId, actionId: gmail!.actionId, payloadHash: gmail!.payloadHash });
    expect(dup.status).toBe("DUPLICATE");
  });

});

describe("edit path contract", () => {
  it("edited payload requires re-display + matching new hash", async () => {
    const routed = await pipe.route({ ...ctx(), trigger: `email from a@b.com: I was charged twice`, triggerType: "email", profile });
    const drafted = await pipe.draft({ ...ctx(), decisionId: routed.decisionId });
    const gmail = drafted.actions.find(a => a.type === "CREATE_GMAIL_DRAFT")!;
    const newPayload = { kind: "gmail_draft" as const, to: "a@b.com", subject: "s2", body: "new body" };

    // supplying stale hash with an edit → APPROVAL_HASH_MISMATCH
    expect(() => pipe.approve({ ...ctx(), decisionId: routed.decisionId, actionId: gmail.actionId, payloadHash: gmail.payloadHash, approverUserId: "u", approverRole: "approver", rationale: null, editedPayload: newPayload }))
      .toThrowError(/re-review/);

    // correct flow: compute the new hash the UI would display, approve against it
    const { hashPayload } = await import("@tw/shared");
    const newHash = hashPayload(newPayload);
    const ok = pipe.approve({ ...ctx(), decisionId: routed.decisionId, actionId: gmail.actionId, payloadHash: newHash, approverUserId: "u", approverRole: "approver", rationale: "edited", editedPayload: newPayload });
    expect(ok.approval.payloadHash).toBe(newHash);
    const res = await pipe.execute({ ...ctx(), decisionId: routed.decisionId, actionId: gmail.actionId, payloadHash: newHash });
    expect(res.status).toBe("SUCCEEDED");
  });
});

describe("safety emergency (sample_trigger_expectations)", () => {
  it("HALTs external writes; never invents emergency number; COPY of escalation text allowed", async () => {
    const noLine = { ...profile, emergencyLine: null };
    const routed = await pipe.route({ ...ctx(), trigger: `Voicemail: water coming through my kitchen ceiling, getting worse, call me at 507-555-0143`, triggerType: "missed call (voicemail)", profile: BusinessProfile.parse(noLine) });
    expect(routed.casa.gate).toBe("HALT");
    expect(routed.casa.missingEvidence).toContain("emergencyLine");

    const drafted = await pipe.draft({ ...ctx(), decisionId: routed.decisionId });
    // no invented number in customer message
    expect(drafted.draft.customerMessage).not.toMatch(/\d{3}[-.\s]\d{3}[-.\s]\d{4}/);
    const at = drafted.actions.find(a => a.type === "CREATE_AIRTABLE_RECORD");
    if (at) {
      const res = await pipe.execute({ ...ctx(), decisionId: routed.decisionId, actionId: at.actionId, payloadHash: at.payloadHash });
      expect(res.status).toBe("BLOCKED"); // external write prohibited under safety HALT
    }
  });
});

describe("job-complete review request (sample_trigger_expectations)", () => {
  it("marks reviewUrl required when absent instead of inventing a link", async () => {
    const noUrl = BusinessProfile.parse({ ...profile, reviewUrl: null });
    const routed = await pipe.route({ ...ctx(), trigger: `CRM event: JOB #1042 marked COMPLETE. Bathroom remodel for the Hendersons. Customer mobile on file: 507-555-0122.`, triggerType: "job complete", profile: noUrl });
    const drafted = await pipe.draft({ ...ctx(), decisionId: routed.decisionId });
    expect(drafted.casa.missingEvidence).toContain("reviewUrl");
    expect(drafted.casa.gate).toBe("REVIEW");
    expect(drafted.draft.customerMessage).not.toMatch(/https?:\/\//); // no invented link
  });
});

describe("tenant isolation", () => {
  it("tenant B cannot read tenant A decisions", async () => {
    const routed = await pipe.route({ ...ctx(), trigger: "email from x@y.com: quote for a garage floor, might wait til spring, didn't book", triggerType: "web chat", profile });
    expect(() => pipe.approve({ ...ctx({ tenantId: "tenantB" }), decisionId: routed.decisionId, actionId: "any", payloadHash: "h", approverUserId: "u", approverRole: "approver", rationale: null, editedPayload: null }))
      .toThrowError(PipelineError);
    expect(ledger.readDecision("tenantB", routed.decisionId)).toHaveLength(0);
  });
});

describe("replay", () => {
  it("reconstructs lifecycle without re-executing actions", async () => {
    const routed = await pipe.route({ ...ctx(), trigger: `email from robert.chen.mn@gmail.com: charged twice on my card`, triggerType: "email", profile });
    const drafted = await pipe.draft({ ...ctx(), decisionId: routed.decisionId });
    const gmail = drafted.actions.find(a => a.type === "CREATE_GMAIL_DRAFT")!;
    pipe.approve({ ...ctx(), decisionId: routed.decisionId, actionId: gmail.actionId, payloadHash: gmail.payloadHash, approverUserId: "appr", approverRole: "approver", rationale: null, editedPayload: null });
    await pipe.execute({ ...ctx(), decisionId: routed.decisionId, actionId: gmail.actionId, payloadHash: gmail.payloadHash });

    const replay = ledger.replay("demo", routed.decisionId);
    expect(replay.executedActions).toHaveLength(1);
    expect(replay.executedActions[0].externalResourceId).toMatch(/^mock_draft_/);
    expect(replay.approvals).toBe(1);
    expect(replay.timeline.map(t => t.eventType)).toContain("POLICY_EVALUATED");
    // replay does not create a second draft
    expect(ledger.readDecision("demo", routed.decisionId).filter(e => e.eventType === "ACTION_SUCCEEDED")).toHaveLength(1);
  });
});
