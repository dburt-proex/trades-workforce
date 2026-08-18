/** Work item detail — objective, timeline, its approvals, and a Stop control. */
import { useEffect, useState } from "react";
import { api } from "./api";
import type { RoleName, WorkItemDetail } from "./api";
import { ApprovalCard } from "./Approvals";
import type { DecisionNotice } from "./Approvals";
import {
  ActivityRow, EmptyState, Icon, Notice, S, Section, StatusChip, T,
  agentName, friendlyError,
} from "./ui";

const STOPPABLE = new Set(["ready", "working", "waiting_approval", "waiting_info"]);

export default function WorkDetail(props: {
  id: string;
  role: RoleName;
  onBack: () => void;
  onPendingRefresh: () => void;
}) {
  const [detail, setDetail] = useState<WorkItemDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<DecisionNotice | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [busy, setBusy] = useState(false);
  const { id, onPendingRefresh } = props;

  const load = () => {
    setErr(null);
    api.workItem(id)
      .then(setDetail)
      .catch(e => setErr(friendlyError(e)));
  };
  useEffect(load, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const stop = async () => {
    setBusy(true); setErr(null);
    try {
      await api.stopWork(id);
      setNotice({ tone: "info", text: "Stopped. Nothing more will happen on this." });
      setConfirmStop(false);
      load();
      onPendingRefresh();
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  const item = detail?.item;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <button type="button" className="tw-navbtn" onClick={props.onBack}
        style={{ ...S.btnGhost, justifySelf: "start", display: "flex", alignItems: "center", gap: 8, padding: "8px 10px 8px 4px" }}>
        <Icon name="back" size={17} /> Back
      </button>

      {err && <Notice tone="danger" onRetry={load}>{err}</Notice>}
      {notice && <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Notice>}
      {!detail && !err && <EmptyState title="Loading…" />}

      {item && (
        <>
          <div style={{ ...S.card, display: "grid", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
              <h1 style={{ ...S.h1, fontSize: 20, lineHeight: 1.35, flex: "1 1 260px" }}>{item.objective}</h1>
              <StatusChip status={item.status} />
            </div>
            <p style={{ margin: 0, fontSize: 14, color: T.faint }}>
              handled by {agentName(item.assignedAgent)}, coordinated by the Chief of Operations
              {item.customerName ? ` · ${item.customerName}` : ""}
              {item.jobId ? ` · job ${item.jobId}` : ""}
            </p>
            {item.nextAction && (
              <p style={{ margin: 0, fontSize: 15, color: T.sub }}><strong>Next:</strong> {item.nextAction}</p>
            )}
            {item.status === "completed" && item.outcome && (
              <Notice tone="good">{item.outcome}</Notice>
            )}
            {item.failureReason && (item.status === "failed" || item.status === "stopped") && (
              <Notice tone={item.status === "failed" ? "danger" : "info"}>{item.failureReason}</Notice>
            )}
            {item.attentionRequired && (
              <p style={{ margin: 0, display: "flex", alignItems: "center", gap: 7, fontSize: 14.5, fontWeight: 600, color: T.amberText }}>
                <Icon name="alert" size={16} /> This one needs you.
              </p>
            )}

            {STOPPABLE.has(item.status) && !confirmStop && (
              <button type="button" className="tw-btnd" style={{ ...S.btnDanger, justifySelf: "start" }}
                disabled={busy} onClick={() => setConfirmStop(true)}>
                <span style={{ display: "flex", alignItems: "center", gap: 7 }}><Icon name="stop" size={15} /> Stop this work</span>
              </button>
            )}
            {confirmStop && (
              <div style={{ display: "grid", gap: 10, background: T.dangerSoft, border: `1px solid ${T.dangerLine}`, borderRadius: 10, padding: 14 }}>
                <p style={{ margin: 0, fontSize: 15, color: T.text }}>
                  Stop this work? Anything not already sent stays unsent.
                </p>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <button type="button" className="tw-btnd" style={S.btnDanger} disabled={busy} onClick={stop}>
                    {busy ? "Stopping…" : "Yes, stop it"}
                  </button>
                  <button type="button" className="tw-btns" style={S.btnSecondary} disabled={busy} onClick={() => setConfirmStop(false)}>
                    Keep going
                  </button>
                </div>
              </div>
            )}
          </div>

          {detail!.approvals.length > 0 && (
            <Section title="Waiting for your OK">
              {detail!.approvals.map(card => (
                <ApprovalCard key={`${card.decisionId}:${card.actionId}`} card={card} role={props.role}
                  onDone={n => { setNotice(n); load(); onPendingRefresh(); }} />
              ))}
            </Section>
          )}

          <Section title="What's happened">
            {detail!.activity.length === 0 ? (
              <EmptyState title="Nothing yet." hint="Steps on this work will appear here as they happen." />
            ) : (
              <div style={{ ...S.card, padding: 6, display: "grid" }}>
                {[...detail!.activity]
                  .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
                  .map((e, i) => <ActivityRow key={`${e.at}-${i}`} e={e} />)}
              </div>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
