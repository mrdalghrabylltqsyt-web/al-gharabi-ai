import type { Diagnosis } from './engineerDiagnosis';

export interface IncidentLesson {
  fingerprint: string;
  category: Diagnosis['category'];
  symptom: string;
  rootCause: string;
  verified: boolean;
  verificationEvidence: string;
  safeAction: string;
  observedAt: string;
}
export interface TriageHypothesis {
  cause: string;
  support: string[];
  confidence: 'suspected' | 'unknown';
  recommendedAction: string;
}
const clean = (s: string): string => s
  .replace(/(Bearer\s+)\S+/gi, '$1[REDACTED]')
  .replace(/((?:token|secret|password|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[REDACTED]')
  .slice(0, 350);

/** Conservative reusable knowledge. An old fix is evidence, never permission to execute. */
export function buildIncidentKnowledge(lessons: IncidentLesson[], limit = 100): IncidentLesson[] {
  const cap = Number.isFinite(limit) ? Math.max(0, Math.min(500, Math.floor(limit))) : 100;
  const seen = new Set<string>();
  const out: IncidentLesson[] = [];
  for (const l of lessons.slice().reverse()) {
    if (!l || !l.verified || !l.verificationEvidence?.trim() || !l.fingerprint?.trim() || seen.has(l.fingerprint)) continue;
    seen.add(l.fingerprint);
    out.push({ ...l, fingerprint: clean(l.fingerprint), symptom: clean(l.symptom || ''), rootCause: clean(l.rootCause || ''), verificationEvidence: clean(l.verificationEvidence), safeAction: clean(l.safeAction || '') });
    if (out.length >= cap) break;
  }
  return out.reverse();
}

export function suggestHypotheses(diagnosis: Diagnosis, lessons: IncidentLesson[]): TriageHypothesis[] {
  const matches = buildIncidentKnowledge(lessons).filter(l => l.category === diagnosis.category);
  const hypotheses: TriageHypothesis[] = matches.slice(-3).map(l => ({
    cause: l.rootCause,
    support: [`سابقة موثقة: ${l.fingerprint}`, `دليل تحقق سابق: ${l.verificationEvidence}`],
    confidence: 'suspected',
    recommendedAction: `راجع ملاءمة الإصلاح السابق ولا تنفذه تلقائياً: ${l.safeAction}`,
  }));
  hypotheses.push({ cause: diagnosis.cause, support: diagnosis.evidence, confidence: diagnosis.confidence === 'unknown' ? 'unknown' : 'suspected', recommendedAction: diagnosis.proposedAction });
  return hypotheses;
}
