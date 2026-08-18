import { CONFIG, assertStartupSafe } from "./config.js";
import { log } from "./middleware/core.js";
import { DecisionLedger } from "./ledger/ledger.js";
import { Pipeline } from "./pipeline.js";
import { SettingsStore } from "./store/settings.js";
import { DemoStore } from "./store/demo.js";
import { ChiefOrchestrator } from "./orchestrator/chief.js";
import { createApp } from "./app.js";

assertStartupSafe(); // fail-closed: production refuses to start unauthenticated or mocked

const ledger = new DecisionLedger(CONFIG.dataDir);
const pipeline = new Pipeline(ledger);
const settings = new SettingsStore(CONFIG.dataDir);
const demo = new DemoStore(); // [DEMO] seeded only outside production
const chief = new ChiefOrchestrator({ pipeline, ledger, settings, demo });

createApp({ ledger, pipeline, settings, demo, chief }).listen(CONFIG.port, () =>
  log("info", "trades-workforce up", { port: CONFIG.port, mode: CONFIG.mockMode ? "mock" : "live" }),
);
