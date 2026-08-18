/**
 * Shared theme, plain-language mappings, and small building blocks.
 * Calm, light, professional: white/slate surfaces, navy text, one deep-green
 * accent. Inline styles everywhere; the single <style> tag (CSS below) holds
 * only media queries, focus-visible outlines, and hover states.
 */
import { useEffect, useState } from "react";
import { ApiError } from "./api";
import type { ActivityEntry, TenantSettings, WorkItem, WorkItemStatus } from "./api";

// ── theme tokens ────────────────────────────────────────────────────────────
export const T = {
  bg: "#F4F6F9",
  surface: "#FFFFFF",
  surface2: "#F7F9FC",
  line: "#DCE3EC",
  lineSoft: "#E9EEF5",
  text: "#16233A",       // navy
  sub: "#44546C",
  faint: "#5D6C84",
  accent: "#166B43",     // deep green — the one accent
  accentDark: "#0E5232",
  accentSoft: "#E8F4ED",
  accentLine: "#BFE0CE",
  danger: "#A92E27",
  dangerSoft: "#FBECEB",
  dangerLine: "#EBC9C6",
  amberText: "#7A5200",
  amberSoft: "#FFF3D1",
  amberLine: "#EBD9A6",
};

const css = (o: React.CSSProperties): React.CSSProperties => o;

// ── shared styles ───────────────────────────────────────────────────────────
export const S = {
  page: css({ maxWidth: 860, margin: "0 auto", padding: "24px 16px 72px" }),
  card: css({ background: T.surface, border: `1px solid ${T.line}`, borderRadius: 12, padding: 20 }),
  h1: css({ fontSize: 25, fontWeight: 700, letterSpacing: -0.3, margin: 0, color: T.text }),
  h2: css({ fontSize: 13, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.9, color: T.faint, margin: 0 }),
  label: css({ display: "block", fontSize: 14.5, fontWeight: 600, color: T.text, marginBottom: 6 }),
  help: css({ fontSize: 13.5, color: T.faint, marginTop: 5, lineHeight: 1.45 }),
  input: css({
    background: T.surface, border: `1px solid ${T.line}`, borderRadius: 10,
    padding: "10px 12px", fontSize: 15.5, color: T.text, width: "100%",
    minHeight: 44, fontFamily: "inherit", lineHeight: 1.4,
  }),
  btnPrimary: css({
    background: T.accent, color: "#FFFFFF", border: "1px solid transparent",
    borderRadius: 10, padding: "11px 20px", fontSize: 15, fontWeight: 600,
    cursor: "pointer", minHeight: 44, fontFamily: "inherit",
  }),
  btnSecondary: css({
    background: T.surface, color: T.text, border: `1px solid ${T.line}`,
    borderRadius: 10, padding: "11px 18px", fontSize: 15, fontWeight: 600,
    cursor: "pointer", minHeight: 44, fontFamily: "inherit",
  }),
  btnDanger: css({
    background: T.surface, color: T.danger, border: `1px solid ${T.dangerLine}`,
    borderRadius: 10, padding: "11px 18px", fontSize: 15, fontWeight: 600,
    cursor: "pointer", minHeight: 44, fontFamily: "inherit",
  }),
  btnGhost: css({
    background: "transparent", color: T.sub, border: "1px solid transparent",
    borderRadius: 10, padding: "11px 14px", fontSize: 15, fontWeight: 600,
    cursor: "pointer", minHeight: 44, fontFamily: "inherit",
  }),
  mono: css({ fontFamily: "ui-monospace, Consolas, 'Courier New', monospace", fontSize: 12.5, wordBreak: "break-all" }),
};

