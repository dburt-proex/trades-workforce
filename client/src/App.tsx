/**
 * Your Operations Chief — the owner-facing product.
 * Four areas (Home, Chat, Approvals, Activity) + settings and first-run setup.
 * One entity to talk to: the Chief of Operations. Plain language everywhere;
 * governance runs underneath, never in the way.
 */
import { useEffect, useState } from "react";
import { api } from "./api";
import type { RoleName, TenantSettings } from "./api";
import { CSS, Icon, S, T, friendlyError } from "./ui";
import Home from "./Home";
import Chat from "./Chat";
import type { ChatMsg } from "./Chat";
import Approvals from "./Approvals";
import ActivityView from "./ActivityView";
import WorkDetail from "./WorkDetail";
import Onboarding from "./Onboarding";
import SettingsView from "./SettingsView";

type Tab = "home" | "chat" | "approvals" | "activity";
type Overlay = { kind: "work"; id: string } | { kind: "settings" } | null;

const TABS: Array<{ id: Tab; label: string; icon: string }> = [
  { id: "home", label: "Home", icon: "home" },
  { id: "chat", label: "Chat", icon: "chat" },
  { id: "approvals", label: "Approvals", icon: "approvals" },
  { id: "activity", label: "Activity", icon: "activity" },
];

export default function App() {
  const [bootState, setBootState] = useState<"loading" | "error" | "ready">("loading");
  const [bootErr, setBootErr] = useState<string>("");
  const [mode, setMode] = useState<string>("");           // "mock" | "live" | "offline"
  const [serverReady, setServerReady] = useState(true);
  const [settings, setSettings] = useState<TenantSettings | null>(null);
  const [role, setRole] = useState<RoleName>("operator");

  const [tab, setTab] = useState<Tab>("home");
  const [overlay, setOverlay] = useState<Overlay>(null);

  const [chatLog, setChatLog] = useState<ChatMsg[]>([]);
  const [chiefBusy, setChiefBusy] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);

  const boot = () => {
    setBootState("loading");
    setBootErr("");
    api.health().then(h => setMode(h.ok ? h.mode : "offline")).catch(() => setMode("offline"));
    api.ready().then(r => setServerReady(r.ready !== false)).catch(() => setServerReady(true));
    api.chiefSummary().then(s => setPendingCount(s.counts.waitingApproval)).catch(() => {});
    api.getSettings()
      .then(s => { setSettings(s); setBootState("ready"); })
      .catch(e => { setBootErr(friendlyError(e)); setBootState("error"); });
  };
  useEffect(boot, []); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshPending = () => {
    api.approvals().then(r => setPendingCount(r.items.length)).catch(() => {});
  };

  const goTab = (t: Tab) => { setTab(t); setOverlay(null); };
  const openWork = (id: string) => setOverlay({ kind: "work", id });

  const sendToChief = (text: string) => {
    goTab("chat");
    setChatLog(l => [...l, { who: "you", text }]);
    setChiefBusy(true);
    api.chiefMessage(text)
      .then(r => {
        setChatLog(l => [...l, { who: "chief", reply: r.reply, workItems: r.workItems }]);
        setPendingCount(r.pendingApprovals);
      })
      .catch(e => {
        setChatLog(l => [...l, { who: "chief", error: friendlyError(e), retryText: text }]);
      })
      .finally(() => setChiefBusy(false));
  };

  // ── boot screens ──────────────────────────────────────────────────────────
  if (bootState === "loading") {
    return (
      <>
        <style>{CSS}</style>
        <main style={{ minHeight: "80vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <p role="status" style={{ fontSize: 16, color: T.sub }}>Getting things ready…</p>
        </main>
      </>
    );
  }

  if (bootState === "error" || !settings) {
    return (
      <>
        <style>{CSS}</style>
        <main style={{ minHeight: "80vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <div style={{ ...S.card, maxWidth: 440, display: "grid", gap: 12, textAlign: "center" }}>
            <h1 style={{ ...S.h1, fontSize: 20 }}>Can't reach your team right now</h1>
            <p style={{ margin: 0, fontSize: 15, color: T.sub, lineHeight: 1.55 }}>
              {bootErr || "The server didn't answer. Check that it's running, then try again."}
            </p>
            <button type="button" className="tw-btnp" style={{ ...S.btnPrimary, justifySelf: "center" }} onClick={boot}>
              Try again
            </button>
          </div>
        </main>
      </>
    );
  }

  // ── first run: onboarding before anything else ────────────────────────────
  if (!settings.onboardingComplete) {
    return (
      <>
        <style>{CSS}</style>
        <Onboarding initial={settings}
          onDone={saved => { setSettings(saved); refreshPending(); }} />
      </>
    );
  }

  const company = settings.profile.businessName || "Your team";
  const approvalsLabel = pendingCount > 0
    ? `Approvals, ${pendingCount} waiting for you`
    : "Approvals";

  const topNavBtn = (active: boolean): React.CSSProperties => ({
    background: active ? T.accentSoft : "transparent",
    color: active ? T.accentDark : T.sub,
    border: `1px solid ${active ? T.accentLine : "transparent"}`,
    borderRadius: 999, padding: "9px 16px", fontSize: 14.5, fontWeight: 600,
    cursor: "pointer", minHeight: 44, display: "flex", alignItems: "center", gap: 8,
    fontFamily: "inherit",
  });

  const badge = pendingCount > 0 && (
    <span aria-hidden="true" style={{
      background: T.amberText, color: "#FFFFFF", borderRadius: 999,
      fontSize: 12, fontWeight: 700, padding: "1px 7px", lineHeight: 1.5,
    }}>{pendingCount}</span>
  );

  return (
    <>
      <style>{CSS}</style>
      <a href="#main" className="tw-skip">Skip to content</a>

      <header style={{ background: T.surface, borderBottom: `1px solid ${T.line}`, position: "sticky", top: 0, zIndex: 40 }}>
        <div style={{ maxWidth: 860, margin: "0 auto", padding: "0 16px", display: "flex", alignItems: "center", gap: 12, minHeight: 62 }}>
          <span style={{
            fontWeight: 700, fontSize: 16, color: T.text, whiteSpace: "nowrap",
            overflow: "hidden", textOverflow: "ellipsis", flexShrink: 1,
          }}>{company}</span>

          <nav className="tw-topnav" aria-label="Main" style={{ display: "flex", gap: 4, marginLeft: "auto" }}>
            {TABS.map(t => {
              const active = tab === t.id && overlay === null;
              return (
                <button key={t.id} type="button" onClick={() => goTab(t.id)}
                  aria-current={active ? "page" : undefined}
                  aria-label={t.id === "approvals" ? approvalsLabel : undefined}
                  style={topNavBtn(active)}>
                  {t.label}
                  {t.id === "approvals" && badge}
                </button>
              );
            })}
          </nav>

          <button type="button" className="tw-hover" onClick={() => setOverlay({ kind: "settings" })}
            aria-label="Settings" title="Settings"
            style={{
              background: "transparent", border: `1px solid ${T.line}`, borderRadius: 10,
              width: 44, height: 44, display: "flex", alignItems: "center", justifyContent: "center",
              cursor: "pointer", color: T.sub, marginLeft: 4, flexShrink: 0,
            }}>
            <Icon name="gear" size={19} />
          </button>
        </div>
      </header>

      {(mode === "offline" || !serverReady) && (
        <div role="status" style={{ background: T.amberSoft, borderBottom: `1px solid ${T.amberLine}` }}>
          <div style={{ maxWidth: 860, margin: "0 auto", padding: "10px 16px", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontSize: 14, color: T.amberText, flex: "1 1 auto" }}>
              {mode === "offline"
                ? "Can't reach the server right now — some things may not load."
                : "The server is still getting ready — give it a moment."}
            </span>
            <button type="button" className="tw-btns" style={{ ...S.btnSecondary, padding: "7px 14px", minHeight: 38 }} onClick={boot}>
              Retry
            </button>
          </div>
        </div>
      )}

      <main id="main" className="tw-main" style={S.page}>
        {overlay?.kind === "work" ? (
          <WorkDetail id={overlay.id} role={role}
            onBack={() => setOverlay(null)}
            onPendingRefresh={refreshPending} />
        ) : overlay?.kind === "settings" ? (
          <SettingsView settings={settings} role={role} onRole={setRole}
            onSaved={setSettings} onBack={() => setOverlay(null)} />
        ) : tab === "home" ? (
          <Home companyName={company} mode={mode}
            onAsk={sendToChief} onOpenWork={openWork}
            onGoApprovals={() => goTab("approvals")} onPending={setPendingCount} />
        ) : tab === "chat" ? (
          <Chat log={chatLog} busy={chiefBusy} pending={pendingCount}
            onSend={sendToChief} onOpenWork={openWork}
            onGoApprovals={() => goTab("approvals")} />
        ) : tab === "approvals" ? (
          <Approvals role={role} onOpenWork={openWork} onCount={setPendingCount} />
        ) : (
          <ActivityView onOpenWork={openWork} />
        )}
      </main>

      <nav className="tw-bottomnav" aria-label="Main">
        {TABS.map(t => {
          const active = tab === t.id && overlay === null;
          return (
            <button key={t.id} type="button" onClick={() => goTab(t.id)}
              aria-current={active ? "page" : undefined}
              aria-label={t.id === "approvals" ? approvalsLabel : t.label}
              style={{
                flex: 1, background: "transparent", border: "none", cursor: "pointer",
                display: "flex", flexDirection: "column", alignItems: "center", gap: 3,
                padding: "7px 4px", minHeight: 54, color: active ? T.accentDark : T.faint,
                fontFamily: "inherit", position: "relative",
              }}>
              <span style={{ position: "relative" }}>
                <Icon name={t.icon} size={21} />
                {t.id === "approvals" && pendingCount > 0 && (
                  <span aria-hidden="true" style={{
                    position: "absolute", top: -5, right: -12, background: T.amberText,
                    color: "#FFFFFF", borderRadius: 999, fontSize: 10.5, fontWeight: 700,
                    padding: "0 5px", lineHeight: 1.6, minWidth: 16, textAlign: "center",
                  }}>{pendingCount}</span>
                )}
              </span>
              <span style={{ fontSize: 11.5, fontWeight: 600 }}>{t.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
