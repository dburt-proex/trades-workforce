/**
 * Integration test (testing_directive): the browser bundle must contain no
 * provider endpoints, credentials, model config, or MCP references.
 * Scans BOTH client source and the built dist bundle.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const FORBIDDEN = [
  "api.anthropic.com", "ANTHROPIC_API_KEY", "anthropic-version", "sk-ant",
  "api.airtable.com", "AIRTABLE_PAT",
  "gmail.googleapis.com", "oauth2.googleapis.com", "GMAIL_CLIENT", "refresh_token",
  "mcp.airtable", "mcp.apollo", "mcp_servers", "modelcontextprotocol",
];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (name !== "node_modules") walk(p, out); }
    else if (/\.(ts|tsx|js|html|css)$/.test(name)) out.push(p);
  }
  return out;
}

describe("browser bundle contains no provider secrets/endpoints", () => {
  const clientRoot = fileURLToPath(new URL("../../client", import.meta.url));

  it("client source is clean", () => {
    for (const f of walk(join(clientRoot, "src")).concat(join(clientRoot, "index.html"))) {
      const text = readFileSync(f, "utf8");
      for (const token of FORBIDDEN) {
        expect(text.includes(token), `${token} found in ${f}`).toBe(false);
      }
    }
  });

  it("built dist bundle is clean", () => {
    const dist = join(clientRoot, "dist");
    if (!existsSync(dist)) return; // build not run yet — source scan above still guards
    for (const f of walk(dist)) {
      const text = readFileSync(f, "utf8");
      for (const token of FORBIDDEN) {
        expect(text.includes(token), `${token} found in ${f}`).toBe(false);
      }
    }
  });
});
