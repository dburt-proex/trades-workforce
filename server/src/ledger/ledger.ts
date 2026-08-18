/**
 * DecisionLedger — append-only, tamper-evident.
 * Storage: one JSONL file per tenant; every event carries
 * eventHash = sha256(previousEventHash + canonical(event-without-hash)).
 * The application layer exposes append/read/verify/replay only — no update,
 * no delete. Production note (documented limitation): single-instance write
 * serialization; multi-instance deployments should move this interface onto
 * Postgres with an immutability trigger (pattern already used in Guardian's
 * migrations/001_guardian_ledger.sql).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { LedgerEvent, LedgerEventType, sha256, canonicalize } from "@tw/shared";

const GENESIS = "0".repeat(64);

export interface AppendInput {
  decisionId: string;
  tenantId: string;
  eventType: LedgerEventType;
  actorType: "system" | "model" | "human" | "integration";
  actorId: string;
  requestId: string;
  correlationId: string;
  modelId?: string | null;
  promptVersion?: string | null;
  policyVersion?: string | null;
  inputHash?: string | null;
  payloadHash?: string | null;
  gate?: LedgerEvent["gate"];
  matchedRules?: string[] | null;
  reasonCodes?: string[] | null;
  approvalRecord?: LedgerEvent["approvalRecord"];
  integrationResult?: LedgerEvent["integrationResult"];
}

export class DecisionLedger {
  private dir: string;
  private lastHash = new Map<string, string>(); // tenantId -> tip hash

  constructor(dataDir: string) {
    this.dir = dataDir;
    mkdirSync(this.dir, { recursive: true });
  }

  private fileFor(tenantId: string): string {
    // tenant IDs are validated upstream; sanitize defensively anyway
    const safe = tenantId.replace(/[^a-zA-Z0-9_-]/g, "_");
    return join(this.dir, `ledger.${safe}.jsonl`);
  }

  private tip(tenantId: string): string {
    const cached = this.lastHash.get(tenantId);
    if (cached) return cached;
    const events = this.readAll(tenantId);
    const t = events.length ? events[events.length - 1].eventHash : GENESIS;
    this.lastHash.set(tenantId, t);
    return t;
  }

  append(input: AppendInput): LedgerEvent {
    const previousEventHash = this.tip(input.tenantId);
    const body = {
      eventId: randomUUID(),
      decisionId: input.decisionId,
      tenantId: input.tenantId,
      eventType: input.eventType,
      timestamp: new Date().toISOString(),
      actorType: input.actorType,
      actorId: input.actorId,
      requestId: input.requestId,
      correlationId: input.correlationId,
      modelId: input.modelId ?? null,
      promptVersion: input.promptVersion ?? null,
      policyVersion: input.policyVersion ?? null,
      inputHash: input.inputHash ?? null,
      payloadHash: input.payloadHash ?? null,
      gate: input.gate ?? null,
      matchedRules: input.matchedRules ?? null,
      reasonCodes: input.reasonCodes ?? null,
      approvalRecord: input.approvalRecord ?? null,
      integrationResult: input.integrationResult ?? null,
      previousEventHash,
    };
    const eventHash = sha256(previousEventHash + canonicalize(body));
    const event: LedgerEvent = { ...body, eventHash };
    LedgerEvent.parse(event); // schema-validate before persistence
    appendFileSync(this.fileFor(input.tenantId), JSON.stringify(event) + "\n", "utf8");
    this.lastHash.set(input.tenantId, eventHash);
    return event;
  }

  readAll(tenantId: string): LedgerEvent[] {
    const f = this.fileFor(tenantId);
    if (!existsSync(f)) return [];
    return readFileSync(f, "utf8")
      .split("\n")
      .filter(Boolean)
      .map(line => LedgerEvent.parse(JSON.parse(line)));
  }

  readDecision(tenantId: string, decisionId: string): LedgerEvent[] {
    return this.readAll(tenantId).filter(e => e.decisionId === decisionId);
  }

  /** Walk the chain; any mutation breaks a hash link. */
  verify(tenantId: string): { valid: boolean; length: number; brokenAt: string | null } {
    const events = this.readAll(tenantId);
    let prev = GENESIS;
    for (const e of events) {
      if (e.previousEventHash !== prev) return { valid: false, length: events.length, brokenAt: e.eventId };
      const { eventHash, ...body } = e;
      const expected = sha256(prev + canonicalize(body));
      if (expected !== eventHash) return { valid: false, length: events.length, brokenAt: e.eventId };
      prev = eventHash;
    }
    return { valid: true, length: events.length, brokenAt: null };
  }

  /**
   * Decision replay: reconstruct lifecycle state from events alone —
   * no external actions re-execute. Also used as the boot-time state loader.
   */
  replay(tenantId: string, decisionId: string): {
    decisionId: string;
    timeline: Array<{ eventType: string; timestamp: string; gate: string | null; reasonCodes: string[] | null }>;
    finalState: string;
    executedActions: Array<{ actionId: string; externalResourceId: string | null; provider: string }>;
    approvals: number;
    halted: boolean;
  } {
    const events = this.readDecision(tenantId, decisionId);
    const executed = events
      .filter(e => e.eventType === "ACTION_SUCCEEDED" && e.integrationResult)
      .map(e => ({
        actionId: e.integrationResult!.actionId,
        externalResourceId: e.integrationResult!.externalResourceId,
        provider: e.integrationResult!.provider,
      }));
    const halted = events.some(e => e.eventType === "HALTED");
    const last = events[events.length - 1];
    return {
      decisionId,
      timeline: events.map(e => ({ eventType: e.eventType, timestamp: e.timestamp, gate: e.gate, reasonCodes: e.reasonCodes })),
      finalState: halted ? "HALTED" : last ? last.eventType : "UNKNOWN",
      executedActions: executed,
      approvals: events.filter(e => e.eventType === "APPROVED").length,
      halted,
    };
  }
}
