/** Chat — the conversational thread with the Chief of Operations. */
import { useEffect, useRef, useState } from "react";
import type { ChiefReply, WorkItem } from "./api";
import { Icon, S, T, WorkItemCard } from "./ui";

export type ChatMsg =
  | { who: "you"; text: string }
  | { who: "chief"; reply: ChiefReply; workItems: WorkItem[] }
  | { who: "chief"; error: string; retryText: string };

const EXAMPLES = [
  "Follow up with every estimate open three days",
  "Handle the missed calls from this morning",
  "Send review requests for jobs completed today",
];

function ReplyBlock({ label, value }: { label: string; value: string | string[] }) {
  const list = Array.isArray(value) ? value.filter(v => v.trim() !== "") : [];
  const text = Array.isArray(value) ? "" : value.trim();
  if (Array.isArray(value) ? list.length === 0 : text === "") return null;
  return (
    <div style={{ display: "grid", gap: 3 }}>
      <span style={{ fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.8, color: T.faint }}>
        {label}
      </span>
      {Array.isArray(value) ? (
        <ul style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 3 }}>
          {list.map((v, i) => <li key={i} style={{ fontSize: 15, color: T.text, lineHeight: 1.5 }}>{v}</li>)}
        </ul>
      ) : (
        <span style={{ fontSize: 15, color: T.text, lineHeight: 1.5 }}>{text}</span>
      )}
    </div>
  );
}

export default function Chat(props: {
  log: ChatMsg[];
  busy: boolean;
  pending: number;
  onSend: (text: string) => void;
  onOpenWork: (id: string) => void;
  onGoApprovals: () => void;
}) {
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [props.log.length, props.busy]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || props.busy) return;
    setText("");
    props.onSend(t);
  };

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <h1 style={{ ...S.h1, fontSize: 21 }}>Chief of Operations</h1>

      {props.log.length === 0 && (
        <div style={{ ...S.card, display: "grid", gap: 12 }}>
          <p style={{ margin: 0, fontSize: 15.5, color: T.text, lineHeight: 1.55 }}>
            Tell me what needs to get done. I hand each piece to the right specialist,
            and anything that needs your OK comes back to you before it goes out.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {EXAMPLES.map(ex => (
              <button key={ex} type="button" className="tw-chipbtn" onClick={() => props.onSend(ex)}
                style={{
                  background: T.surface, border: `1px solid ${T.line}`, borderRadius: 999,
                  padding: "9px 15px", fontSize: 14, color: T.sub, cursor: "pointer", minHeight: 44, fontFamily: "inherit",
                }}>
                {ex}
              </button>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: "grid", gap: 12 }}>
        {props.log.map((m, i) => {
          if (m.who === "you") {
            return (
              <div key={i} style={{ justifySelf: "end", maxWidth: "85%" }}>
                <div style={{
                  background: T.accentSoft, border: `1px solid ${T.accentLine}`, color: T.text,
                  borderRadius: "14px 14px 4px 14px", padding: "11px 14px", fontSize: 15.5, lineHeight: 1.5,
                }}>
                  {m.text}
                </div>
              </div>
            );
          }
          if ("error" in m) {
            return (
              <div key={i} style={{ justifySelf: "start", maxWidth: "92%", display: "grid", gap: 8 }}>
                <div style={{
                  background: T.dangerSoft, border: `1px solid ${T.dangerLine}`, color: T.danger,
                  borderRadius: "14px 14px 14px 4px", padding: "11px 14px", fontSize: 15, lineHeight: 1.5,
                }}>
                  {m.error}
                </div>
                <button type="button" className="tw-btns" style={{ ...S.btnSecondary, justifySelf: "start", padding: "8px 14px", minHeight: 40 }}
                  onClick={() => props.onSend(m.retryText)}>
                  Try again
                </button>
              </div>
            );
          }
          const r = m.reply;
          return (
            <div key={i} style={{ justifySelf: "start", width: "100%", display: "grid", gap: 10 }}>
              <div style={{ ...S.card, borderRadius: "14px 14px 14px 4px", display: "grid", gap: 12, padding: 16 }}>
                <ReplyBlock label="What I understood" value={r.understood} />
                <ReplyBlock label="What I'm doing" value={r.doing} />
                <ReplyBlock label="Done" value={r.completed} />
                <ReplyBlock label="Needs your OK" value={r.needsApproval} />
                <ReplyBlock label="Couldn't do" value={r.couldNot} />
                <ReplyBlock label="Next step" value={r.nextStep} />
                {r.needsApproval.length > 0 && (
                  <button type="button" className="tw-btnp" onClick={props.onGoApprovals}
                    style={{ ...S.btnPrimary, justifySelf: "start", display: "flex", alignItems: "center", gap: 8, padding: "9px 16px", minHeight: 42 }}>
                    Review and approve <Icon name="arrow" size={15} />
                  </button>
                )}
              </div>
              {m.workItems.length > 0 && (
                <div style={{ display: "grid", gap: 8 }}>
                  {m.workItems.map(w => (
                    <WorkItemCard key={w.workItemId} item={w} onOpen={props.onOpenWork} />
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {props.busy && (
          <p role="status" style={{ margin: 0, fontSize: 14.5, color: T.faint, justifySelf: "start" }}>
            Working on it…
          </p>
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={submit} className="tw-composer">
        <div style={{ display: "flex", gap: 10 }}>
          <label htmlFor="chat-input" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}>
            Message the Chief of Operations
          </label>
          <input id="chat-input" style={{ ...S.input, flex: 1, fontSize: 16 }} value={text}
            placeholder="What needs to get done?"
            onChange={e => setText(e.target.value)} />
          <button type="submit" className="tw-btnp" style={{ ...S.btnPrimary, display: "flex", alignItems: "center", gap: 8 }}
            disabled={!text.trim() || props.busy}>
            <Icon name="send" size={16} /> Send
          </button>
        </div>
        {props.pending > 0 && (
          <button type="button" className="tw-navbtn" onClick={props.onGoApprovals}
            style={{ ...S.btnGhost, marginTop: 4, padding: "6px 4px", minHeight: 36, fontSize: 13.5, color: T.amberText }}>
            {props.pending === 1 ? "1 item is waiting for your OK" : `${props.pending} items are waiting for your OK`}
          </button>
        )}
      </form>
    </div>
  );
}