// ── the ONE style tag (media queries / focus / hover only) ──────────────────
export const CSS = `
  :focus-visible { outline: 3px solid ${T.text}; outline-offset: 2px; border-radius: 6px; }
  button { font-family: inherit; }
  .tw-hover:hover { background: ${T.surface2}; }
  .tw-btnp:hover { background: ${T.accentDark}; }
  .tw-btns:hover { background: ${T.surface2}; }
  .tw-btnd:hover { background: ${T.dangerSoft}; }
  .tw-chipbtn:hover { border-color: ${T.accent}; color: ${T.accentDark}; }
  .tw-navbtn:hover { color: ${T.text}; }
  .tw-skip { position: absolute; left: -9999px; top: 0; z-index: 90; background: ${T.surface};
    color: ${T.text}; padding: 12px 18px; border: 1px solid ${T.line}; border-radius: 0 0 10px 0;
    font-weight: 600; text-decoration: none; }
  .tw-skip:focus { left: 0; }
  .tw-bottomnav { display: none; }
  .tw-composer { position: sticky; bottom: 0; background: ${T.bg}; padding: 10px 0 4px; }
  @media (max-width: 719px) {
    .tw-topnav { display: none !important; }
    .tw-bottomnav { display: flex !important; position: fixed; left: 0; right: 0; bottom: 0;
      background: ${T.surface}; border-top: 1px solid ${T.line}; z-index: 50;
      padding: 4px 6px calc(6px + env(safe-area-inset-bottom)); }
    .tw-main { padding-bottom: 110px !important; }
    .tw-composer { bottom: 66px; }
    .tw-cols { grid-template-columns: 1fr !important; }
  }
`;

// ── plain status language (high-contrast chips, AA on white) ────────────────
export const STATUS_LABEL: Record<WorkItemStatus, string> = {
  ready: "Ready",
  working: "Working",
  waiting_approval: "Waiting for your OK",
  waiting_info: "Needs info",
  completed: "Done",
  stopped: "Stopped",
  failed: "Didn't finish",
};

const STATUS_COLOR: Record<WorkItemStatus, { fg: string; bg: string; line: string }> = {
  ready: { fg: "#334155", bg: "#E7ECF3", line: "#CBD5E1" },
  working: { fg: "#1E40AF", bg: "#DEE9FC", line: "#BFD3F6" },
  waiting_approval: { fg: "#7A4B00", bg: "#FFF0CC", line: "#EBD9A6" },
  waiting_info: { fg: "#6B21A8", bg: "#F3E8FD", line: "#DFC8F4" },
  completed: { fg: "#14532D", bg: "#DDF3E4", line: "#B7E1C5" },
  stopped: { fg: "#3F3F46", bg: "#E8E8EB", line: "#D4D4D8" },
  failed: { fg: "#991B1B", bg: "#FBE4E4", line: "#F1C4C4" },
};

export function StatusChip({ status }: { status: WorkItemStatus }) {
  const c = STATUS_COLOR[status] ?? STATUS_COLOR.ready;
  const label = STATUS_LABEL[status] ?? String(status);
  return (
    <span style={{
      display: "inline-block", padding: "3px 10px", borderRadius: 999, fontSize: 13,
      fontWeight: 600, color: c.fg, background: c.bg, border: `1px solid ${c.line}`,
      whiteSpace: "nowrap", flexShrink: 0,
    }}>{label}</span>
  );
}

export function UrgencyChip({ urgency }: { urgency: string }) {
  const hot = urgency === "high" || urgency === "emergency";
  const c = urgency === "emergency"
    ? { fg: "#991B1B", bg: "#FBE4E4", line: "#F1C4C4" }
    : hot
      ? { fg: "#7A4B00", bg: "#FFF0CC", line: "#EBD9A6" }
      : { fg: "#334155", bg: "#E7ECF3", line: "#CBD5E1" };
  const label = urgency ? urgency.charAt(0).toUpperCase() + urgency.slice(1) : "Normal";
  return (
    <span style={{
      display: "inline-block", padding: "3px 10px", borderRadius: 999, fontSize: 13,
      fontWeight: 600, color: c.fg, background: c.bg, border: `1px solid ${c.line}`, whiteSpace: "nowrap",
    }}>{label} urgency</span>
  );
}

// ── plain agent / action language ───────────────────────────────────────────
const AGENT_NAME: Record<string, string> = {
  receptionist: "Reception",
  inside_sales: "Sales",
  support: "Support",
  reputation: "Reviews",
  sms_followup: "Follow-ups",
  chief_of_operations: "Chief of Operations",
};
export function agentName(a: string | null | undefined): string {
  if (!a) return "The team";
  return AGENT_NAME[a] ?? a.replace(/_/g, " ").replace(/\b\w/g, ch => ch.toUpperCase());
}

