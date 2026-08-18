/**
 * First-run setup — five short steps, plain questions, recommended defaults.
 * Finishes with PUT /api/settings and onboardingComplete: true.
 */
import { useState } from "react";
import { api } from "./api";
import type { BusinessProfile, TenantSettings } from "./api";
import {
  AUTOMATION_QUESTIONS, LInput, NumInput, Notice, RadioGroup, S, SelectInput,
  T, TONE_OPTIONS, TRADE_OPTIONS, ToggleRow, cleanSettings, friendlyError,
  reviewDelayOptions, validateSettings,
} from "./ui";

const STEP_TITLES = [
  "Your company",
  "What you do",
  "Hours & emergencies",
  "Reaching customers",
  "What can run automatically",
];

export default function Onboarding(props: {
  initial: TenantSettings;
  onDone: (saved: TenantSettings) => void;
}) {
  const [s, setS] = useState<TenantSettings>(() => {
    const base = props.initial;
    return {
      ...base,
      profile: {
        ...base.profile,
        hours: base.profile.hours || "Mon–Fri 8am–5pm",
        pricingPolicies: base.profile.pricingPolicies || "Ask the office before quoting exact prices.",
      },
    };
  });
  const [step, setStep] = useState(0);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setProfile = (patch: Partial<BusinessProfile>) =>
    setS(prev => ({ ...prev, profile: { ...prev.profile, ...patch } }));

  const stepErrors = (i: number): Record<string, string> => {
    const all = validateSettings(cleanSettings(s));
    const keysByStep: string[][] = [
      ["businessName", "serviceArea"],
      ["services", "pricingPolicies"],
      ["hours"],
      ["reviewUrl"],
      [],
    ];
    const keep = new Set(keysByStep[i] ?? []);
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(all)) if (keep.has(k)) out[k] = v;
    return out;
  };

  const next = () => {
    const e = stepErrors(step);
    setErrs(e);
    if (Object.keys(e).length === 0) setStep(v => Math.min(v + 1, STEP_TITLES.length - 1));
  };
  const back = () => { setErrs({}); setStep(v => Math.max(v - 1, 0)); };

  const finish = async () => {
    const cleaned = cleanSettings(s);
    const all = validateSettings(cleaned);
    setErrs(all);
    if (Object.keys(all).length > 0) return;
    setBusy(true); setSaveErr(null);
    try {
      const saved = await api.putSettings({ ...cleaned, onboardingComplete: true });
      props.onDone(saved);
    } catch (e) {
      setSaveErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  const p = s.profile;
  const last = step === STEP_TITLES.length - 1;

  return (
    <main style={{ ...S.page, maxWidth: 640 }}>
      <div style={{ display: "grid", gap: 18 }}>
        <div>
          <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: T.accentDark }}>
            Step {step + 1} of {STEP_TITLES.length}
          </p>
          <h1 style={{ ...S.h1, marginTop: 4 }}>{STEP_TITLES[step]}</h1>
          {step === 0 && (
            <p style={{ margin: "8px 0 0", fontSize: 15.5, color: T.sub, lineHeight: 1.55 }}>
              Welcome. A few quick questions so your team knows how you run things —
              you can change any of this later in Settings.
            </p>
          )}
        </div>

        <div style={{ ...S.card, display: "grid", gap: 16 }}>
          {step === 0 && (
            <>
              <LInput id="ob-name" label="Company name" value={p.businessName}
                onChange={v => setProfile({ businessName: v })}
                placeholder="e.g. Hartline Plumbing & Heating" error={errs.businessName} />
              <SelectInput id="ob-trade" label="Trade" value={s.trade || "general"}
                options={TRADE_OPTIONS.some(o => o.value === s.trade) ? TRADE_OPTIONS : [...TRADE_OPTIONS, { value: s.trade, label: s.trade }]}
                onChange={v => setS(prev => ({ ...prev, trade: v }))} />
              <LInput id="ob-area" label="Service area" value={p.serviceArea}
                onChange={v => setProfile({ serviceArea: v })}
                placeholder="e.g. Rochester MN and 25 miles around" error={errs.serviceArea} />
            </>
          )}

          {step === 1 && (
            <>
              <LInput id="ob-services" label="Services you offer" textarea rows={3} value={p.services}
                onChange={v => setProfile({ services: v })}
                placeholder="e.g. Water heaters, drain cleaning, furnace repair"
                help="The team only talks about services you list here." error={errs.services} />
              <LInput id="ob-pricing" label="Before quoting or booking, the team should know…" textarea rows={3}
                value={p.pricingPolicies} onChange={v => setProfile({ pricingPolicies: v })}
                help="Service call fee, minimums, what makes a lead worth a same-day call. This is how new leads get qualified."
                error={errs.pricingPolicies} />
            </>
          )}

          {step === 2 && (
            <>
              <LInput id="ob-hours" label="Business hours" value={p.hours}
                onChange={v => setProfile({ hours: v })}
                placeholder="e.g. Mon–Sat 7am–6pm" error={errs.hours} />
              <LInput id="ob-emergency" label="Emergency line (optional)" type="tel"
                value={p.emergencyLine ?? ""} onChange={v => setProfile({ emergencyLine: v === "" ? null : v })}
                help="If a customer reports an emergency, the team stops and points them here right away. Leave blank if you don't offer emergency service." />
              <LInput id="ob-escalation" label="Who should urgent things go to? (optional)"
                value={p.escalationContacts ?? ""} onChange={v => setProfile({ escalationContacts: v === "" ? null : v })}
                placeholder="e.g. On-call lead: Tony, 507-555-0100"
                help="Anything the team can't safely handle gets flagged to this person." />
            </>
          )}

          {step === 3 && (
            <>
              <RadioGroup legend="How should the team sound?" name="ob-tone" value={s.tone}
                options={TONE_OPTIONS} onChange={v => setS(prev => ({ ...prev, tone: v as TenantSettings["tone"] }))} />
              <SelectInput id="ob-review-delay" label="When should review requests go out?"
                value={String(s.reviewRequestDelayHours)} options={reviewDelayOptions(s.reviewRequestDelayHours)}
                onChange={v => setS(prev => ({ ...prev, reviewRequestDelayHours: parseInt(v, 10) || 0 }))}
                help="After a job is confirmed complete." />
              <LInput id="ob-review-url" label="Where should customers leave reviews? (optional)"
                value={p.reviewUrl ?? ""} onChange={v => setProfile({ reviewUrl: v === "" ? null : v })}
                placeholder="https://…" error={errs.reviewUrl} />
              <NumInput id="ob-followup" label="Follow up on open estimates after how many days?"
                value={s.followUpDays} min={1} max={30}
                onChange={n => setS(prev => ({ ...prev, followUpDays: n }))} />
              <NumInput id="ob-freq" label="At most how many texts to one customer per week?"
                value={s.smsFrequencyPerWeek} min={1} max={14}
                onChange={n => setS(prev => ({ ...prev, smsFrequencyPerWeek: n }))} />
              <div>
                <span style={S.label}>Quiet hours — no automatic texts between</span>
                <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  <label htmlFor="ob-quiet-start" style={{ fontSize: 14, color: T.sub }}>From</label>
                  <input id="ob-quiet-start" type="time" style={{ ...S.input, width: 130 }} value={s.quietHours.start}
                    onChange={e => setS(prev => ({ ...prev, quietHours: { ...prev.quietHours, start: e.target.value } }))} />
                  <label htmlFor="ob-quiet-end" style={{ fontSize: 14, color: T.sub }}>until</label>
                  <input id="ob-quiet-end" type="time" style={{ ...S.input, width: 130 }} value={s.quietHours.end}
                    onChange={e => setS(prev => ({ ...prev, quietHours: { ...prev.quietHours, end: e.target.value } }))} />
                </div>
                <p style={S.help}>Anything due in this window waits until morning.</p>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <p style={{ margin: 0, fontSize: 15, color: T.sub, lineHeight: 1.55 }}>
                These low-risk actions can run on their own. Everything else — custom messages,
                pricing, anything sensitive — always waits for your OK.
              </p>
              <div>
                {AUTOMATION_QUESTIONS.map(a => (
                  <ToggleRow key={a.key} id={`ob-auto-${a.key}`} question={a.q} note={a.note}
                    checked={s.automation[a.key]}
                    onChange={b => setS(prev => ({ ...prev, automation: { ...prev.automation, [a.key]: b } }))} />
                ))}
              </div>
            </>
          )}
        </div>

        {saveErr && <Notice tone="danger" onRetry={finish}>{saveErr}</Notice>}

        <div style={{ display: "flex", gap: 10, justifyContent: "space-between" }}>
          {step > 0 ? (
            <button type="button" className="tw-btns" style={S.btnSecondary} onClick={back} disabled={busy}>
              Back
            </button>
          ) : <span />}
          {last ? (
            <button type="button" className="tw-btnp" style={S.btnPrimary} onClick={finish} disabled={busy}>
              {busy ? "Saving…" : "Finish setup"}
            </button>
          ) : (
            <button type="button" className="tw-btnp" style={S.btnPrimary} onClick={next}>
              Next
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
