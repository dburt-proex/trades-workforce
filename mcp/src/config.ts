/**
 * MCP server configuration. Capability = which tokens you hand it:
 * - operator token  → route / draft / halt tools
 * - auditor token   → ledger tools
 * - approver token  → approve/execute tools (OPT-IN; unset = not registered)
 * Handing Claude an approver token delegates the approval click to the MCP
 * client's human-confirmation layer — the payload hash is visible in the tool
 * call the human confirms, so hash-bound approval semantics are preserved.
 */
const env = (k: string, fallback = "") => (process.env[k] ?? fallback).trim();

export const MCP_CONFIG = {
  apiBase: env("TW_API_BASE", "http://localhost:8080"),
  operatorToken: env("TW_MCP_OPERATOR_TOKEN", "dev-operator"),
  auditorToken: env("TW_MCP_AUDITOR_TOKEN", "dev-auditor"),
  approverToken: env("TW_MCP_APPROVER_TOKEN", ""), // empty = approval tools OFF
};
export const approvalEnabled = () => MCP_CONFIG.approverToken.length > 0;
