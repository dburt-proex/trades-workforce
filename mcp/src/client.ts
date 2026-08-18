/** Thin authenticated HTTP client for the workforce API. All governance stays server-side. */
import { MCP_CONFIG } from "./config.js";

export class WorkforceApiError extends Error {
  constructor(public code: string, message: string, public status: number) { super(message); }
}

export async function apiCall<T>(opts: {
  path: string; method?: "GET" | "POST"; token: string; body?: unknown; idem?: string;
}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${MCP_CONFIG.apiBase}/api${opts.path}`, {
      method: opts.method ?? "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${opts.token}`,
        ...(opts.idem ? { "idempotency-key": opts.idem } : {}),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  } catch (e) {
    throw new WorkforceApiError("BACKEND_UNREACHABLE",
      `Cannot reach workforce API at ${MCP_CONFIG.apiBase} — is the server running? (${(e as Error).message})`, 0);
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new WorkforceApiError(
      String(data.code ?? `HTTP_${res.status}`),
      String(data.error ?? `Request failed with ${res.status}`),
      res.status,
    );
  }
  return data as T;
}
