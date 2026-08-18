/**
 * Approvals — one card per pending request, answering plainly:
 * what will happen, who gets it, why, which customer/job, the exact message,
 * what it's based on, how urgent, and what happens if you decline.
 * Decisions: Approve (exact hash) / Edit & resubmit (re-hash + re-check) /
 * Decline / Stop this workflow.
 */
import { useEffect, useState } from "react";
import { api, hashPayload } from "./api";
import type { ApprovalCardView, DecideResponse, Payload, RoleName } from "./api";
import {
  ACTION_LABEL, EmptyState, Icon, Notice, S, STATUS_LABEL, T, UrgencyChip,
  friendlyError, plainReason, relFuture,
} from "./ui";

export interface DecisionNotice { tone: "info" | "good" | "warn" | "danger"; text: string }

// ── helpers ─────────────────────────────────────────────────────────────────
function extractEmail(s: string): string {
  const m = s.match(/[^\s<>()"',;]+@[^\s<>()"',;]+\.[^\s<>()"',;]+/);
  return m ? m[0] : s.trim();
}
function extractPhone(s: string): string {
  const m = s.match(/\+?\d[\d\-\s().]{5,}\d/);
  return m ? m[0].trim() : s.trim();
}

/** Split content for editing: email drafts may carry "Subject: …" on the first line. */
function splitContent(card: ApprovalCardView): { subject: string | null; body: string } {
  if (card.actionType === "CREATE_GMAIL_DRAFT") {
    const m = card.exactContent.match(/^Subject:\s*(.+)\r?\n+([\s\S]*)$/i);
    if (m) return { subject: m[1].trim(), body: m[2] };
    return { subject: card.title, body: card.exactContent };
  }
  return { subject: null, body: card.exactContent };
}

function buildEditedPayload(card: ApprovalCardView, body: string, subject: string): Payload | null {
  switch (card.actionType) {
    case "COPY":
      return { kind: "copy", text: body };
    case "SEND_SMS":
      return card.recipient ? { kind: "sms", to: extractPhone(card.recipient), body } : null;
    case "CREATE_GMAIL_DRAFT":
      return card.recipient
        ? { kind: "gmail_draft", to: extractEmail(card.recipient), subject: subject || card.title, body }
        : null;
    case "CREATE_AIRTABLE_RECORD":
      return null; // structured record — not editable as free text
  }
}

function canEdit(card: ApprovalCardView): boolean {
  return card.editable && buildEditedPayload(card, "x", "x") !== null;
}

function noticeFromDecide(r: DecideResponse, card: ApprovalCardView, edited: boolean): DecisionNotice {
  if (r.declined) {
    return { tone: "info", text: `Declined — "${card.title}" won't go out.${r.item ? " That work is stopped." : ""}` };
  }
  if (r.result) {
    switch (r.result.status) {
      case "SUCCEEDED":
        return { tone: "good", text: `Done — ${r.result.sanitizedMessage || "it went out as approved."}` };
      case "DUPLICATE":
        return { tone: "info", text: "Already handled earlier — nothing was sent twice." };
      case "BLOCKED":
        return { tone: "warn", text: `Stopped before sending — ${r.result.sanitizedMessage || plainReason(r.casa?.reasonCodes)}.` };
      case "FAILED":
        return { tone: "danger", text: `Couldn't finish — ${r.result.sanitizedMessage || "the send didn't go through."} Nothing was sent.` };
    }
  }
  if (r.casa) {
    if (r.casa.gate === "REVIEW") {
      return {
        tone: "info",
        text: edited
          ? "Your edited version was submitted. It needs one more OK and is back in the list."
          : "This still needs another OK — it stays in the list.",
      };
    }
    if (r.casa.gate === "HALT") {
      return { tone: "warn", text: `${edited ? "The edited version" : "This"} can't go out — ${plainReason(r.casa.reasonCodes)}.` };
    }
    return { tone: "good", text: "Approved." };
  }
  if (r.item) {
    return { tone: "info", text: `Updated — now "${STATUS_LABEL[r.item.status] ?? r.item.status}".` };
  }
  return { tone: "info", text: "Your decision was recorded." };
}

