/**
 * [DEMO] seed store — fictional customers/jobs/estimates/appointments/
 * missed-calls/leads/reviews the Chief of Operations can act on in mock/dev.
 *
 * PRODUCTION SAFETY: when CONFIG.isProduction is true this store seeds NOTHING
 * for any tenant — production tenants start empty and fill only through real
 * intake. Seeds exist only for the default demo tenant outside production and
 * are plainly labeled [DEMO]. All relative dates derive from the injectable
 * clock so "tomorrow"/"today"/"N days ago" hold under test-injected time.
 */
import { randomUUID } from "node:crypto";
import { CONFIG } from "../config.js";

export interface DemoCustomer {
  customerId: string;
  name: string;
  phone: string | null;
  email: string | null;
  optedOut: boolean;
  /** ISO timestamps of outbound contacts (frequency governance input). */
  contactLog: string[];
  demo: boolean;
}
export interface DemoEstimate {
  estimateId: string; customerId: string; service: string; amount: number;
  sentAt: string; status: "open" | "accepted" | "declined"; demo: boolean;
}
export interface DemoAppointment {
  appointmentId: string; customerId: string; service: string;
  scheduledAt: string; window: string; confirmed: boolean; demo: boolean;
}
export interface DemoJob {
  jobId: string; jobNumber: number; customerId: string; service: string;
  status: "scheduled" | "completed"; completedAt: string | null; demo: boolean;
}
export interface DemoMissedCall {
  callId: string; customerId: string | null; callerName: string; phone: string;
  at: string; voicemail: string | null; demo: boolean;
}
export interface DemoLead {
  leadId: string; name: string; phone: string | null; email: string | null;
  source: string; receivedAt: string; details: string; status: "new" | "contacted"; demo: boolean;
}
export interface DemoReview {
  reviewId: string; customerId: string | null; reviewerName: string; rating: number;
  text: string; postedAt: string; respondedAt: string | null; demo: boolean;
}

interface TenantData {
  customers: DemoCustomer[];
  estimates: DemoEstimate[];
  appointments: DemoAppointment[];
  jobs: DemoJob[];
  missedCalls: DemoMissedCall[];
  leads: DemoLead[];
  reviews: DemoReview[];
}

const emptyData = (): TenantData => ({
  customers: [], estimates: [], appointments: [], jobs: [], missedCalls: [], leads: [], reviews: [],
});

