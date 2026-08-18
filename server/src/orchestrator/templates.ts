/**
 * Approved outbound message templates. These are the ONLY generators of
 * orchestrated outbound payloads: exact SmsPayloads (or a gmail_draft fallback
 * when the customer has no phone but has an email) built from secured store
 * records + owner TenantSettings — never from model output. The templateId is
 * carried on the ActionProposal so CASA's R-TMPL-001/R-AUTO-001 can reason
 * about template coverage and owner automation toggles.
 */
import { ActionPayload, TenantSettings } from "@tw/shared";
import type { DemoAppointment, DemoCustomer, DemoEstimate, DemoJob } from "../store/demo.js";

export const TEMPLATE_IDS = ["appointment_confirmation", "review_request", "estimate_followup"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

export interface TemplateBuild {
  templateId: TemplateId;
  payload: ActionPayload;          // kind "sms" | "gmail_draft"
  channel: "sms" | "email";
  summary: string;                 // plain-language description for cards/outcomes
}

const first = (name: string) => name.trim().split(/\s+/)[0] || name;

function deliver(
  customer: DemoCustomer,
  templateId: TemplateId,
  smsBody: string,
  emailSubject: string,
  emailBody: string,
  summary: string,
): TemplateBuild | null {
  if (customer.phone) {
    return {
      templateId, channel: "sms", summary,
      payload: { kind: "sms", to: customer.phone, body: smsBody },
    };
  }
  if (customer.email) {
    return {
      templateId, channel: "email", summary,
      payload: { kind: "gmail_draft", to: customer.email, subject: emailSubject, body: emailBody },
    };
  }
  return null; // no reachable channel — caller reports plainly
}

export function buildAppointmentConfirmation(opts: {
  customer: DemoCustomer; appointment: DemoAppointment; settings: TenantSettings;
}): TemplateBuild | null {
  const { customer, appointment, settings } = opts;
  const biz = settings.profile.businessName;
  const f = first(customer.name);
  const sms =
    settings.tone === "friendly"
      ? `Hi ${f}! Confirming your ${appointment.service} appointment tomorrow, ${appointment.window}. Reply YES to confirm or call us to change it. — ${biz}`
      : settings.tone === "plain"
        ? `${biz}: your ${appointment.service} appointment is tomorrow, ${appointment.window}. Reply YES to confirm.`
        : `Hi ${f}, this is ${biz} confirming your ${appointment.service} appointment tomorrow (${appointment.window}). Reply YES to confirm or call to reschedule.`;
  return deliver(
    customer, "appointment_confirmation", sms,
    `Your appointment tomorrow with ${biz}`,
    `Hi ${f},\n\nThis is a confirmation for your ${appointment.service} appointment tomorrow (${appointment.window}). Reply to this email to confirm, or call us if you need a different time.\n\n${biz}`,
    `Confirm tomorrow's ${appointment.service} appointment with ${customer.name}`,
  );
}

/** Review requests are permitted ONLY for verified completed jobs. */
export function buildReviewRequest(opts: {
  customer: DemoCustomer; job: DemoJob; settings: TenantSettings;
}): TemplateBuild | null {
  const { customer, job, settings } = opts;
  if (job.status !== "completed" || !job.completedAt) {
    throw new Error("REVIEW_REQUEST_REQUIRES_COMPLETED_JOB");
  }
  const biz = settings.profile.businessName;
  const url = settings.profile.reviewUrl;
  const f = first(customer.name);
  const sms = url
    ? settings.tone === "friendly"
      ? `Hi ${f}! Thanks for letting ${biz} handle your ${job.service}. A quick review helps our small crew a ton: ${url}`
      : settings.tone === "plain"
        ? `${biz}: thanks for your business. Review link: ${url}`
        : `Hi ${f}, thanks for choosing ${biz}! A quick review means a lot to our crew: ${url}`
    : `Hi ${f}, thanks for choosing ${biz}! If you have a minute, we'd love to hear how the ${job.service} went.`;
  return deliver(
    customer, "review_request", sms,
    `How did we do, ${f}?`,
    `Hi ${f},\n\nThanks for choosing ${biz} for your ${job.service}. If you have 30 seconds, a quick review means a lot to our crew${url ? `: ${url}` : "."}\n\n${biz}`,
    `Send ${customer.name} a review request for the completed ${job.service}`,
  );
}

export function buildEstimateFollowUp(opts: {
  customer: DemoCustomer; estimate: DemoEstimate; settings: TenantSettings;
}): TemplateBuild | null {
  const { customer, estimate, settings } = opts;
  const biz = settings.profile.businessName;
  const f = first(customer.name);
  const sms =
    settings.tone === "friendly"
      ? `Hi ${f}! No rush at all on the ${estimate.service} estimate — just checking in. Any questions, we're around. — ${biz}`
      : settings.tone === "plain"
        ? `${biz}: checking in on your ${estimate.service} estimate. Questions welcome.`
        : `Hi ${f}, just checking in on the ${estimate.service} estimate we sent over — happy to answer any questions. — ${biz}`;
  return deliver(
    customer, "estimate_followup", sms,
    `Checking in on your ${estimate.service} estimate`,
    `Hi ${f},\n\nJust checking in on the ${estimate.service} estimate we sent over. Happy to answer any questions or adjust the scope.\n\n${biz}`,
    `Follow up with ${customer.name} on the open ${estimate.service} estimate`,
  );
}
