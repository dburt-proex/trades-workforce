/**
 * Intake normalization + PII minimization (data_protection directive).
 * The raw trigger is kept in secured server state (needed for recipients);
 * the MODEL sees a redacted variant — emails/phones/street addresses are
 * masked unless operationally required by the agent's task.
 */
import { sha256 } from "@tw/shared";

export interface Intake {
  raw: string;                 // server-side only; never sent to model verbatim
  redactedForModel: string;
  triggerType: string;
  inputHash: string;
  extracted: {
    emails: string[];
    phones: string[];
  };
}

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /(\+?1[\s.-]?)?(\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}/g;
const STREET_RE = /\b\d{1,5}\s+[A-Z][a-zA-Z]+\s+(St|Street|Ave|Avenue|Rd|Road|Ct|Court|Dr|Drive|Ln|Lane|Blvd|Way)\b\.?/g;

export function normalizeIntake(trigger: string, triggerType: string): Intake {
  const raw = trigger.trim().slice(0, 8000);
  const emails = [...new Set(raw.match(EMAIL_RE) ?? [])];
  const phones = [...new Set(raw.match(PHONE_RE) ?? [])].map(p => p.trim());

  let redacted = raw
    .replace(EMAIL_RE, "[EMAIL_REDACTED]")
    .replace(PHONE_RE, "[PHONE_REDACTED]")
    .replace(STREET_RE, "[ADDRESS_REDACTED]");

  return {
    raw,
    redactedForModel: redacted,
    triggerType,
    inputHash: sha256(raw),
    extracted: { emails, phones },
  };
}