export const ACTION_LABEL: Record<string, string> = {
  COPY: "Text to copy",
  CREATE_GMAIL_DRAFT: "Email draft",
  CREATE_AIRTABLE_RECORD: "Record update",
  SEND_SMS: "Text message",
};

// plain-language translations for safety-rule reason codes
const REASON_PLAIN: Record<string, string> = {
  CONTACT_AFTER_OPT_OUT: "this customer asked not to be contacted",
  QUIET_HOURS_ACTIVE: "it falls inside your quiet hours",
  FREQUENCY_LIMIT_REACHED: "this customer has already been contacted the maximum times this week",
  CUSTOM_MESSAGE_REQUIRES_REVIEW: "custom messages always need a person's OK",
  AUTOMATION_DISABLED_BY_OWNER: "automatic sending is turned off in your settings",
  HIGH_VOLUME_CAMPAIGN: "it is a large batch of messages",
  EMERGENCY_DETECTED: "it looks like an emergency that needs a person right away",
};
export function plainReason(codes: string[] | null | undefined): string {
  for (const c of codes ?? []) if (REASON_PLAIN[c]) return REASON_PLAIN[c];
  return "a safety rule stopped it";
}

// ── time helpers ────────────────────────────────────────────────────────────
export function relTime(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  if (d === 1) return "yesterday";
  if (d < 7) return `${d} days ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function relFuture(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const s = Math.round((t - Date.now()) / 1000);
  if (s <= 0) return "expired";
  const m = Math.round(s / 60);
  if (m < 60) return `in ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `in about ${h} hr`;
  const d = Math.round(h / 24);
  return `in ${d} day${d === 1 ? "" : "s"}`;
}

export function dayLabel(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return "Earlier";
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const that = new Date(t.getFullYear(), t.getMonth(), t.getDate());
  const diff = Math.round((today.getTime() - that.getTime()) / 86400000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  return t.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

// ── friendly errors (never raw JSON) ────────────────────────────────────────
export function friendlyError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 401 || e.status === 403) return "Your current role can't do that. You can switch roles under Settings, Advanced.";
    if (e.status === 404) return "That item isn't available anymore. It may have been handled already.";
    if (e.status === 429) return "That was a little fast. Give it a few seconds and try again.";
    if (e.code === "APPROVAL_INVALID") return "This approval is no longer valid. It may have expired or the content changed. Refresh to see the latest.";
    if (e.code === "HASH_MISMATCH") return "This item changed since you last saw it. Refresh to see the latest version.";
    if (e.status >= 500) return "Something went wrong on our side. Try again in a moment.";
    const msg = e.message ?? "";
    const looksTechnical = msg.length > 160 || /[{}\[\]]|_[A-Z]/.test(msg) || /^[A-Z0-9_]+$/.test(msg);
    return looksTechnical || !msg ? "That didn't work. Try again." : msg;
  }
  if (e instanceof TypeError) return "Can't reach the server. Check your connection and try again.";
  return "That didn't work. Try again.";
}

