import type { Request, Response, NextFunction } from "express";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { loadAuthTokens, CONFIG } from "../config.js";
import type { Role } from "@tw/shared";

// ── request identity ─────────────────────────────────────────────────────────
export interface AuthedRequest extends Request {
  requestId: string;
  correlationId: string;
  auth?: { userId: string; role: Role; tenantId: string };
}

export function requestId(req: Request, _res: Response, next: NextFunction) {
  const r = req as AuthedRequest;
  r.requestId = randomUUID();
  r.correlationId = (req.headers["x-correlation-id"] as string) || r.requestId;
  next();
}

// ── auth: constant-time bearer compare ───────────────────────────────────────
function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) {
    // compare against self to keep timing flat, then fail
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

export function authenticate(req: Request, res: Response, next: NextFunction) {
  const r = req as AuthedRequest;
  if (req.path === "/health" || req.path === "/api/health") return next();
  const header = req.headers.authorization || "";
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : (req.headers["x-tw-token"] as string) || "";
  if (!supplied) return fail(res, r, 401, "AUTH_MISSING", "Missing API token");
  const match = loadAuthTokens().find(t => safeEq(t.token, supplied));
  if (!match) return fail(res, r, 401, "AUTH_INVALID", "Invalid API token");
  r.auth = { userId: match.userId, role: match.role, tenantId: match.tenantId };
  next();
}

const ROLE_RANK: Record<Role, number> = { viewer: 0, operator: 1, approver: 2, admin: 3, auditor: 0 };

export function requireRole(min: Role) {
  return (req: Request, res: Response, next: NextFunction) => {
    const r = req as AuthedRequest;
    if (!r.auth) return fail(res, r, 401, "AUTH_MISSING", "Missing auth context");
    if (min === "auditor") {
      if (r.auth.role === "auditor" || r.auth.role === "admin") return next();
      return fail(res, r, 403, "ROLE_FORBIDDEN", "Auditor role required");
    }
    if (r.auth.role === "auditor") return fail(res, r, 403, "ROLE_FORBIDDEN", "Auditor is read-only for ledger routes");
    if (ROLE_RANK[r.auth.role] < ROLE_RANK[min]) {
      return fail(res, r, 403, "ROLE_FORBIDDEN", `Requires ${min} role`);
    }
    next();
  };
}

// ── rate limiting: token bucket per tenant per class ─────────────────────────
const buckets = new Map<string, { count: number; windowStart: number }>();
export function rateLimit(kind: "model" | "write") {
  const limit = kind === "model" ? CONFIG.rateLimit.modelPerMin : CONFIG.rateLimit.writePerMin;
  return (req: Request, res: Response, next: NextFunction) => {
    const r = req as AuthedRequest;
    const key = `${kind}:${r.auth?.tenantId ?? "anon"}`;
    const now = Date.now();
    const b = buckets.get(key) ?? { count: 0, windowStart: now };
    if (now - b.windowStart > 60_000) { b.count = 0; b.windowStart = now; }
    b.count += 1;
    buckets.set(key, b);
    if (b.count > limit) return fail(res, r, 429, "RATE_LIMITED", "Rate limit exceeded");
    next();
  };
}

// ── idempotency: header-keyed replay of write results ────────────────────────
const idemStore = new Map<string, { status: number; body: unknown }>();
export function idempotency(req: Request, res: Response, next: NextFunction) {
  const r = req as AuthedRequest;
  const key = req.headers["idempotency-key"] as string | undefined;
  if (!key) return next();
  const scoped = `${r.auth?.tenantId}:${req.path}:${key}`;
  const prior = idemStore.get(scoped);
  if (prior) {
    res.setHeader("x-idempotent-replay", "true");
    return res.status(prior.status).json(prior.body);
  }
  const original = res.json.bind(res);
  (res as Response).json = ((body: unknown) => {
    // cache ONLY successful outcomes; error responses (401/403/409/422/5xx)
    // must not poison the key — a later retry after approval must re-execute.
    if (res.statusCode < 400) idemStore.set(scoped, { status: res.statusCode, body });
    return original(body);
  }) as Response["json"];
  next();
}

// ── redaction + errors ────────────────────────────────────────────────────────
const SECRET_PATTERNS = [/sk-[a-zA-Z0-9-_]{10,}/g, /Bearer\s+[A-Za-z0-9._-]+/g, /pat[A-Za-z0-9.]{10,}/g];
export function redact(s: string): string {
  let out = s;
  for (const p of SECRET_PATTERNS) out = out.replace(p, "[REDACTED]");
  return out;
}

export function log(level: "info" | "warn" | "error", msg: string, meta: Record<string, unknown> = {}) {
  const clean = Object.fromEntries(Object.entries(meta).map(([k, v]) => [k, typeof v === "string" ? redact(v) : v]));
  console[level](JSON.stringify({ level, msg: redact(msg), ...clean, ts: new Date().toISOString() }));
}

export function fail(res: Response, req: AuthedRequest, status: number, code: string, message: string) {
  log("warn", `request_failed ${code}`, { requestId: req.requestId, path: req.path, status });
  return res.status(status).json({ error: message, code, requestId: req.requestId });
}

export function errorBoundary(err: Error, req: Request, res: Response, _next: NextFunction) {
  const r = req as AuthedRequest;
  log("error", "unhandled_error", { requestId: r.requestId, err: redact(err.message) });
  res.status(500).json({ error: "Internal error", code: "INTERNAL", requestId: r.requestId ?? "unknown" });
}