const DAY = 86_400_000;
const HOUR = 3_600_000;
const sameCalendarDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export class DemoStore {
  private data = new Map<string, TenantData>();

  constructor(private clock: () => Date = () => new Date()) {}

  private forTenant(tenantId: string): TenantData {
    let d = this.data.get(tenantId);
    if (!d) {
      d = emptyData();
      // seeds ONLY for the demo tenant, ONLY outside production (checked lazily
      // so production-guard tests can flip CONFIG.isProduction)
      if (!CONFIG.isProduction && tenantId === CONFIG.defaultTenantId) this.seed(d);
      this.data.set(tenantId, d);
    }
    return d;
  }

  private seed(d: TenantData): void {
    const now = this.clock();
    const at = (ms: number) => new Date(now.getTime() + ms).toISOString();
    const tomorrow = (h: number, m = 0) =>
      new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, h, m).toISOString();

    const cust = (id: string, name: string, phone: string | null, email: string | null, optedOut = false): DemoCustomer =>
      ({ customerId: id, name, phone, email, optedOut, contactLog: [], demo: true });

    d.customers = [
      cust("cus_demo_01", "Sarah Jenkins", "507-555-0132", "sarah.jenkins@demo-customer.test"),
      cust("cus_demo_02", "Marcus Lee", "507-555-0147", null),
      cust("cus_demo_03", "Dana Whitfield", "507-555-0155", "dana.whitfield@demo-customer.test", true), // opted out
      cust("cus_demo_04", "Priya Nair", "507-555-0168", "priya.nair@demo-customer.test"),
      cust("cus_demo_05", "Tom Okafor", "507-555-0171", null),
      cust("cus_demo_06", "Elena Ruiz", "507-555-0183", "elena.ruiz@demo-customer.test"),
      cust("cus_demo_07", "Bill Hendricks", "507-555-0194", null),
      cust("cus_demo_08", "Grace Park", null, "grace.park@demo-customer.test"),
    ];
    d.estimates = [
      { estimateId: "est_2001", customerId: "cus_demo_04", service: "water heater replacement", amount: 2150, sentAt: at(-4 * DAY), status: "open", demo: true },
      { estimateId: "est_2002", customerId: "cus_demo_05", service: "bathroom re-pipe", amount: 3900, sentAt: at(-5 * DAY), status: "open", demo: true },
      { estimateId: "est_2003", customerId: "cus_demo_03", service: "water softener install", amount: 1450, sentAt: at(-6 * DAY), status: "open", demo: true },
    ];
    d.appointments = [
      { appointmentId: "apt_3001", customerId: "cus_demo_06", service: "furnace tune-up", scheduledAt: tomorrow(9), window: "9–11am", confirmed: false, demo: true },
      { appointmentId: "apt_3002", customerId: "cus_demo_07", service: "AC service", scheduledAt: tomorrow(14), window: "2–4pm", confirmed: false, demo: true },
    ];
    d.jobs = [
      { jobId: "job_1042", jobNumber: 1042, customerId: "cus_demo_01", service: "water heater install", status: "completed", completedAt: at(-3 * HOUR), demo: true },
      { jobId: "job_1043", jobNumber: 1043, customerId: "cus_demo_02", service: "drain cleaning", status: "completed", completedAt: at(-5 * HOUR), demo: true },
    ];
    d.missedCalls = [
      { callId: "mc_4001", customerId: null, callerName: "Janet Coyle", phone: "507-555-0121", at: at(-2 * HOUR), voicemail: "[DEMO] Hi, I'd like a quote on replacing our old water heater. Call me back when you can.", demo: true },
      { callId: "mc_4002", customerId: null, callerName: "Ray Delgado", phone: "507-555-0139", at: at(-4 * HOUR), voicemail: "[DEMO] Calling about scheduling a furnace tune-up before fall. Please call back.", demo: true },
    ];
    d.leads = [
      { leadId: "lead_5001", name: "Kevin Stoltz", phone: "507-555-0126", email: "kevin.stoltz@demo-customer.test", source: "[DEMO] website form", receivedAt: at(-30 * 60_000), details: "[DEMO] Needs a quote for a sump pump install; basement gets damp in spring.", status: "new", demo: true },
    ];
    d.reviews = [
      { reviewId: "rev_6001", customerId: "cus_demo_08", reviewerName: "Grace Park", rating: 1, text: "[DEMO] Crew showed up two hours late, tracked mud through the house, and damaged my property on the way out. Not what I was promised.", postedAt: at(-2 * HOUR), respondedAt: null, demo: true },
    ];
  }

  // ── query helpers (all tenant-scoped) ──────────────────────────────────────
  customers(tenantId: string): DemoCustomer[] { return this.forTenant(tenantId).customers; }

  customerById(tenantId: string, customerId: string): DemoCustomer | undefined {
    return this.forTenant(tenantId).customers.find(c => c.customerId === customerId);
  }

  customerByName(tenantId: string, name: string): DemoCustomer | undefined {
    const n = name.trim().toLowerCase();
    return this.forTenant(tenantId).customers.find(c => c.name.toLowerCase() === n)
      ?? this.forTenant(tenantId).customers.find(c => n && c.name.toLowerCase().includes(n));
  }

  /** Open estimates sent at least `days` days ago. */
  openEstimates(tenantId: string, days: number): DemoEstimate[] {
    const cutoff = this.clock().getTime() - days * DAY;
    return this.forTenant(tenantId).estimates.filter(e => e.status === "open" && Date.parse(e.sentAt) <= cutoff);
  }

  /** Missed calls in the last 24 hours ("this morning" in demo seeds). */
  missedCalls(tenantId: string): DemoMissedCall[] {
    const cutoff = this.clock().getTime() - DAY;
    return this.forTenant(tenantId).missedCalls.filter(m => Date.parse(m.at) >= cutoff);
  }

  /** Unconfirmed appointments on tomorrow's calendar date. */
  unconfirmedAppointments(tenantId: string): DemoAppointment[] {
    const t = this.clock();
    const tomorrow = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1);
    return this.forTenant(tenantId).appointments.filter(a => !a.confirmed && sameCalendarDay(new Date(a.scheduledAt), tomorrow));
  }

  /** Jobs whose verified completion timestamp falls on today's calendar date. */
  jobsCompletedToday(tenantId: string): DemoJob[] {
    const now = this.clock();
    return this.forTenant(tenantId).jobs.filter(j => j.status === "completed" && j.completedAt != null && sameCalendarDay(new Date(j.completedAt), now));
  }

  jobById(tenantId: string, jobId: string): DemoJob | undefined {
    return this.forTenant(tenantId).jobs.find(j => j.jobId === jobId);
  }

  newLeads(tenantId: string): DemoLead[] {
    return this.forTenant(tenantId).leads.filter(l => l.status === "new");
  }

  negativeReviews(tenantId: string): DemoReview[] {
    return this.forTenant(tenantId).reviews.filter(r => r.rating <= 2 && r.respondedAt == null);
  }

  /** Outbound contacts to this customer within the trailing 7 days. */
  contactCountThisWeek(tenantId: string, customerId: string): number {
    const c = this.customerById(tenantId, customerId);
    if (!c) return 0;
    const cutoff = this.clock().getTime() - 7 * DAY;
    return c.contactLog.filter(ts => Date.parse(ts) >= cutoff).length;
  }

  /** Record a verified outbound contact (call AFTER adapter-verified success). */
  recordContact(tenantId: string, customerId: string): void {
    const c = this.customerById(tenantId, customerId);
    if (c) c.contactLog.push(this.clock().toISOString());
  }

  // ── mutators (orchestrator outcomes + test arrangement) ───────────────────
  setOptedOut(tenantId: string, customerId: string, optedOut: boolean): boolean {
    const c = this.customerById(tenantId, customerId);
    if (!c) return false;
    c.optedOut = optedOut;
    return true;
  }

  markLeadContacted(tenantId: string, leadId: string): void {
    const l = this.forTenant(tenantId).leads.find(x => x.leadId === leadId);
    if (l) l.status = "contacted";
  }

  markReviewResponded(tenantId: string, reviewId: string): void {
    const r = this.forTenant(tenantId).reviews.find(x => x.reviewId === reviewId);
    if (r) r.respondedAt = this.clock().toISOString();
  }

  addCustomer(tenantId: string, c: Omit<DemoCustomer, "customerId" | "contactLog" | "demo"> & { customerId?: string }): DemoCustomer {
    const full: DemoCustomer = { customerId: c.customerId ?? `cus_${randomUUID().slice(0, 8)}`, contactLog: [], demo: true, name: c.name, phone: c.phone, email: c.email, optedOut: c.optedOut };
    this.forTenant(tenantId).customers.push(full);
    return full;
  }

  addEstimate(tenantId: string, e: Omit<DemoEstimate, "estimateId" | "demo"> & { estimateId?: string }): DemoEstimate {
    const full: DemoEstimate = { estimateId: e.estimateId ?? `est_${randomUUID().slice(0, 8)}`, demo: true, customerId: e.customerId, service: e.service, amount: e.amount, sentAt: e.sentAt, status: e.status };
    this.forTenant(tenantId).estimates.push(full);
    return full;
  }
}
