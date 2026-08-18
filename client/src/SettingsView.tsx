/** Settings — the same choices as setup, editable any time, plus Advanced. */
import { useState } from "react";
import { api } from "./api";
import type { BusinessProfile, RoleName, TenantSettings } from "./api";
import {
  AUTOMATION_QUESTIONS, Icon, LInput, NumInput, Notice, RadioGroup, S,
  SelectInput, T, TONE_OPTIONS, TRADE_OPTIONS, ToggleRow, cleanSettings,
  friendlyError, reviewDelayOptions, validateSettings,
} from "./ui";

const ROLE_OPTIONS: Array<{ value: RoleName; label: string; note: string }> = [
  { value: "operator", label: "Operator", note: "Runs the day — assigns work and sees results." },
  { value: "approver", label: "Approver", note: "Also signs off on messages that need an OK." },
  { value: "admin", label: "Administrator", note: "Full setup access, plus technical details on approvals." },
  { value: "auditor", label: "Auditor", note: "Read-only oversight, plus technical details on approvals." },
];

export default function SettingsView(props: {
  settings: TenantSettings;
  role: RoleName;
  onRole: (r: RoleName) => void;
  onSaved: (s: TenantSettings) => void;
  onBack: () => void;
}) {
  const [s, setS] = useState<TenantSettings>(props.settings);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "good" | "danger"; text: string } | null>(null);

  const setProfile = (patch: Partial<BusinessProfile>) =>
    setS(prev => ({ ...prev, profile: { ...prev.profile, ...patch } }));
  const optional = (v: string) => (v === "" ? null : v);

  const save = async () => {
    const cleaned = cleanSettings(s);
    const all = validateSettings(cleaned);
    setErrs(all);
    if (Object.keys(all).length > 0) {
      setNotice({ tone: "danger", text: "A couple of fields need attention before saving." });
      return;
    }
    setBusy(true); setNotice(null);
    try {
      const saved = await api.putSettings({ ...cleaned, onboardingComplete: true });
      setS(saved);
      props.onSaved(saved);
      setNotice({ tone: "good", text: "Saved." });
    } catch (e) {
      setNotice({ tone: "danger", text: friendlyError(e) });
    } finally {
      setBusy(false);
    }
  };

  const p = s.profile;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <button type="button" className="tw-navbtn" onClick={props.onBack}
        style={{ ...S.btnGhost, justifySelf: "start", display: "flex", alignItems: "center", gap: 8, padding: "8px 10px 8px 4px" }}>
        <Icon name="back" size={17} /> Back
      </button>

      <h1 style={{ ...S.h1, fontSize: 21 }}>Settings</h1>

      {notice && <Notice tone={notice.tone} onDismiss={() => setNotice(null)}>{notice.text}</Notice>}

      <section style={{ ...S.card, display: "grid", gap: 16 }} aria-label="Company">
        <h2 style={S.h2}>Company</h2>
        <LInput id="st-name" label="Company name" value={p.businessName}
          onChange={v => setProfile({ businessName: v })} error={errs.businessName} />
        <SelectInput id="st-trade" label="Trade" value={s.trade || "general"}
          options={TRADE_OPTIONS.some(o => o.value === s.trade) ? TRADE_OPTIONS : [...TRADE_OPTIONS, { value: s.trade, label: s.trade }]}
          onChange={v => setS(prev => ({ ...prev, trade: v }))} />
        <LInput id="st-services" label="Services you offer" textarea rows={3} value={p.services}
          onChange={v => setProfile({ services: v })} error={errs.services}
          help="The team only talks about services you list here." />
        <LInput id="st-area" label="Service area" value={p.serviceArea}
          onChange={v => setProfile({ serviceArea: v })} error={errs.serviceArea} />
      </section>

      <section style={{ ...S.card, display: "grid", gap: 16 }} aria-label="Hours and emergencies">
        <h2 style={S.h2}>Hours & emergencies</h2>
        <LInput id="st-hours" label="Business hours" value={p.hours}
          onChange={v => setProfile({ hours: v })} error={errs.hours} />
        <LInput id="st-emergency" label="Emergency line (optional)" type="tel" value={p.emergencyLine ?? ""}
          onChange={v => setProfile({ emergencyLine: optional(v) })}
          help="Emergencies are pointed here right away and flagged to a person." />
        <LInput id="st-escalation" label="Who should urgent things go to? (optional)" value={p.escalationContacts ?? ""}
          onChange={v => setProfile({ escalationContacts: optional(v) })} />
      </section>

      <section style={{ ...S.card, display: "grid", gap: 16 }} aria-label="Leads and pricing">
        <h2 style={S.h2}>Leads & pricing</h2>
        <LInput id="st-pricing" label="Before quoting or booking, the team should know…" textarea rows={3}
          value={p.pricingPolicies} onChange={v => setProfile({ pricingPolicies: v })}
          error={errs.pricingPolicies}
          help="Service call fee, minimums, what makes a lead worth a same-day call." />
        <NumInput id="st-followup" label="Follow up on open estimates after how many days?"
          value={s.followUpDays} min={1} max={30}
          onChange={n => setS(prev => ({ ...prev, followUpDays: n }))} />
      </section>

      <section style={{ ...S.card, display: "grid", gap: 16 }} aria-label="Talking to customers">
        <h2 style={S.h2}>Talking to customers</h2>
        <RadioGroup legend="How should the team sound?" name="st-tone" value={s.tone}
          options={TONE_OPTIONS} onChange={v => setS(prev => ({ ...prev, tone: v as TenantSettings["tone"] }))} />
        <SelectInput id="st-review-delay" label="When should review requests go out?"
          value={String(s.reviewRequestDelayHours)} options={reviewDelayOptions(s.reviewRequestDelayHours)}
          onChange={v => setS(prev => ({ ...prev, reviewRequestDelayHours: parseInt(v, 10) || 0 }))} />
        <LInput id="st-review-url" label="Where should customers leave reviews? (optional)"
          value={p.reviewUrl ?? ""} onChange={v => setProfile({ reviewUrl: optional(v) })}
          placeholder="https://…" error={errs.reviewUrl} />
        <NumInput id="st-freq" label="At most how many texts to one customer per week?"
          value={s.smsFrequencyPerWeek} min={1} max={14}
          onChange={n => setS(prev => ({ ...prev, smsFrequencyPerWeek: n }))} />
        <div>
          <span style={S.label}>Quiet hours — no automatic texts between</span>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <label htmlFor="st-quiet-start" style={{ fontSize: 14, color: T.sub }}>From</label>
            <input id="st-quiet-start" type="time" style={{ ...S.input, width: 130 }} value={s.quietHours.start}
              onChange={e => setS(prev => ({ ...prev, quietHours: { ...prev.quietHours, start: e.target.value } }))} />
            <label htmlFor="st-quiet-end" style={{ fontSize: 14, color: T.sub }}>until</label>
            <input id="st-quiet-end" type="time" style={{ ...S.input, width: 130 }} value={s.quietHours.end}
              onChange={e => setS(prev => ({ ...prev, quietHours: { ...prev.quietHours, end: e.target.value } }))} />
          </div>
        </div>
      </section>

      <section style={{ ...S.card, display: "grid", gap: 8 }} aria-label="What runs automatically">
        <h2 style={S.h2}>What runs automatically</h2>
        <p style={{ margin: 0, fontSize: 14, color: T.faint }}>
          Everything not covered here always waits for your OK.
        </p>
        <div>
          {AUTOMATION_QUESTIONS.map(a => (
            <ToggleRow key={a.key} id={`st-auto-${a.key}`} question={a.q} note={a.note}
              checked={s.automation[a.key]}
              onChange={b => setS(prev => ({ ...prev, automation: { ...prev.automation, [a.key]: b } }))} />
          ))}
        </div>
      </section>

      <section style={{ ...S.card, display: "grid", gap: 16 }} aria-label="More details">
        <h2 style={S.h2}>More details (optional)</h2>
        <LInput id="st-warranty" label="Warranty policy" value={p.warrantyPolicy ?? ""}
          onChange={v => setProfile({ warrantyPolicy: optional(v) })} />
        <LInput id="st-refund" label="Refund policy" value={p.refundPolicy ?? ""}
          onChange={v => setProfile({ refundPolicy: optional(v) })} />
        <LInput id="st-booking" label="Booking availability" value={p.bookingAvailability ?? ""}
          onChange={v => setProfile({ bookingAvailability: optional(v) })}
          help="e.g. Next openings Tuesday and Thursday mornings." />
        <p style={{ margin: 0, fontSize: 13.5, color: T.faint }}>
          If a field is blank, the team won't make claims about it.
        </p>
      </section>

      <section style={{ ...S.card, display: "grid", gap: 12 }} aria-label="Advanced">
        <h2 style={S.h2}>Advanced</h2>
        <RadioGroup legend="Acting as" name="st-role" value={props.role}
          options={ROLE_OPTIONS} onChange={v => props.onRole(v as RoleName)} />
        <p style={{ margin: 0, fontSize: 13.5, color: T.faint, lineHeight: 1.5 }}>
          Administrators and auditors see a "Technical details" section on approval cards.
          These are development roles — proper sign-in comes with your production setup.
        </p>
      </section>

      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button type="button" className="tw-btnp" style={S.btnPrimary} onClick={save} disabled={busy}>
          {busy ? "Saving…" : "Save settings"}
        </button>
      </div>
    </div>
  );
}