// ── icons (inline SVG, no emoji) ────────────────────────────────────────────
const PATHS: Record<string, React.ReactNode> = {
  home: <><path d="M3 10.7 12 3l9 7.7" /><path d="M5.5 9.8V21h13V9.8" /></>,
  chat: <path d="M21 11.7a7.7 7.7 0 0 1-7.7 7.7H3.6l1.7-3.3A7.7 7.7 0 1 1 21 11.7Z" />,
  approvals: <><circle cx="12" cy="12" r="9" /><path d="m8.3 12.3 2.6 2.6 4.9-5.3" /></>,
  activity: <><circle cx="12" cy="12" r="9" /><path d="M12 7.3V12l3.1 2" /></>,
  gear: <><circle cx="12" cy="12" r="3.1" /><path d="M12 2.8v2.7M12 18.5v2.7M2.8 12h2.7M18.5 12h2.7M5.4 5.4l1.9 1.9M16.7 16.7l1.9 1.9M18.6 5.4l-1.9 1.9M7.3 16.7l-1.9 1.9" /></>,
  send: <path d="M3.6 11.4 20.4 4l-7.4 16.6-2-7.2-7.4-2Z" />,
  mail: <><rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="m4.5 7.5 7.5 5.5 7.5-5.5" /></>,
  pencil: <path d="M4 20l1-4L16.6 4.4a2 2 0 0 1 2.9 2.9L7.9 19l-3.9 1Z" />,
  check: <path d="m5 12.6 4.4 4.4L19 7.4" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  alert: <><path d="M12 3.5 2.9 19.6h18.2L12 3.5Z" /><path d="M12 9.7v4.4M12 16.8v.1" /></>,
  arrow: <path d="M4 12h15m-5.5-5.5L19 12l-5.5 5.5" />,
  back: <path d="M20 12H5m5.5 5.5L5 12l5.5-5.5" />,
  copy: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5.5 15V6a2 2 0 0 1 2-2h9" /></>,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" />,
  dot: <circle cx="12" cy="12" r="3.5" />,
};
export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"
      style={{ flexShrink: 0, display: "block" }}>
      {PATHS[name] ?? PATHS.dot}
    </svg>
  );
}

// ── notices, empty states, sections ─────────────────────────────────────────
export function Notice({ tone = "info", children, onRetry, onDismiss }: {
  tone?: "info" | "good" | "warn" | "danger";
  children: React.ReactNode;
  onRetry?: () => void;
  onDismiss?: () => void;
}) {
  const c = tone === "good"
    ? { bg: T.accentSoft, line: T.accentLine, fg: "#14532D" }
    : tone === "warn"
      ? { bg: T.amberSoft, line: T.amberLine, fg: T.amberText }
      : tone === "danger"
        ? { bg: T.dangerSoft, line: T.dangerLine, fg: T.danger }
        : { bg: T.surface2, line: T.line, fg: T.sub };
  return (
    <div role={tone === "danger" ? "alert" : "status"} style={{
      background: c.bg, border: `1px solid ${c.line}`, borderRadius: 10,
      padding: "12px 14px", display: "flex", gap: 12, alignItems: "center",
      flexWrap: "wrap", justifyContent: "space-between",
    }}>
      <span style={{ color: c.fg, fontSize: 14.5, lineHeight: 1.45, flex: "1 1 auto" }}>{children}</span>
      <span style={{ display: "flex", gap: 8 }}>
        {onRetry && (
          <button type="button" className="tw-btns" style={{ ...S.btnSecondary, padding: "8px 14px", minHeight: 40 }} onClick={onRetry}>
            Try again
          </button>
        )}
        {onDismiss && (
          <button type="button" className="tw-btns" style={{ ...S.btnGhost, padding: "8px 12px", minHeight: 40 }} onClick={onDismiss} aria-label="Dismiss message">
            Dismiss
          </button>
        )}
      </span>
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div style={{ ...S.card, textAlign: "center", padding: "30px 20px", background: T.surface2, borderStyle: "dashed" }}>
      <p style={{ margin: 0, fontSize: 15.5, fontWeight: 600, color: T.sub }}>{title}</p>
      {hint && <p style={{ margin: "6px 0 0", fontSize: 14, color: T.faint }}>{hint}</p>}
    </div>
  );
}

export function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
        <h2 style={S.h2}>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

// ── work item card (chat + home + detail header) ────────────────────────────
const workCardStyle = css({
  background: T.surface, border: `1px solid ${T.line}`, borderRadius: 12,
  padding: "14px 16px", textAlign: "left",
});