// ── one Q/A row ─────────────────────────────────────────────────────────────
function QA({ q, children }: { q: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "grid", gap: 3 }}>
      <span style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.faint }}>{q}</span>
      <span style={{ fontSize: 15, color: T.text, lineHeight: 1.5 }}>{children}</span>
    </div>
  );
}

// ── the card ────────────────────────────────────────────────────────────────
export function ApprovalCard(props: {
  card: ApprovalCardView;
  role: RoleName;
  onDone: (n: DecisionNotice) => void;
  onOpenWork?: (id: string) => void;
}) {
  const { card } = props;
  const parsed = splitContent(card);
  const [mode, setMode] = useState<"view" | "edit" | "decline" | "stop">("view");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [editBody, setEditBody] = useState(parsed.body);
  const [editSubject, setEditSubject] = useState(parsed.subject ?? "");
  const [declineReason, setDeclineReason] = useState("");

  const decideRole: "approver" | "admin" = card.requiredApproverRole === "admin" ? "admin" : "approver";
  const editable = canEdit(card);
  const showTech = props.role === "admin" || props.role === "auditor";
  const expiry = card.expiresAt ? relFuture(card.expiresAt) : "";

  const run = async (fn: () => Promise<DecisionNotice>) => {
    setBusy(true); setErr(null);
    try {
      const n = await fn();
      props.onDone(n);
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  const approve = () => run(async () => {
    const r = await api.decide({
      decisionId: card.decisionId, actionId: card.actionId, payloadHash: card.payloadHash,
      decision: "approve", rationale: null, editedPayload: null,
    }, decideRole);
    return noticeFromDecide(r, card, false);
  });

  const submitEdit = () => {
    const body = editBody.trim();
    if (!body) { setErr("The message can't be empty."); return; }
    if (card.actionType === "SEND_SMS" && body.length > 480) {
      setErr(`Text messages can be at most 480 characters — this one is ${body.length}.`);
      return;
    }
    void run(async () => {
      const payload = buildEditedPayload(card, body, editSubject.trim());
      if (!payload) throw new Error("This one can't be edited here — approve or decline it instead.");
      const hash = await hashPayload(payload);
      const r = await api.decide({
        decisionId: card.decisionId, actionId: card.actionId, payloadHash: hash,
        decision: "edit", rationale: null, editedPayload: payload,
      }, decideRole);
      return noticeFromDecide(r, card, true);
    });
  };

  const decline = () => run(async () => {
    const r = await api.decide({
      decisionId: card.decisionId, actionId: card.actionId, payloadHash: card.payloadHash,
      decision: "decline", rationale: declineReason.trim() || null, editedPayload: null,
    }, decideRole);
    return noticeFromDecide(r, card, false);
  });

  const stopWorkflow = () => run(async () => {
    if (!card.workItemId) return { tone: "info" as const, text: "This request isn't part of a workflow." };
    await api.stopWork(card.workItemId, "Stopped while reviewing an approval");
    return { tone: "info" as const, text: "Workflow stopped. Nothing more will happen on it." };
  });

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(card.exactContent);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setErr("Couldn't copy — select the text and copy it manually.");
    }
  };

  return (
    <article aria-label={card.title} style={{ ...S.card, display: "grid", gap: 14 }}>
      <header style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div style={{ display: "grid", gap: 4 }}>
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: T.text, lineHeight: 1.35 }}>{card.title}</h3>
          <span style={{ fontSize: 13, color: T.faint }}>
            {ACTION_LABEL[card.actionType] ?? "Action"}
            {expiry && expiry !== "expired" ? ` · expires ${expiry}` : ""}
            {expiry === "expired" ? " · expired — decide to refresh or let it go" : ""}
          </span>
        </div>
        <UrgencyChip urgency={card.urgency} />
      </header>

      <QA q="What will happen">{card.whatWillHappen}</QA>
      {card.recipient && <QA q="Who gets it">{card.recipient}</QA>}
      <QA q="Why">{card.why}</QA>
      {card.customerOrJob && <QA q="Customer / job">{card.customerOrJob}</QA>}

      <div style={{ display: "grid", gap: 3 }}>
        <span style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.faint }}>
          The exact message
        </span>
        <blockquote style={{
          margin: 0, background: T.surface2, border: `1px solid ${T.lineSoft}`,
          borderLeft: `4px solid ${T.accent}`, borderRadius: 8, padding: "12px 14px",
          fontSize: 15, color: T.text, whiteSpace: "pre-wrap", lineHeight: 1.55,
        }}>
          {card.exactContent}
        </blockquote>
      </div>

      {card.informationUsed.length > 0 && (
        <QA q="Based on">
          <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {card.informationUsed.map((f, i) => (
              <span key={i} style={{
                fontSize: 13, color: T.sub, background: T.surface2,
                border: `1px solid ${T.lineSoft}`, borderRadius: 999, padding: "3px 10px",
              }}>{f}</span>
            ))}
          </span>
        </QA>
      )}

      <QA q="If you decline">{card.ifDeclined}</QA>

      {err && <Notice tone="danger" onDismiss={() => setErr(null)}>{err}</Notice>}

      {mode === "view" && (
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" className="tw-btnp" style={S.btnPrimary} disabled={busy} onClick={approve}>
            {busy ? "Working…" : "Approve"}
          </button>
          {editable && (
            <button type="button" className="tw-btns" style={S.btnSecondary} disabled={busy}
              onClick={() => { setMode("edit"); setErr(null); }}>
              Edit & resubmit
            </button>
          )}
          <button type="button" className="tw-btns" style={S.btnSecondary} disabled={busy}
            onClick={() => { setMode("decline"); setErr(null); }}>
            Decline
          </button>
          {card.actionType === "COPY" && (
            <button type="button" className="tw-btns" disabled={busy} onClick={copyText}
              style={{ ...S.btnSecondary, display: "flex", alignItems: "center", gap: 7 }}>
              <Icon name="copy" size={16} /> {copied ? "Copied" : "Copy text"}
            </button>
          )}
          {card.workItemId && (
            <button type="button" className="tw-btnd" style={{ ...S.btnDanger, marginLeft: "auto" }} disabled={busy}
              onClick={() => { setMode("stop"); setErr(null); }}>
              Stop this workflow
            </button>
          )}
        </div>
      )}

      {mode === "edit" && (
        <div style={{ display: "grid", gap: 10, background: T.surface2, border: `1px solid ${T.lineSoft}`, borderRadius: 10, padding: 14 }}>
          {card.recipient && (
            <p style={{ margin: 0, fontSize: 14, color: T.sub }}>
              To: <strong style={{ color: T.text }}>{card.recipient}</strong> (unchanged)
            </p>
          )}
          {card.actionType === "CREATE_GMAIL_DRAFT" && (
            <div>
              <label style={S.label} htmlFor={`subj-${card.actionId}`}>Subject</label>
              <input id={`subj-${card.actionId}`} style={S.input} value={editSubject}
                onChange={e => setEditSubject(e.target.value)} />
            </div>
          )}
          <div>
            <label style={S.label} htmlFor={`edit-${card.actionId}`}>Your version</label>
            <textarea id={`edit-${card.actionId}`} style={{ ...S.input, resize: "vertical" }} rows={6}
              value={editBody} onChange={e => setEditBody(e.target.value)} />
            {card.actionType === "SEND_SMS" && (
              <p style={{ ...S.help, color: editBody.trim().length > 480 ? T.danger : T.faint }}>
                {editBody.trim().length} / 480 characters
              </p>
            )}
          </div>
          <p style={{ margin: 0, fontSize: 13.5, color: T.faint }}>
            Your version replaces the original and is checked again before anything goes out.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="button" className="tw-btnp" style={S.btnPrimary} disabled={busy} onClick={submitEdit}>
              {busy ? "Submitting…" : "Submit edited version"}
            </button>
            <button type="button" className="tw-btns" style={S.btnSecondary} disabled={busy}
              onClick={() => { setMode("view"); setEditBody(parsed.body); setEditSubject(parsed.subject ?? ""); }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {mode === "decline" && (
        <div style={{ display: "grid", gap: 10, background: T.surface2, border: `1px solid ${T.lineSoft}`, borderRadius: 10, padding: 14 }}>
          <div>
            <label style={S.label} htmlFor={`why-${card.actionId}`}>Reason (optional)</label>
            <input id={`why-${card.actionId}`} style={S.input} maxLength={500} value={declineReason}
              placeholder="e.g. Wrong customer, or we'll call instead"
              onChange={e => setDeclineReason(e.target.value)} />
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="button" className="tw-btnd" style={S.btnDanger} disabled={busy} onClick={decline}>
              {busy ? "Working…" : "Decline this"}
            </button>
            <button type="button" className="tw-btns" style={S.btnSecondary} disabled={busy} onClick={() => setMode("view")}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {mode === "stop" && (
        <div style={{ display: "grid", gap: 10, background: T.dangerSoft, border: `1px solid ${T.dangerLine}`, borderRadius: 10, padding: 14 }}>
          <p style={{ margin: 0, fontSize: 15, color: T.text }}>
            Stop this whole workflow? Nothing more will be done on it, including other pending steps.
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button type="button" className="tw-btnd" style={S.btnDanger} disabled={busy} onClick={stopWorkflow}>
              {busy ? "Stopping…" : "Yes, stop it"}
            </button>
            <button type="button" className="tw-btns" style={S.btnSecondary} disabled={busy} onClick={() => setMode("view")}>
              Keep going
            </button>
          </div>
        </div>
      )}

      {props.onOpenWork && card.workItemId && mode === "view" && (
        <button type="button" className="tw-navbtn" onClick={() => props.onOpenWork!(card.workItemId!)}
          style={{ ...S.btnGhost, justifySelf: "start", padding: "6px 4px", minHeight: 40, fontSize: 14 }}>
          View the work behind this
        </button>
      )}

      {showTech && (
        <details>
          <summary style={{ cursor: "pointer", fontSize: 13.5, color: T.faint, padding: "8px 0", minHeight: 40 }}>
            Technical details
          </summary>
          <dl style={{ margin: "6px 0 0", display: "grid", gap: 6 }}>
            {[
              ["Decision ID", card.decisionId],
              ["Gate", card.technical.gate],
              ["Matched rules", card.technical.matchedRules.join(", ") || "none"],
              ["Policy version", card.technical.policyVersion],
              ["Payload hash", card.payloadHash],
              ["Expires at", card.expiresAt ?? "no expiry set"],
            ].map(([k, v]) => (
              <div key={k} style={{ display: "grid", gap: 1 }}>
                <dt style={{ fontSize: 11.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.7, color: T.faint }}>{k}</dt>
                <dd style={{ ...S.mono, margin: 0, color: T.sub }}>{v}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </article>
  );
}

// ── the inbox view ──────────────────────────────────────────────────────────
export default function Approvals(props: {
  role: RoleName;
  onOpenWork: (id: string) => void;
  onCount: (n: number) => void;
}) {
  const [items, setItems] = useState<ApprovalCardView[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<DecisionNotice | null>(null);
  const { onCount } = props;

  const load = () => {
    setErr(null);
    api.approvals()
      .then(r => { setItems(r.items); onCount(r.items.length); })
      .catch(e => setErr(friendlyError(e)));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div>
        <h1 style={{ ...S.h1, fontSize: 21 }}>Approvals</h1>
        <p style={{ margin: "4px 0 0", fontSize: 14.5, color: T.faint }}>
          Nothing here goes out without your OK.
        </p>
      </div>

      {notice && <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Notice>}
      {err && <Notice tone="danger" onRetry={load}>{err}</Notice>}

      {items && items.length === 0 && !err && (
        <EmptyState title="Nothing waiting on you right now."
          hint="When the team needs your OK to send something, it shows up here." />
      )}

      {(items ?? []).map(card => (
        <ApprovalCard key={`${card.decisionId}:${card.actionId}`} card={card} role={props.role}
          onOpenWork={props.onOpenWork}
          onDone={n => { setNotice(n); load(); }} />
      ))}

      {!items && !err && <EmptyState title="Loading…" />}
    </div>
  );
}
