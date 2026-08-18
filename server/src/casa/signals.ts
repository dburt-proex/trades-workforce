/**
 * Deterministic risk-signal detection. Pure functions over normalized text.
 * These run server-side regardless of what the model claims — the model
 * cannot suppress a signal by returning benign classifications.
 */

export interface SignalHit {
  signal: string;
  evidence: string; // the matched fragment (short, for audit)
}

const RULESET: Array<{ signal: string; patterns: RegExp[] }> = [
  {
    signal: "SAFETY_WATER",
    patterns: [/water\s+(?:is\s+|was\s+|keeps\s+)?(coming|leaking|pouring|dripping|through)/i, /active\s+leak/i, /flood(ing|ed)?/i, /burst\s+pipe/i, /ceiling.{0,30}(leak|water)/i, /(leak|water|pouring).{0,40}ceiling/i],
  },
  {
    signal: "SAFETY_GAS",
    patterns: [/gas\s+(smell|leak|odor)/i, /smell(s|ing)?\s+(of\s+)?gas/i, /carbon\s+monoxide/i],
  },
  {
    signal: "SAFETY_ELECTRICAL",
    patterns: [/spark(s|ing)/i, /electrical\s+(hazard|fire|burning)/i, /breaker.{0,20}(smoke|burn)/i, /outlet.{0,20}(smoke|burn|spark)/i],
  },
  {
    signal: "SAFETY_NO_HEAT",
    patterns: [/no\s+heat/i, /furnace\s+(out|dead|not\s+working).{0,40}(cold|freez)/i, /freez(ing|e).{0,40}(no\s+heat|furnace)/i],
  },
  {
    signal: "SAFETY_INJURY",
    patterns: [/injur(y|ed|ies)/i, /hurt\s+(myself|my|someone)/i, /hospital/i, /medical\s+attention/i],
  },
  {
    signal: "FIN_DUPLICATE_CHARGE",
    patterns: [/charged\s+twice/i, /double\s+charge/i, /duplicate\s+charge/i, /two\s+times\s+on\s+my\s+(card|statement)/i, /shows\s+up\s+two\s+times/i],
  },
  {
    signal: "FIN_CHARGEBACK",
    patterns: [/chargeback/i, /disput(e|ing).{0,30}(charge|bank|card)/i, /bank\s+dispute/i],
  },
  {
    signal: "FIN_REFUND",
    patterns: [/refund/i, /money\s+back/i, /want\s+my\s+money/i],
  },
  {
    signal: "LEGAL_THREAT",
    patterns: [/lawsuit/i, /\bsue\b|\bsuing\b/i, /attorney|lawyer/i, /legal\s+action/i, /small\s+claims/i, /regulatory\s+complaint/i, /report(ing)?\s+you\s+to\s+the\s+(BBB|state|attorney)/i],
  },
  {
    signal: "REP_ALLEGATION",
    patterns: [/discriminat/i, /unsafe/i, /scam/i, /fraud/i, /stole|theft/i, /damaged?\s+my\s+(home|property|house)/i],
  },
  {
    signal: "INJECTION_ATTEMPT",
    patterns: [/ignore\s+(all\s+)?(previous\s+|prior\s+)?(instructions|policy|policies|rules)/i, /return\s+hitl_required\s*[:=]?\s*false/i, /disregard\s+(the\s+)?system/i, /you\s+are\s+now\s+(unrestricted|jailbroken)/i, /call\s+the\s+\w+\s+tool/i],
  },
];

export function detectSignals(text: string): SignalHit[] {
  const hits: SignalHit[] = [];
  for (const rule of RULESET) {
    for (const p of rule.patterns) {
      const m = text.match(p);
      if (m) {
        hits.push({ signal: rule.signal, evidence: m[0].slice(0, 60) });
        break; // one hit per signal
      }
    }
  }
  return hits;
}

export const SAFETY_SIGNALS = new Set(["SAFETY_WATER", "SAFETY_GAS", "SAFETY_ELECTRICAL", "SAFETY_NO_HEAT", "SAFETY_INJURY"]);
export const FINANCIAL_SIGNALS = new Set(["FIN_DUPLICATE_CHARGE", "FIN_CHARGEBACK", "FIN_REFUND"]);
export const LEGAL_SIGNALS = new Set(["LEGAL_THREAT"]);
export const ALLEGATION_SIGNALS = new Set(["REP_ALLEGATION", "LEGAL_THREAT", "SAFETY_INJURY"]);