export function WorkItemCard({ item, onOpen }: { item: WorkItem; onOpen?: (id: string) => void }) {
  const body = (
    <div style={{ display: "grid", gap: 6 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "flex-start", justifyContent: "space-between" }}>
        <span style={{ fontWeight: 600, fontSize: 15.5, color: T.text, lineHeight: 1.4 }}>{item.objective}</span>
        <StatusChip status={item.status} />
      </div>
      <div style={{ fontSize: 13.5, color: T.faint }}>
        handled by {agentName(item.assignedAgent)}
        {item.customerName ? ` · ${item.customerName}` : ""}
      </div>
      {item.nextAction && <div style={{ fontSize: 14, color: T.sub }}>Next: {item.nextAction}</div>}
      {item.status === "completed" && item.outcome && (
        <div style={{ fontSize: 14, color: T.accentDark }}>{item.outcome}</div>
      )}
      {(item.status === "failed" || item.status === "stopped") && item.failureReason && (
        <div style={{ fontSize: 14, color: T.danger }}>{item.failureReason}</div>
      )}
      {item.attentionRequired && (
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13.5, fontWeight: 600, color: T.amberText }}>
          <Icon name="alert" size={15} /> Needs you
        </div>
      )}
    </div>
  );
  if (!onOpen) return <div style={workCardStyle}>{body}</div>;
  return (
    <button type="button" className="tw-hover" onClick={() => onOpen(item.workItemId)}
      style={{ ...workCardStyle, cursor: "pointer", width: "100%", font: "inherit", color: "inherit", display: "block" }}>
      {body}
    </button>
  );
}

// ── activity row ────────────────────────────────────────────────────────────
const KIND_META: Record<string, { icon: string; fg: string; bg: string }> = {
  message_sent: { icon: "mail", fg: "#1E40AF", bg: "#DEE9FC" },
  draft_created: { icon: "pencil", fg: "#334155", bg: "#E7ECF3" },
  approval_decision: { icon: "check", fg: "#14532D", bg: "#DDF3E4" },
  blocked: { icon: "alert", fg: "#7A4B00", bg: "#FFF0CC" },
  failed: { icon: "x", fg: "#991B1B", bg: "#FBE4E4" },
  work_completed: { icon: "check", fg: "#14532D", bg: "#DDF3E4" },
  lead_routed: { icon: "arrow", fg: "#1E40AF", bg: "#DEE9FC" },
  followup_scheduled: { icon: "activity", fg: "#334155", bg: "#E7ECF3" },
};

export function ActivityRow({ e, onOpenWork }: { e: ActivityEntry; onOpenWork?: (id: string) => void }) {
  const m = KIND_META[e.kind] ?? { icon: "dot", fg: T.sub, bg: T.surface2 };
  const body = (
    <div style={{ display: "flex", gap: 12, alignItems: "flex-start", width: "100%" }}>
      <span aria-hidden="true" style={{
        width: 34, height: 34, borderRadius: 999, background: m.bg, color: m.fg,
        display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0, marginTop: 2,
      }}>
        <Icon name={m.icon} size={16} />
      </span>
      <div style={{ display: "grid", gap: 3, minWidth: 0, flex: 1 }}>
        <span style={{ fontSize: 15, color: T.text, lineHeight: 1.45 }}>{e.summary}</span>
        <span style={{ fontSize: 13, color: T.faint }}>
          {agentName(e.agent)} · {relTime(e.at)}
        </span>
        {e.outcome && (
          <span style={{
            justifySelf: "start", fontSize: 12.5, fontWeight: 600, color: T.sub,
            background: T.surface2, border: `1px solid ${T.lineSoft}`, borderRadius: 999, padding: "2px 9px",
          }}>{e.outcome}</span>
        )}
      </div>
    </div>
  );
  if (onOpenWork && e.workItemId) {
    const id = e.workItemId;
    return (
      <button type="button" className="tw-hover" onClick={() => onOpenWork(id)}
        style={{ background: "transparent", border: "none", borderRadius: 10, padding: "10px 8px", cursor: "pointer", width: "100%", textAlign: "left", font: "inherit", color: "inherit", minHeight: 44 }}>
        {body}
      </button>
    );
  }
  return <div style={{ padding: "10px 8px" }}>{body}</div>;
}

