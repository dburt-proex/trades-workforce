/** Activity — reverse-chronological feed of what the team has done. */
import { useEffect, useState } from "react";
import { api } from "./api";
import type { ActivityEntry } from "./api";
import { ActivityRow, EmptyState, Notice, S, T, dayLabel, friendlyError } from "./ui";

export default function ActivityView(props: { onOpenWork: (id: string) => void }) {
  const [items, setItems] = useState<ActivityEntry[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = () => {
    setErr(null);
    api.activity()
      .then(r => setItems([...r.items].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))))
      .catch(e => setErr(friendlyError(e)));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps

  // group by day, preserving order
  const groups: Array<{ label: string; rows: ActivityEntry[] }> = [];
  for (const e of items ?? []) {
    const label = dayLabel(e.at);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.rows.push(e);
    else groups.push({ label, rows: [e] });
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div>
        <h1 style={{ ...S.h1, fontSize: 21 }}>Activity</h1>
        <p style={{ margin: "4px 0 0", fontSize: 14.5, color: T.faint }}>
          Everything the team has done, newest first.
        </p>
      </div>

      {err && <Notice tone="danger" onRetry={load}>{err}</Notice>}

      {items && items.length === 0 && !err && (
        <EmptyState title="No activity yet."
          hint="Work the team completes — messages, drafts, records — shows up here." />
      )}

      {groups.map(g => (
        <section key={g.label} style={{ display: "grid", gap: 6 }}>
          <h2 style={S.h2}>{g.label}</h2>
          <div style={{ ...S.card, padding: 6, display: "grid" }}>
            {g.rows.map((e, i) => (
              <ActivityRow key={`${e.at}-${i}`} e={e} onOpenWork={props.onOpenWork} />
            ))}
          </div>
        </section>
      ))}

      {!items && !err && <EmptyState title="Loading…" />}
    </div>
  );
}
