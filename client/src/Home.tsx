/** Home — greeting, one prominent request input, today's work, attention, outcomes. */
import { useEffect, useState } from "react";
import { api } from "./api";
import type { AttentionItem, ChiefSummary, WorkItem } from "./api";
import { ActivityRow, EmptyState, Icon, Notice, S, Section, StatusChip, T, agentName, friendlyError } from "./ui";

const OPEN_STATUSES = new Set(["ready", "working", "waiting_approval", "waiting_info"]);
const DONE_KINDS = new Set(["work_completed", "message_sent", "draft_created", "approval_decision", "lead_routed", "followup_scheduled"]);

function statusSentence(c: ChiefSummary["counts"]): string {
  const parts: string[] = [];
  parts.push(c.open === 0 ? "All quiet." : c.open === 1 ? "1 job in motion." : `${c.open} jobs in motion.`);
  if (c.waitingApproval > 0) parts.push(c.waitingApproval === 1 ? "1 thing needs your OK." : `${c.waitingApproval} things need your OK.`);
  if (c.failed > 0) parts.push(c.failed === 1 ? "1 didn't finish." : `${c.failed} didn't finish.`);
  if (c.completedToday > 0 && c.open === 0) parts.push(c.completedToday === 1 ? "1 finished today." : `${c.completedToday} finished today.`);
  return parts.join(" ");
}

