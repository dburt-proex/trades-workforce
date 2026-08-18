/**
 * Product router — the Chief of Operations surface the owner-facing client
 * uses. Frozen contract: docs/IMPLEMENTATION_PLAN.md (API table). Governance
 * is enforced by Pipeline + CASA; this layer only authenticates, validates,
 * translates, and never bypasses the gate.
 */
import { Router, json } from "express";
import { z } from "zod";
import { ChiefMessageRequest, ApprovalDecisionRequest } from "@tw/shared";
import { Pipeline, PipelineError } from "../pipeline.js";
import { ChiefOrchestrator } from "../orchestrator/chief.js";
import { SettingsStore } from "../store/settings.js";
import { AuthedRequest, requireRole, rateLimit, idempotency, fail } from "../middleware/core.js";

export function buildProductRouter(deps: {
  pipeline: Pipeline; chief: ChiefOrchestrator; settings: SettingsStore;
}): Router {
  const { pipeline, chief, settings } = deps;
  const r = Router();
  r.use(json({ limit: "64kb" }));

  const handle = (fn: (req: AuthedRequest) => Promise<{ status?: number; body: unknown }> | { status?: number; body: unknown }) =>
    async (req: unknown, res: any) => {
      const areq = req as AuthedRequest;
      try {
        const out = await fn(areq);
        res.status(out.status ?? 200).json(out.body);
      } catch (e) {
        if (e instanceof z.ZodError) return fail(res, areq, 400, "VALIDATION_FAILED", e.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; "));
        if (e instanceof PipelineError) {
          const status =
            e.code === "DECISION_NOT_FOUND" || e.code === "ACTION_NOT_FOUND" || e.code === "WORK_NOT_FOUND" ? 404
            : e.code === "APPROVAL_REQUIRED" || e.code === "APPROVER_INSUFFICIENT" || e.code === "SELF_APPROVAL_FORBIDDEN" ? 403
            : e.code.startsWith("APPROVAL") || e.code === "HASH_MISMATCH" || e.code === "ACTION_DECLINED" || e.code === "ACTION_ALREADY_EXECUTED" ? 409
            : 422;
          return fail(res, areq, status, e.code, e.message);
        }
        return fail(res, areq, 502, "UPSTREAM_ERROR", (e as Error).message.slice(0, 160));
      }
    };

  // ── the single plain-language entry point ─────────────────────────────────
  r.post("/chief/message", requireRole("operator"), rateLimit("model"), handle(async (req) => {
    const { text } = ChiefMessageRequest.parse(req.body);
    const body = await chief.handleMessage({
      tenantId: req.auth!.tenantId, userId: req.auth!.userId,
      requestId: req.requestId, correlationId: req.correlationId, text,
    });
    return { body };
  }));

  r.get("/chief/summary", requireRole("operator"), handle((req) => ({ body: chief.summary(req.auth!.tenantId) })));

  // ── work queue ────────────────────────────────────────────────────────────
  r.get("/work", requireRole("operator"), handle((req) => ({ body: { items: chief.workItems(req.auth!.tenantId) } })));

  r.get("/work/:workItemId", requireRole("operator"), handle((req) => {
    const id = z.string().min(1).parse((req as unknown as { params: { workItemId: string } }).params.workItemId);
    const item = chief.getWork(req.auth!.tenantId, id);
    if (!item) throw new PipelineError("WORK_NOT_FOUND", "Unknown work item for this tenant");
    return {
      body: {
        item,
        approvals: chief.cardsForItem(req.auth!.tenantId, item),
        activity: chief.activityForItem(req.auth!.tenantId, item),
      },
    };
  }));

  r.post("/work/:workItemId/stop", requireRole("operator"), rateLimit("write"), handle((req) => {
    const id = z.string().min(1).parse((req as unknown as { params: { workItemId: string } }).params.workItemId);
    const { reason } = z.object({ reason: z.string().max(300).optional() }).parse(req.body ?? {});
    const item = chief.stopWork({
      tenantId: req.auth!.tenantId, workItemId: id, actorId: req.auth!.userId,
      reason: reason ?? null, requestId: req.requestId, correlationId: req.correlationId,
    });
    if (!item) throw new PipelineError("WORK_NOT_FOUND", "Unknown work item for this tenant");
    return { body: { stopped: true, item } };
  }));

  // ── approvals inbox ───────────────────────────────────────────────────────
  r.get("/approvals", requireRole("operator"), handle((req) => ({ body: { items: chief.approvalCards(req.auth!.tenantId) } })));

  r.post("/approvals/decide", requireRole("approver"), rateLimit("write"), idempotency, handle(async (req) => {
    const body = ApprovalDecisionRequest.parse(req.body);
    const approverRole = req.auth!.role === "admin" ? ("admin" as const) : ("approver" as const);
    const common = {
      tenantId: req.auth!.tenantId, decisionId: body.decisionId, actionId: body.actionId,
      requestId: req.requestId, correlationId: req.correlationId,
    };

    if (body.decision === "decline") {
      pipeline.decline({
        ...common, payloadHash: body.payloadHash,
        approverUserId: req.auth!.userId, approverRole, rationale: body.rationale,
      });
      const item = chief.syncAfterDecision({ ...common, kind: "declined", result: null });
      return { body: { item, result: null, casa: null, declined: true } };
    }

    // approve / edit — approval binds to the exact hash the reviewer saw; an
    // edit re-hashes + re-evaluates inside pipeline.approve (context retained).
    const approved = pipeline.approve({
      ...common, payloadHash: body.payloadHash,
      approverUserId: req.auth!.userId, approverRole, rationale: body.rationale,
      editedPayload: body.decision === "edit" ? body.editedPayload : null,
    });
    const result = await pipeline.execute({
      ...common, payloadHash: approved.action.payloadHash, actorId: req.auth!.userId,
    });
    const item = chief.syncAfterDecision({ ...common, kind: "approved", result });
    return { body: { item, result, casa: approved.casa } };
  }));

  // ── outcomes + settings ───────────────────────────────────────────────────
  r.get("/activity", requireRole("operator"), handle((req) => ({ body: { items: chief.activity(req.auth!.tenantId) } })));

  r.get("/settings", requireRole("operator"), handle((req) => ({ body: settings.get(req.auth!.tenantId) })));

  r.put("/settings", requireRole("admin"), rateLimit("write"), handle((req) => {
    const patch = z.record(z.string(), z.unknown()).parse(req.body ?? {});
    return { body: settings.save(req.auth!.tenantId, patch) };
  }));

  return r;
}
