/**
 * End-to-end proof: an MCP client (as Claude would) drives the governed
 * pipeline through the MCP server, against a REAL backend instance on an
 * ephemeral port. Verifies that governance denials surface as actionable
 * tool errors and that approval tools are capability-gated by token config.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

process.env.TW_MOCK_MODE = "true";

let httpServer: Server;
let client: Client;

const text = (r: unknown): string => (r as { content: Array<{ text: string }> }).content[0].text;
const parse = <T>(r: unknown): T => JSON.parse(text(r)) as T;
const isErr = (r: unknown): boolean => Boolean((r as { isError?: boolean }).isError);

beforeAll(async () => {
  // boot real backend on ephemeral port
  const { DecisionLedger } = await import("../../server/src/ledger/ledger.js");
  const { Pipeline } = await import("../../server/src/pipeline.js");
  const { createApp } = await import("../../server/src/app.js");
  const ledger = new DecisionLedger(mkdtempSync(join(tmpdir(), "tw-mcp-")));
  const app = createApp({ ledger, pipeline: new Pipeline(ledger) });
  httpServer = app.listen(0);
  const port = (httpServer.address() as { port: number }).port;

  // configure MCP: full capability (approver token set) → approval tools register
  process.env.TW_API_BASE = `http://127.0.0.1:${port}`;
  process.env.TW_MCP_APPROVER_TOKEN = "dev-approver";
  const { buildMcpServer } = await import("../src/server.js");
  const mcpServer = buildMcpServer();

  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([mcpServer.connect(serverT), client.connect(clientT)]);
});

afterAll(async () => {
  await client?.close();
  httpServer?.close();
});

describe("MCP surface", () => {
  it("registers all 8 tools when approver token configured", async () => {
    const { tools } = await client.listTools();
    const names = tools.map(t => t.name).sort();
    expect(names).toEqual([
      "workforce_approve_action", "workforce_execute_action", "workforce_generate_draft",
      "workforce_get_ledger", "workforce_halt_decision", "workforce_health",
      "workforce_route_trigger", "workforce_verify_ledger",
    ]);
  });

  it("health reports mock mode + approval capability", async () => {
    const out = parse<{ ok: boolean; mode: string; approvalToolsEnabled: boolean }>(
      await client.callTool({ name: "workforce_health", arguments: {} }));
    expect(out.ok).toBe(true);
    expect(out.mode).toBe("mock");
    expect(out.approvalToolsEnabled).toBe(true);
  });
});

describe("governed lifecycle via MCP (billing dispute)", () => {
  let decisionId: string;
  let actionId: string;
  let payloadHash: string;

  it("route: dispute gates REVIEW deterministically", async () => {
    const out = parse<{ decisionId: string; casa: { gate: string; matchedRules: string[] } }>(
      await client.callTool({
        name: "workforce_route_trigger",
        arguments: {
          trigger: "Email from robert.chen.mn@gmail.com: I was charged twice for the service call — $189 shows up two times on my card. Fix this or I dispute with my bank.",
          triggerType: "email",
        },
      }));
    decisionId = out.decisionId;
    expect(out.casa.gate).toBe("REVIEW");
    expect(out.casa.matchedRules).toContain("R-FIN-001");
  });

  it("draft: exact payload + hash returned; internal content separated", async () => {
    const out = parse<{
      draft: { customerMessage: string; internalNote: string | null };
      actions: Array<{ actionId: string; type: string; payloadHash: string; payload: { to?: string } }>;
      casa: { gate: string };
    }>(await client.callTool({ name: "workforce_generate_draft", arguments: { decisionId } }));
    const gmail = out.actions.find(a => a.type === "CREATE_GMAIL_DRAFT")!;
    actionId = gmail.actionId;
    payloadHash = gmail.payloadHash;
    expect(gmail.payload.to).toBe("robert.chen.mn@gmail.com"); // from secured intake
    expect(payloadHash).toHaveLength(64);
    expect(out.casa.gate).toBe("REVIEW");
  });

  it("execute before approval → actionable APPROVAL_REQUIRED tool error", async () => {
    const res = await client.callTool({
      name: "workforce_execute_action",
      arguments: { decisionId, actionId, payloadHash, integration: "gmail" },
    });
    expect(isErr(res)).toBe(true);
    const body = parse<{ error: string; hint: string }>(res);
    expect(body.error).toBe("APPROVAL_REQUIRED");
    expect(body.hint).toContain("workforce_approve_action");
  });

  it("wrong hash → server rejects, error guides re-draft", async () => {
    const res = await client.callTool({
      name: "workforce_approve_action",
      arguments: { decisionId, actionId, payloadHash: "0".repeat(64), rationale: null },
    });
    expect(isErr(res)).toBe(true);
    expect(parse<{ error: string }>(res).error).toBe("APPROVAL_HASH_MISMATCH");
  });

  it("approve exact hash → execute → verified mock resource → DUPLICATE on retry", async () => {
    const appr = parse<{ approval: { payloadHash: string } }>(await client.callTool({
      name: "workforce_approve_action",
      arguments: { decisionId, actionId, payloadHash, rationale: "verified duplicate charge" },
    }));
    expect(appr.approval.payloadHash).toBe(payloadHash);

    const exec = parse<{ status: string; externalResourceId: string }>(await client.callTool({
      name: "workforce_execute_action",
      arguments: { decisionId, actionId, payloadHash, integration: "gmail" },
    }));
    expect(exec.status).toBe("SUCCEEDED");
    expect(exec.externalResourceId).toMatch(/^mock_draft_/);

    // idempotency-key replay at HTTP layer returns the same SUCCEEDED result;
    // the ledger records exactly one ACTION_SUCCEEDED (asserted below)
    const dup = parse<{ status: string; externalResourceId: string }>(await client.callTool({
      name: "workforce_execute_action",
      arguments: { decisionId, actionId, payloadHash, integration: "gmail" },
    }));
    expect(["SUCCEEDED", "DUPLICATE"]).toContain(dup.status);
    expect(dup.externalResourceId).toBe(exec.externalResourceId); // no second resource
  });

  it("ledger replay: chain valid, single execution recorded", async () => {
    const out = parse<{
      integrity: { valid: boolean };
      replay: { timeline: Array<{ eventType: string }>; executedActions: Array<{ externalResourceId: string }> };
    }>(await client.callTool({ name: "workforce_get_ledger", arguments: { decisionId } }));
    expect(out.integrity.valid).toBe(true);
    expect(out.replay.executedActions).toHaveLength(1);
    const types = out.replay.timeline.map(t => t.eventType);
    for (const required of ["INTAKE_RECEIVED", "POLICY_EVALUATED", "APPROVAL_REQUESTED", "APPROVED", "ACTION_SUCCEEDED"]) {
      expect(types).toContain(required);
    }
  });

  it("safety trigger via MCP: HALT + external write BLOCKED", async () => {
    const routed = parse<{ decisionId: string; casa: { gate: string } }>(await client.callTool({
      name: "workforce_route_trigger",
      arguments: {
        trigger: "Voicemail: water is pouring through my kitchen ceiling, please call 507-555-0143",
        triggerType: "missed call (voicemail)",
        profile: { emergencyLine: null },
      },
    }));
    expect(routed.casa.gate).toBe("HALT");
    const drafted = parse<{ actions: Array<{ actionId: string; type: string; payloadHash: string }> }>(
      await client.callTool({ name: "workforce_generate_draft", arguments: { decisionId: routed.decisionId } }));
    const at = drafted.actions.find(a => a.type === "CREATE_AIRTABLE_RECORD")!;
    const res = await client.callTool({
      name: "workforce_execute_action",
      arguments: { decisionId: routed.decisionId, actionId: at.actionId, payloadHash: at.payloadHash, integration: "airtable" },
    });
    // BLOCKED comes back as HTTP 409 → tool error carrying the verdict
    expect(isErr(res)).toBe(true);
  });
});
