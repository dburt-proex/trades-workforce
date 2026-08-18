import { Router, json } from "express";
import {
  RouteRequest, ApproveRequest, ExecuteRequest, ActionPayload,
} from "@tw/shared";
import { Pipeline, PipelineError } from "../pipeline.js";
import { DecisionLedger } from "../ledger/ledger.js";
import { AuthedRequest, requireRole, rateLimit, idempotency, fail } from "../middleware/core.js";
import { z } from "zod";

export function buildRouter(pipeline: Pipeline, ledger: DecisionLedger): Router {
  const r = Router();
  r.use(json({ limit: "64kb" }));

  const handle = (fn: (req: AuthedRequest) => Promise<{ status?: number; body: unknown }>) =>
    async (req: unknown, res: any) => {
      const areq = req as AuthedRequest;
      try {
        const out = await fn(areq);
        res.status(out.status ?? 200).json(out.body);
      } catch (e) {
        if (e instanceof z.ZodError) return fail(res, areq, 400, "VALIDATION_FAILED", e.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; "));
        if (e instanceof PipelineError) {
          const status = e.code === "DECISION_NOT_FOUND" ? 404
            : e.code === "APPROVAL_REQUIRED" || e.code === "APPROVER_INSUFFICIENT" ? 403
            : e.code.startsWith("APPROVAL") || e.code === "HASH_MISMATCH" ? 409 : 422;
          return fail(res, areq, status, e.code, e.message);
        }
        return fail(res, areq, 502, "UPSTREAM_ERROR", (e as Error).message.slice(0, 160));
      }
    };

  // POST /api/workforce/route — operator+
  r.post("/workforce/route", requireRole("operator"), rateLimit("model"), handle(async (req) => {
    const body = RouteRequest.parse(req.body);
    const out = await pipeline.route({
      tenantId: req.auth!.tenantId, actorId: req.auth!.userId,
      requestId: req.requestId, correlationId: req.correlationId,
      trigger: body.trigger, triggerType: body.triggerType, profile: body.profile,
    });
    return { body: out };
  }));

  // POST /api/workforce/draft — operator+
  r.post("/workforce/draft", requireRole("operator"), rateLimit("model"), handle(async (req) => {
    const { decisionId } = z.object({ decisionId: z.string().min(1) }).parse(req.body);
    const out = await pipeline.draft({
      tenantId: req.auth!.tenantId, decisionId,
      actorId: req.auth!.userId, requestId: req.requestId, correlationId: req.correlationId,
    });
    return { body: { decisionId, ...out } };
  }));

  // POST /api/workforce/approve — approver+ (approver identity from auth, never client-supplied)
  r.post("/workforce/approve", requireRole("approver"), rateLimit("write"), idempotency, handle(async (req) => {
    const body = ApproveRequest.parse(req.body);
    const out = pipeline.approve({
      tenantId: req.auth!.tenantId, decisionId: body.decisionId, actionId: body.actionId,
      payloadHash: body.payloadHash, approverUserId: req.auth!.userId,
      approverRole: req.auth!.role === "admin" ? "admin" : "approver",
      rationale: body.rationale, editedPayload: body.editedPayload ? ActionPayload.parse(body.editedPayload) : null,
      requestId: req.requestId, correlationId: req.correlationId,
    });
    return { body: out };
  }));

  // POST /api/workforce/halt — operator+
  r.post("/workforce/halt", requireRole("operator"), rateLimit("write"), handle(async (req) => {
    const { decisionId, reason } = z.object({ decisionId: z.string(), reason: z.string().max(300).default("HUMAN_HALT") }).parse(req.body);
    pipeline.halt({
      tenantId: req.auth!.tenantId, decisionId, actorId: req.auth!.userId,
      reason, requestId: req.requestId, correlationId: req.correlationId,
    });
    return { body: { decisionId, halted: true } };
  }));

  // POST /api/integrations/airtable/log — approver+ (external write)
  r.post("/integrations/airtable/log", requireRole("approver"), rateLimit("write"), idempotency, handle(async (req) => {
    const body = ExecuteRequest.parse(req.body);
    const result = await pipeline.execute({
      tenantId: req.auth!.tenantId, ...body, actorId: req.auth!.userId,
      requestId: req.requestId, correlationId: req.correlationId,
    });
    return { status: result.status === "SUCCEEDED" || result.status === "DUPLICATE" ? 200 : 409, body: result };
  }));

  // POST /api/integrations/gmail/draft — approver+ (external write)
  r.post("/integrations/gmail/draft", requireRole("approver"), rateLimit("write"), idempotency, handle(async (req) => {
    const body = ExecuteRequest.parse(req.body);
    const result = await pipeline.execute({
      tenantId: req.auth!.tenantId, ...body, actorId: req.auth!.userId,
      requestId: req.requestId, correlationId: req.correlationId,
    });
    return { status: result.status === "SUCCEEDED" || result.status === "DUPLICATE" ? 200 : 409, body: result };
  }));

  // GET /api/ledger/verify — auditor
  r.get("/ledger/verify", requireRole("auditor"), handle(async (req) => {
    return { body: ledger.verify(req.auth!.tenantId) };
  }));

  // GET /api/ledger/:decisionId — auditor (sanitized: events already exclude raw content)
  r.get("/ledger/:decisionId", requireRole("auditor"), handle(async (req) => {
    const decisionId = z.string().min(1).parse((req as unknown as { params: { decisionId: string } }).params.decisionId);
    const events = ledger.readDecision(req.auth!.tenantId, decisionId);
    const replay = ledger.replay(req.auth!.tenantId, decisionId);
    ledger.append({
      decisionId, tenantId: req.auth!.tenantId, eventType: "INTEGRITY_VERIFIED",
      actorType: "human", actorId: req.auth!.userId,
      requestId: req.requestId, correlationId: req.correlationId,
      reasonCodes: [ledger.verify(req.auth!.tenantId).valid ? "CHAIN_VALID" : "CHAIN_BROKEN"],
    });
    return { body: { events, replay, integrity: ledger.verify(req.auth!.tenantId) } };
  }));

  return r;
}
