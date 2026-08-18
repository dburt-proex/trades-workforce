/**
 * TenantSettings persistence — one `settings.{tenant}.json` per tenant under
 * the data dir. Reads are zod-parsed with schema defaults applied; writes are
 * atomic-ish (temp file + rename). Secrets NEVER live in settings — they stay
 * in environment configuration only.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BusinessProfile, TenantSettings } from "@tw/shared";
import { CONFIG } from "../config.js";

const safeTenant = (t: string) => t.replace(/[^a-zA-Z0-9_-]/g, "_");

/**
 * Default profile. The demo tenant (non-production only) reuses the fictional
 * Hartline demo business so orchestrated flows have real-looking evidence;
 * bookingAvailability is filled so appointment confirmations can pass the
 * evidence rules. Every other tenant starts with neutral placeholders that
 * onboarding replaces.
 */
function defaultProfile(tenantId: string): BusinessProfile {
  if (!CONFIG.isProduction && tenantId === CONFIG.defaultTenantId) {
    return BusinessProfile.parse({
      businessName: "Hartline Plumbing & Heating",
      services: "plumbing repair, water heaters, furnace & AC service, drain cleaning",
      serviceArea: "Rochester MN + 25 miles",
      pricingPolicies: "Service call $189 (waived if work proceeds). Water heater install from $1,850.",
      hours: "Mon–Sat 7am–6pm",
      emergencyLine: "507-555-0100",
      warrantyPolicy: "1 year parts and labor on all installs",
      refundPolicy: null,
      reviewUrl: "https://g.page/hartline/review",
      bookingAvailability: "Weekday arrival windows: 8–10am, 10–12, 1–3, 3–5",
      escalationContacts: "On-call lead: Tony 507-555-0199",
    });
  }
  return BusinessProfile.parse({
    businessName: "Your business",
    services: "your services",
    serviceArea: "your service area",
    pricingPolicies: "set during onboarding",
    hours: "set during onboarding",
    emergencyLine: null,
    warrantyPolicy: null,
    refundPolicy: null,
    reviewUrl: null,
    bookingAvailability: null,
    escalationContacts: null,
  });
}

export function defaultSettings(tenantId: string): TenantSettings {
  return TenantSettings.parse({ profile: defaultProfile(tenantId) });
}

export class SettingsStore {
  constructor(public readonly dir: string = CONFIG.dataDir) {
    mkdirSync(this.dir, { recursive: true });
  }

  private fileFor(tenantId: string): string {
    return join(this.dir, `settings.${safeTenant(tenantId)}.json`);
  }

  /** Read settings; missing file → defaults. Corrupt file/schema throws (readiness fails closed). */
  get(tenantId: string): TenantSettings {
    const f = this.fileFor(tenantId);
    if (!existsSync(f)) return defaultSettings(tenantId);
    const raw = JSON.parse(readFileSync(f, "utf8")) as Record<string, unknown>;
    // ensure a profile exists before parse (partial files heal to defaults)
    return TenantSettings.parse({ ...raw, profile: raw.profile ?? defaultProfile(tenantId) });
  }

  /** Merge a partial patch onto current settings, validate, persist atomically-ish. */
  save(tenantId: string, patch: Record<string, unknown>): TenantSettings {
    const cur = this.get(tenantId);
    const merged = {
      ...cur,
      ...patch,
      profile: { ...cur.profile, ...((patch.profile as Record<string, unknown>) ?? {}) },
      quietHours: { ...cur.quietHours, ...((patch.quietHours as Record<string, unknown>) ?? {}) },
      automation: { ...cur.automation, ...((patch.automation as Record<string, unknown>) ?? {}) },
    };
    const next = TenantSettings.parse(merged);
    const f = this.fileFor(tenantId);
    const tmp = `${f}.tmp`;
    writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
    renameSync(tmp, f);
    return next;
  }
}

export function getBusinessProfile(tenantId: string, store: SettingsStore = new SettingsStore()): BusinessProfile {
  return store.get(tenantId).profile;
}
