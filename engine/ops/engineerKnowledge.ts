import type { Diagnosis } from './engineerDiagnosis';
import type { DefectLedger } from './defectLedger';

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
const clean = (s: string): string => String(s || '')
  .replace(/(Bearer\s+)\S+/gi, '$1[REDACTED]')
  .replace(/((?:token|secret|password|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[REDACTED]')
  .slice(0, 350);

/** Conservative reusable knowledge. An old fix is evidence, never permission to execute. */
export function buildIncidentKnowledge(lessons: IncidentLesson[], limit = 100): IncidentLesson[] {
  const cap = Number.isFinite(limit) ? Math.max(0, Math.min(500, Math.floor(limit))) : 100;
  if (cap === 0) return [];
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

/** Read-only integration with the existing persisted defect ledger. Never trusts a mere resolved flag. */
export function knowledgeFromDefectLedger(ledger: DefectLedger, limit = 100): IncidentLesson[] {
  const lessons: IncidentLesson[] = [];
  const groups = Object.values(ledger.groups).sort((a, b) => a.lastAt.localeCompare(b.lastAt));
  for (const g of groups) {
    const r = g.repair;
    if (g.status !== 'resolved' || !r || r.outcome !== 'fixed' || !r.verifiedAt || !r.verification?.trim() || !r.rootCause?.trim()) continue;
    // An owner marking a defect resolved is not by itself evidence of verified repair.
    if (r.closure !== 'repair' && r.closure !== 'verified_gone') continue;
    const category: Diagnosis['category'] = g.kind === 'config' ? 'authorization' : g.kind === 'provider' ? 'provider' : g.kind === 'performance' ? 'resource' : 'unknown';
    lessons.push({ fingerprint: g.fp, category, symptom: g.samples[0] || g.title, rootCause: r.rootCause,
      verified: true, verificationEvidence: r.verification, safeAction: r.action || g.fix, observedAt: r.verifiedAt });
  }
  return buildIncidentKnowledge(lessons, limit);
}

export function suggestHypotheses(diagnosis: Diagnosis, lessons: IncidentLesson[]): TriageHypothesis[] {
  const matches = buildIncidentKnowledge(lessons).filter(l => l.category === diagnosis.category);
  const hypotheses: TriageHypothesis[] = matches.slice(-3).map(l => ({
    cause: l.rootCause,
    support: [`سابقة موثقة: ${l.fingerprint}`, `دليل تحقق سابق: ${l.verificationEvidence}`],
    confidence: 'suspected',
    recommendedAction: `راجع ملاءمة الإصلاح السابق ولا تنفذه تلقائياً: ${l.safeAction}`,
  }));
  hypotheses.push({ cause: clean(diagnosis.cause), support: diagnosis.evidence.map(clean), confidence: diagnosis.confidence === 'unknown' ? 'unknown' : 'suspected', recommendedAction: clean(diagnosis.proposedAction) });
  return hypotheses;
}