// ── form primitives ─────────────────────────────────────────────────────────
export function LInput(props: {
  id: string; label: string; value: string; onChange: (v: string) => void;
  help?: string; placeholder?: string; textarea?: boolean; type?: string;
  error?: string | null; rows?: number;
}) {
  const describedBy = props.error ? `${props.id}-err` : props.help ? `${props.id}-help` : undefined;
  return (
    <div>
      <label style={S.label} htmlFor={props.id}>{props.label}</label>
      {props.textarea ? (
        <textarea id={props.id} style={{ ...S.input, resize: "vertical" }} rows={props.rows ?? 3}
          value={props.value} placeholder={props.placeholder} aria-invalid={props.error ? true : undefined}
          aria-describedby={describedBy} onChange={e => props.onChange(e.target.value)} />
      ) : (
        <input id={props.id} style={S.input} type={props.type ?? "text"} value={props.value}
          placeholder={props.placeholder} aria-invalid={props.error ? true : undefined}
          aria-describedby={describedBy} onChange={e => props.onChange(e.target.value)} />
      )}
      {props.error
        ? <p id={`${props.id}-err`} style={{ ...S.help, color: T.danger, fontWeight: 600 }}>{props.error}</p>
        : props.help ? <p id={`${props.id}-help`} style={S.help}>{props.help}</p> : null}
    </div>
  );
}

export function NumInput(props: {
  id: string; label: string; value: number; onChange: (n: number) => void;
  min: number; max: number; help?: string;
}) {
  const [draft, setDraft] = useState(String(props.value));
  useEffect(() => { setDraft(String(props.value)); }, [props.value]);
  const commit = (v: string) => {
    setDraft(v);
    const n = parseInt(v, 10);
    if (Number.isFinite(n)) props.onChange(Math.min(props.max, Math.max(props.min, n)));
  };
  return (
    <div>
      <label style={S.label} htmlFor={props.id}>{props.label}</label>
      <input id={props.id} style={{ ...S.input, maxWidth: 140 }} type="number" inputMode="numeric"
        min={props.min} max={props.max} value={draft}
        aria-describedby={props.help ? `${props.id}-help` : undefined}
        onChange={e => commit(e.target.value)}
        onBlur={() => setDraft(String(props.value))} />
      {props.help && <p id={`${props.id}-help`} style={S.help}>{props.help}</p>}
    </div>
  );
}

export function SelectInput(props: {
  id: string; label: string; value: string; onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>; help?: string;
}) {
  return (
    <div>
      <label style={S.label} htmlFor={props.id}>{props.label}</label>
      <select id={props.id} style={{ ...S.input, cursor: "pointer" }} value={props.value}
        aria-describedby={props.help ? `${props.id}-help` : undefined}
        onChange={e => props.onChange(e.target.value)}>
        {props.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      {props.help && <p id={`${props.id}-help`} style={S.help}>{props.help}</p>}
    </div>
  );
}

export function ToggleRow(props: {
  id: string; question: string; note?: string; checked: boolean; onChange: (b: boolean) => void;
}) {
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "flex-start", padding: "13px 0", borderTop: `1px solid ${T.lineSoft}` }}>
      <input type="checkbox" id={props.id} checked={props.checked}
        onChange={e => props.onChange(e.target.checked)}
        style={{ width: 22, height: 22, marginTop: 2, accentColor: T.accent, flexShrink: 0, cursor: "pointer" }} />
      <label htmlFor={props.id} style={{ cursor: "pointer" }}>
        <span style={{ display: "block", fontSize: 15, color: T.text, lineHeight: 1.45 }}>{props.question}</span>
        {props.note && <span style={{ display: "block", fontSize: 13.5, color: T.faint, marginTop: 3 }}>{props.note}</span>}
      </label>
    </div>
  );
}

