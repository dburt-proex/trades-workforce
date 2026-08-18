/**
 * External lead intake (POST /api/intake/lead) — ChiefOrchestrator.handleExternalLead().
 * Verifies the webhook path runs through the SAME route -> draft -> CASA ->
 * execute-if-ALLOW pipeline as every other trigger, with no separate
 * validation verdict and no self-approval shortcut for the machine caller.
 */
import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.TW_ENV = "development";
process.env.TW_MOCK_MODE = "true";

import { DecisionLedger } from "../src/ledger/ledger.js";
import { Pipeline } from "../src/pipeline.js";
import { SettingsStore } from "../src/store/settings.js";
import { DemoStore } from "../src/store/demo.js";
import { ChiefOrchestrator } from "../src/orchestrator/chief.js";
import { ExternalLeadRequest, CHIEF_AGENT_ID } from "@tw/shared";

const FIXED = new Date("2026-07-15T14:00:00");
const clock = () => new Date(FIXED);

function harness(tenantId = "demo") {
  const dir = mkdtempSync(join(tmpdir(), "tw-intake-"));
  const ledger = new DecisionLedger(dir);
  const pipeline = new Pipeline(ledger, clock);
  const settings = new SettingsStore(dir);
  const demo = new DemoStore(clock);
  const chief = new ChiefOrchestrator({ pipeline, ledger, settings, demo, dataDir: dir, clock, retryBackoffMs: 0 });
  const ctx = { tenantId, requestId: "r1", correlationId: "c1" };
  return { dir, ledger, pipeline, settings, demo, chief, ctx };
}

describe("ExternalLeadRequest schema", () => {
  it("rejects empty raw_text and defaults source", () => {
    expect(() => ExternalLeadRequest.parse({ raw_text: "" })).toThrow();
    const parsed = ExternalLeadRequest.parse({ raw_text: "Looking for a quote." });
    expect(parsed.source).toBe("external_webhook");
  });

  it("carries no validation_status or estimate field — none exist on the schema", () => {
    const parsed = ExternalLeadRequest.parse({ raw_text: "hello", source: "zapier" });
    expect(Object.keys(parsed).sort()).toEqual(["raw_text", "source"]);
  });
});

describe("handleExternalLead — clean lead auto-completes (ALLOW)", () => {
  it("routes through inside_sales, logs to the CRM action, and never asks the caller to self-approve", async () => {
    const h = harness();
    const { item, casa } = await h.chief.handleExternalLead({
      ...h.ctx, source: "web_form",
      rawText: "Hi, I'm interested in a quote for a new water heater install. My email is jordan@example-customer.test.",
    });

    expect(casa?.gate).toBe("ALLOW");
    expect(item.status).toBe("completed");
    expect(item.assignedAgent).toBe("inside_sales");
    expect(item.coordinatingAgent).toBe(CHIEF_AGENT_ID);

    // the CRM-log action executed with a verified (mock) provider result
    const succeeded = h.ledger.readAll("demo").filter(e => e.eventType === "ACTION_SUCCEEDED");
    expect(succeeded.some(e => e.integrationResult?.provider === "mock_airtable")).toBe(true);

    // no approval was needed or recorded for an external caller
    expect(h.ledger.readAll("demo").some(e => e.eventType === "APPROVED")).toBe(false);
    expect(h.chief.approvalCards("demo")).toHaveLength(0);
  });
});

describe("handleExternalLead — legal-threat lead requires human approval (REVIEW)", () => {
  it("stops short of auto-send and surfaces a full approval card", async () => {
    const h = harness();
    const { item, casa } = await h.chief.handleExternalLead({
      ...h.ctx, source: "email_parser",
      rawText: "If this isn't handled I'm calling my attorney and reporting you to the BBB.",
    });

    expect(casa?.gate).toBe("REVIEW");
    expect(item.status).toBe("waiting_approval");
    expect(item.attentionRequired).toBe(true);

    const cards = h.chief.approvalCards("demo");
    expect(cards.length).toBeGreaterThanOrEqual(1);
    expect(cards[0].technical.gate).toBe("REVIEW");
  });
});

describe("handleExternalLead — safety signal halts external automation", () => {
  it("stops the item and requires admin-level approver role", async () => {
    const h = harness();
    const { item, casa } = await h.chief.handleExternalLead({
      ...h.ctx, source: "call_transcript",
      rawText: "I smell gas near the water heater, please send someone now.",
    });

    expect(casa?.gate).toBe("HALT");
    expect(item.status).toBe("stopped");
    expect(casa?.requiredApproverRole).toBe("admin");
  });
});

describe("handleExternalLead — tenant isolation", () => {
  it("a lead posted for one tenant never appears in another tenant's work queue", async () => {
    const h = harness();
    await h.chief.handleExternalLead({
      tenantId: "demo", requestId: "r1", correlationId: "c1",
      source: "web_form", rawText: "Quote request for a furnace tune-up.",
    });
    expect(h.chief.workItems("demo").length).toBe(1);
    expect(h.chief.workItems("other-tenant").length).toBe(0);
  });
});
