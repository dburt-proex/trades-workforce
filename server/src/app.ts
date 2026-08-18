/** Express app factory — transport-agnostic so tests can boot ephemeral instances. */
import express, { Express } from "express";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CONFIG } from "./config.js";
import { requestId, authenticate, errorBoundary } from "./middleware/core.js";
import { DecisionLedger } from "./ledger/ledger.js";
import { Pipeline } from "./pipeline.js";
import { buildRouter } from "./routes/api.js";
import { buildProductRouter } from "./routes/product.js";
import { buildIntakeRouter } from "./routes/intake.js";
import { SettingsStore } from "./store/settings.js";
import { DemoStore } from "./store/demo.js";
import { ChiefOrchestrator } from "./orchestrator/chief.js";

export interface AppDeps {
  ledger: DecisionLedger;
  pipeline: Pipeline;
  /** Optional — constructed with safe defaults when omitted (tests, mcp). */
  settings?: SettingsStore;
  demo?: DemoStore;
  chief?: ChiefOrchestrator;
}

export function createApp(deps: AppDeps): Express {
  const settings = deps.settings ?? new SettingsStore(CONFIG.dataDir);
  const demo = deps.demo ?? new DemoStore();
  const chief = deps.chief ?? new ChiefOrchestrator({
    pipeline: deps.pipeline, ledger: deps.ledger, settings, demo,
  });

  const app = express();
  app.disable("x-powered-by");
  app.use(requestId);
  app.get("/api/health", (_req, res) => res.json({ ok: true, mode: CONFIG.mockMode ? "mock" : "live", env: CONFIG.environment }));
  // readiness — fail-closed: data dir writable AND settings loadable
  app.get("/api/ready", (_req, res) => {
    try {
      mkdirSync(CONFIG.dataDir, { recursive: true });
      const probe = join(CONFIG.dataDir, ".ready-probe");
      writeFileSync(probe, "ok", "utf8");
      rmSync(probe, { force: true });
      settings.get(CONFIG.defaultTenantId);
      res.json({ ready: true });
    } catch {
      res.status(503).json({ ready: false });
    }
  });
  app.use("/api", authenticate); // auth scoped to API only; static client is public UI shell
  app.use("/api", buildRouter(deps.pipeline, deps.ledger));
  app.use("/api", buildProductRouter({ pipeline: deps.pipeline, chief, settings }));
  app.use("/api", buildIntakeRouter({ chief }));

  const clientDist = fileURLToPath(new URL("../../client/dist", import.meta.url));
  if (existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get("*", (_req, res) => res.sendFile(join(clientDist, "index.html")));
  }
  app.use(errorBoundary);
  return app;
}
