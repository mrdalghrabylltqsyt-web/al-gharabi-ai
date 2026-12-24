import type { Diagnosis } from './engineerDiagnosis';
import type { DefectLedger, DefectGroup } from './defectLedger';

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
export interface KnowledgeSummary {
  total: number;
  categories: Record<string, number>;
  newestObservedAt: string | null;
}
export interface RecurrenceEntry {
  fingerprint: string;
  title: string;
  kind: string;
  status: DefectGroup['status'];
  count: number;
  regressions: number;
  lastAt: string;
}
export interface RepairEffectiveness {
  resolved: number;
  verified: number;
  unverified: number;
  regressed: number;
  /** نسبة الإغلاقات المتحققة بدليل (0..1). */
  verifiedRate: number;
}
export interface EngineerKnowledgeView {
  lessons: IncidentLesson[];
  summary: KnowledgeSummary;
  recurrence: RecurrenceEntry[];
  effectiveness: RepairEffectiveness;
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

/** إغلاق متحقق فقط: تقرير إصلاح مكتمل بدليل تحقق وسبب جذري، لا مجرد علامة resolved. */
export function isVerifiedRepair(g: DefectGroup): boolean {
  const r = g.repair;
  if (g.status !== 'resolved' || !r) return false;
  if (r.outcome !== 'fixed' || !r.verifiedAt || !r.verification?.trim() || !r.rootCause?.trim()) return false;
  return r.closure === 'repair' || r.closure === 'verified_gone';
}

const categoryOf = (kind: DefectGroup['kind']): Diagnosis['category'] =>
  kind === 'config' ? 'authorization' : kind === 'provider' ? 'provider' : kind === 'performance' ? 'resource' : 'unknown';

/** Read-only integration with the existing persisted defect ledger. Never trusts a mere resolved flag. */
export function knowledgeFromDefectLedger(ledger: DefectLedger, limit = 100): IncidentLesson[] {
  const lessons: IncidentLesson[] = [];
  const groups = Object.values(ledger.groups).sort((a, b) => a.lastAt.localeCompare(b.lastAt));
  for (const g of groups) {
    if (!isVerifiedRepair(g)) continue;
    const r = g.repair!;
    lessons.push({ fingerprint: g.fp, category: categoryOf(g.kind), symptom: g.samples[0] || g.title, rootCause: r.rootCause!,
      verified: true, verificationEvidence: r.verification!, safeAction: r.action || g.fix, observedAt: r.verifiedAt! });
  }
  return buildIncidentKnowledge(lessons, limit);
}

export function summarizeKnowledge(lessons: IncidentLesson[]): KnowledgeSummary {
  const categories: Record<string, number> = {};
  let newest: string | null = null;
  for (const l of lessons) {
    categories[l.category] = (categories[l.category] || 0) + 1;
    if (!newest || l.observedAt > newest) newest = l.observedAt;
  }
  return { total: lessons.length, categories, newestObservedAt: newest };
}

/** الأعطال المتكررة والمترابطة: التكرار الفعلي وعدد العودات بعد الإصلاح. */
export function recurrenceReport(ledger: DefectLedger, limit = 20): RecurrenceEntry[] {
  const cap = Math.max(0, Math.min(100, Math.floor(Number.isFinite(limit) ? limit : 20)));
  if (cap === 0) return [];
  return Object.values(ledger.groups)
    .filter((g) => g.count > 1 || g.regressions > 0)
    .sort((a, b) => b.regressions - a.regressions || b.count - a.count || b.lastAt.localeCompare(a.lastAt))
    .slice(0, cap)
    .map((g) => ({ fingerprint: g.fp, title: g.title, kind: g.kind, status: g.status, count: g.count, regressions: g.regressions, lastAt: g.lastAt }));
}

/** فعالية الإصلاح من الدليل المسجّل فقط، لا من عدد المحاولات. */
export function repairEffectiveness(ledger: DefectLedger): RepairEffectiveness {
  let resolved = 0, verified = 0, regressed = 0;
  for (const g of Object.values(ledger.groups)) {
    regressed += Math.max(0, g.regressions || 0);
    if (g.status === 'resolved') {
      resolved += 1;
      if (isVerifiedRepair(g)) verified += 1;
    }
  }
  const unverified = Math.max(0, resolved - verified);
  return { resolved, verified, unverified, regressed, verifiedRate: resolved ? Math.round((verified / resolved) * 1000) / 1000 : 0 };
}

/** عرض واحد للمالك: دروس متحققة + ملخص + تكرار + فعالية. قراءة فقط، بلا أسرار. */
export function buildKnowledgeView(ledger: DefectLedger, limit = 100): EngineerKnowledgeView {
  const lessons = knowledgeFromDefectLedger(ledger, limit);
  return { lessons, summary: summarizeKnowledge(lessons), recurrence: recurrenceReport(ledger), effectiveness: repairEffectiveness(ledger) };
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