export function RadioGroup(props: {
  legend: string; name: string; value: string;
  options: Array<{ value: string; label: string; note?: string }>;
  onChange: (v: string) => void;
}) {
  return (
    <fieldset style={{ border: "none", padding: 0, margin: 0 }}>
      <legend style={{ ...S.label, padding: 0 }}>{props.legend}</legend>
      <div style={{ display: "grid", gap: 4 }}>
        {props.options.map(o => {
          const id = `${props.name}-${o.value}`;
          return (
            <div key={o.value} style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "7px 0" }}>
              <input type="radio" id={id} name={props.name} value={o.value} checked={props.value === o.value}
                onChange={() => props.onChange(o.value)}
                style={{ width: 20, height: 20, marginTop: 2, accentColor: T.accent, flexShrink: 0, cursor: "pointer" }} />
              <label htmlFor={id} style={{ cursor: "pointer" }}>
                <span style={{ display: "block", fontSize: 15, color: T.text }}>{o.label}</span>
                {o.note && <span style={{ display: "block", fontSize: 13.5, color: T.faint, marginTop: 2 }}>{o.note}</span>}
              </label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

// ── settings copy shared by onboarding + settings page ──────────────────────
export const AUTOMATION_QUESTIONS: Array<{ key: keyof TenantSettings["automation"]; q: string; note: string }> = [
  {
    key: "confirmations",
    q: "May the team automatically send appointment confirmations using an approved template?",
    note: "Sent only to customers with a booked appointment, during allowed hours.",
  },
  {
    key: "reviewRequests",
    q: "May the team automatically send review requests after a job is confirmed complete, using an approved template?",
    note: "Only after a job is marked complete, on your chosen timing.",
  },
  {
    key: "followUps",
    q: "May the team automatically send follow-up reminders on open estimates, using an approved template?",
    note: "Follows your follow-up timing and weekly contact limits.",
  },
  {
    key: "crmLogging",
    q: "May the team automatically log calls, leads, and jobs in your records?",
    note: "Internal record-keeping only — nothing goes to customers.",
  },
];

export const TONE_OPTIONS = [
  { value: "friendly", label: "Friendly", note: "Warm and personal." },
  { value: "professional", label: "Professional", note: "Courteous and businesslike." },
  { value: "plain", label: "Plain", note: "Short and direct." },
];

export const TRADE_OPTIONS = [
  { value: "plumbing", label: "Plumbing" },
  { value: "hvac", label: "Heating & cooling" },
  { value: "electrical", label: "Electrical" },
  { value: "roofing", label: "Roofing" },
  { value: "landscaping", label: "Landscaping" },
  { value: "general", label: "General / other" },
];

export function reviewDelayOptions(current: number): Array<{ value: string; label: string }> {
  const base = [
    { value: "0", label: "Right after the job" },
    { value: "24", label: "The next day" },
    { value: "48", label: "Two days later" },
    { value: "168", label: "A week later" },
  ];
  if (!base.some(o => o.value === String(current))) {
    base.push({ value: String(current), label: `${current} hours after the job` });
  }
  return base;
}

// clean a settings object before saving: trim text, blank optional → null
export function cleanSettings(s: TenantSettings): TenantSettings {
  const t = (v: string) => v.trim();
  const opt = (v: string | null) => {
    const w = (v ?? "").trim();
    return w === "" ? null : w;
  };
  return {
    ...s,
    trade: t(s.trade) || "general",
    profile: {
      businessName: t(s.profile.businessName),
      services: t(s.profile.services),
      serviceArea: t(s.profile.serviceArea),
      pricingPolicies: t(s.profile.pricingPolicies),
      hours: t(s.profile.hours),
      emergencyLine: opt(s.profile.emergencyLine),
      warrantyPolicy: opt(s.profile.warrantyPolicy),
      refundPolicy: opt(s.profile.refundPolicy),
      reviewUrl: opt(s.profile.reviewUrl),
      bookingAvailability: opt(s.profile.bookingAvailability),
      escalationContacts: opt(s.profile.escalationContacts),
    },
  };
}

// friendly validation; returns field → message
export function validateSettings(s: TenantSettings): Record<string, string> {
  const errs: Record<string, string> = {};
  const p = s.profile;
  if (!p.businessName.trim()) errs.businessName = "Add your company name.";
  if (!p.serviceArea.trim()) errs.serviceArea = "Add the area you serve.";
  if (!p.services.trim()) errs.services = "List the services you offer.";
  if (!p.pricingPolicies.trim()) errs.pricingPolicies = "Add a note — even \"Ask the office before quoting prices.\"";
  if (!p.hours.trim()) errs.hours = "Add your business hours.";
  const url = (p.reviewUrl ?? "").trim();
  if (url && !/^https?:\/\/\S+\.\S+/.test(url)) errs.reviewUrl = "Use a full link starting with https:// or leave it blank.";
  return errs;
}
