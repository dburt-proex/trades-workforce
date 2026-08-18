#!/usr/bin/env tsx
/** stdio bootstrap for MCP clients (Claude Desktop, Claude Code). */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildMcpServer } from "./server.js";
import { MCP_CONFIG, approvalEnabled } from "./config.js";

const server = buildMcpServer();
await server.connect(new StdioServerTransport());
// stderr only — stdout is the MCP protocol channel
console.error(
  `[trades-workforce-mcp] connected · api=${MCP_CONFIG.apiBase} · approvalTools=${approvalEnabled() ? "ON" : "OFF (set TW_MCP_APPROVER_TOKEN to enable)"}`,
);