export default function Home(props: {
  companyName: string;
  mode: string;
  onAsk: (text: string) => void;
  onOpenWork: (id: string) => void;
  onGoApprovals: () => void;
  onPending: (n: number) => void;
}) {
  const [summary, setSummary] = useState<ChiefSummary | null>(null);
  const [items, setItems] = useState<WorkItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState("");
  const { onPending } = props;

  const load = () => {
    setErr(null);
    Promise.all([api.chiefSummary(), api.work()])
      .then(([s, w]) => {
        setSummary(s);
        setItems(w.items);
        onPending(s.counts.waitingApproval);
      })
      .catch(e => setErr(friendlyError(e)));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText("");
    props.onAsk(t);
  };

  const openItems = (items ?? []).filter(i => OPEN_STATUSES.has(i.status))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const recentDone = (summary?.recent ?? []).filter(r => DONE_KINDS.has(r.kind)).slice(0, 5);

  const attentionTarget = (a: AttentionItem) => {
    if (a.kind === "approval") return () => props.onGoApprovals();
    if (a.workItemId) { const id = a.workItemId; return () => props.onOpenWork(id); }
    return null;
  };

  return (
    <div style={{ display: "grid", gap: 22 }}>
      {/* greeting + status */}
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <h1 style={S.h1}>{summary?.greeting ?? `Welcome back${props.companyName ? `, ${props.companyName}` : ""}`}</h1>
          {props.mode === "mock" && (
            <span style={{
              fontSize: 12.5, fontWeight: 600, color: T.amberText, background: T.amberSoft,
              border: `1px solid ${T.amberLine}`, borderRadius: 999, padding: "3px 10px",
            }}>Demo data</span>
          )}
        </div>
        <p style={{ margin: "6px 0 0", fontSize: 16, color: T.sub }}>
          {summary ? statusSentence(summary.counts) : err ? "" : "Checking in with the team…"}
        </p>
      </div>

      {err && <Notice tone="danger" onRetry={load}>{err}</Notice>}

      {/* the one prominent input */}
      <form onSubmit={submit} style={{ ...S.card, display: "grid", gap: 12, borderColor: T.accentLine }}>
        <label htmlFor="ask" style={{ fontSize: 17, fontWeight: 700, color: T.text }}>
          What needs to get done?
        </label>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <input id="ask" style={{ ...S.input, flex: "1 1 260px", fontSize: 16 }} value={text}
            placeholder="e.g. Follow up with every estimate open three days"
            onChange={e => setText(e.target.value)} />
          <button type="submit" className="tw-btnp" style={{ ...S.btnPrimary, display: "flex", alignItems: "center", gap: 8 }} disabled={!text.trim()}>
            <Icon name="send" size={16} /> Send
          </button>
        </div>
        {(summary?.suggestions.length ?? 0) > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {summary!.suggestions.map(s => (
              <button key={s.label} type="button" className="tw-chipbtn" onClick={() => props.onAsk(s.request)}
                style={{
                  background: T.surface, border: `1px solid ${T.line}`, borderRadius: 999,
                  padding: "9px 15px", fontSize: 14, color: T.sub, cursor: "pointer", minHeight: 44, fontFamily: "inherit",
                }}>
                {s.label}
              </button>
            ))}
          </div>
        )}
      </form>

      {/* needs your attention */}
      <Section title="Needs your attention">
        {summary && summary.attention.length === 0 && (
          <EmptyState title="Nothing waiting on you right now." />
        )}
        {summary && summary.attention.length > 0 && (
          <div style={{ ...S.card, padding: 6, display: "grid" }}>
            {summary.attention.map((a, i) => {
              const go = attentionTarget(a);
              const row = (
                <div style={{ display: "flex", gap: 12, alignItems: "center", width: "100%" }}>
                  <span aria-hidden="true" style={{
                    width: 34, height: 34, borderRadius: 999, flexShrink: 0,
                    background: a.kind === "approval" ? T.amberSoft : T.dangerSoft,
                    color: a.kind === "approval" ? T.amberText : T.danger,
                    display: "flex", alignItems: "center", justifyContent: "center",
                  }}>
                    <Icon name={a.kind === "approval" ? "approvals" : "alert"} size={17} />
                  </span>
                  <span style={{ flex: 1, fontSize: 15, color: T.text, textAlign: "left", lineHeight: 1.4 }}>{a.summary}</span>
                  {go && <Icon name="arrow" size={16} />}
                </div>
              );
              return go ? (
                <button key={i} type="button" className="tw-hover" onClick={go}
                  style={{ background: "transparent", border: "none", borderRadius: 10, padding: "11px 10px", cursor: "pointer", font: "inherit", color: T.sub, minHeight: 48, width: "100%" }}>
                  {row}
                </button>
              ) : (
                <div key={i} style={{ padding: "11px 10px" }}>{row}</div>
              );
            })}
          </div>
        )}
        {!summary && !err && <EmptyState title="Loading…" />}
      </Section>

      {/* today's work */}
      <Section title="Today">
        {items && openItems.length === 0 && (
          <EmptyState title="No work in motion." hint="Tell the Chief what needs to get done and it starts here." />
        )}
        {openItems.length > 0 && (
          <div style={{ ...S.card, padding: 6, display: "grid" }}>
            {openItems.map(w => (
              <button key={w.workItemId} type="button" className="tw-hover" onClick={() => props.onOpenWork(w.workItemId)}
                style={{ background: "transparent", border: "none", borderRadius: 10, padding: "11px 10px", cursor: "pointer", font: "inherit", color: "inherit", textAlign: "left", minHeight: 48, width: "100%" }}>
                <span style={{ display: "flex", gap: 12, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
                  <span style={{ flex: "1 1 220px", minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: 15, fontWeight: 600, color: T.text, lineHeight: 1.4 }}>{w.objective}</span>
                    <span style={{ display: "block", fontSize: 13, color: T.faint, marginTop: 2 }}>
                      handled by {agentName(w.assignedAgent)}{w.customerName ? ` · ${w.customerName}` : ""}
                    </span>
                  </span>
                  <StatusChip status={w.status} />
                </span>
              </button>
            ))}
          </div>
        )}
        {!items && !err && <EmptyState title="Loading…" />}
      </Section>

      {/* recently completed */}
      <Section title="Recently completed">
        {summary && recentDone.length === 0 && (
          <EmptyState title="Nothing finished yet." hint="Completed work shows up here with the outcome." />
        )}
        {recentDone.length > 0 && (
          <div style={{ ...S.card, padding: 6, display: "grid" }}>
            {recentDone.map((r, i) => (
              <ActivityRow key={`${r.at}-${i}`} e={r} onOpenWork={props.onOpenWork} />
            ))}
          </div>
        )}
      </Section>

      {summary && (
        <p style={{ margin: 0, fontSize: 13, color: T.faint, textAlign: "center" }}>
          Nothing goes out to a customer without passing your rules.
        </p>
      )}
    </div>
  );
}
