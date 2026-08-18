/**
 * External lead intake — the webhook front door for the "web_lead_intake"
 * Chief flow. A machine caller (web form service, email-parsing service,
 * Zapier/Make, call-transcription pipeline) posts raw unstructured lead
 * text here in place of an owner typing it into the Chief thread.
 *
 * This router does authentication, validation, and translation only — same
 * rule as routes/product.ts. It computes no gate, no validation verdict, and
 * no estimate; ChiefOrchestrator.handleExternalLead() runs the identical
 * route -> draft -> CASA -> execute-if-ALLOW pipeline every other trigger
 * uses. A caller cannot get an action auto-sent that a REVIEW-gated human
 * request wouldn't also get auto-sent.
 */
import { Router, json } from "express";
import { ExternalLeadRequest } from "@tw/shared";
import { PipelineError } from "../pipeline.js";
import { ChiefOrchestrator } from "../orchestrator/chief.js";
import { AuthedRequest, requireRole, rateLimit, idempotency, fail } from "../middleware/core.js";
import { z } from "zod";

export function buildIntakeRouter(deps: { chief: ChiefOrchestrator }): Router {
  const { chief } = deps;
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
        if (e instanceof PipelineError) return fail(res, areq, 422, e.code, e.message);
        return fail(res, areq, 502, "UPSTREAM_ERROR", (e as Error).message.slice(0, 160));
      }
    };

  // POST /api/intake/lead — operator-level token (issue a dedicated one per
  // external system in TW_AUTH_TOKENS; it can create work and drafts but,
  // like any operator token, cannot approve or execute a REVIEW-gated item).
  r.post("/intake/lead", requireRole("operator"), rateLimit("model"), idempotency, handle(async (req) => {
    const body = ExternalLeadRequest.parse(req.body);
    const { item, casa } = await chief.handleExternalLead({
      tenantId: req.auth!.tenantId, requestId: req.requestId, correlationId: req.correlationId,
      source: body.source, rawText: body.raw_text,
    });
    return {
      body: {
        workItemId: item.workItemId,
        status: item.status,
        gate: casa?.gate ?? null,
        attentionRequired: item.attentionRequired,
        nextAction: item.nextAction,
        outcome: item.outcome,
      },
    };
  }));

  return r;
}
