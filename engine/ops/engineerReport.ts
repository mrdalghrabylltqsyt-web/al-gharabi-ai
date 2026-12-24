import type { EngineerState, EngineerReport } from './siteEngineer';
import type { Diagnosis } from './engineerDiagnosis';
import { suggestHypotheses, type IncidentLesson, type TriageHypothesis } from './engineerKnowledge';

export interface EngineerDiagnosisReport {
  incidentKey: string;
  title: string;
  category: Diagnosis['category'];
  confidence: Diagnosis['confidence'];
  cause: string;
  evidence: string[];
  proposedAction: string;
  verificationRequirement: string;
  status: 'open' | 'escalated' | 'verified_resolved';
  latestAction: string | null;
  verificationEvidence: string | null;
  requiresOwner: boolean;
  /** فرضيات مرتبطة بالدليل — لا تُعلن سبباً مؤكداً ولا تُنفّذ إصلاحاً قديماً. */
  hypotheses: TriageHypothesis[];
}

/** Read-only projection of persisted incident memory and actual repair reports.
 * Never convert an attempted action into a verified success. */
export function engineerDiagnosisReports(state: EngineerState, lessons: IncidentLesson[] = []): EngineerDiagnosisReport[] {
  const latest = new Map<string, EngineerReport>();
  for (const r of state.reports) if (!latest.has(r.incidentKey)) latest.set(r.incidentKey, r);
  const keys = new Set<string>([...Object.keys(state.incidents), ...state.reports.map((r) => r.incidentKey)]);
  const out: EngineerDiagnosisReport[] = [];
  for (const key of keys) {
    const memory = state.incidents[key];
    const report = latest.get(key);
    const d = memory?.diagnosis || report?.diagnosis;
    if (!d) continue;
    const evidence = String(report?.verificationResult || report?.verification || '').trim();
    const verifiedResolved = report?.status === 'resolved' && evidence.length > 0;
    const status: EngineerDiagnosisReport['status'] = verifiedResolved
      ? 'verified_resolved'
      : (memory?.escalatedAt || d.requiresOwner) ? 'escalated' : 'open';
    out.push({ incidentKey: key, title: memory?.title || report?.title || key, category: d.category,
      confidence: d.confidence, cause: d.cause, evidence: d.evidence,
      proposedAction: d.proposedAction, verificationRequirement: d.verification,
      status,
      latestAction: report?.action || null,
      verificationEvidence: verifiedResolved ? evidence : null,
      requiresOwner: d.requiresOwner,
      hypotheses: suggestHypotheses(d, lessons) });
  }
  const rank: Record<EngineerDiagnosisReport['status'], number> = { escalated: 0, open: 1, verified_resolved: 2 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || a.incidentKey.localeCompare(b.incidentKey));
}

export function engineerDiagnosisSummaryAr(state: EngineerState): string {
  const items = engineerDiagnosisReports(state);
  if (!items.length) return 'لا توجد حوادث مفتوحة لها تشخيص محفوظ.';
  const statusAr: Record<EngineerDiagnosisReport['status'], string> = {
    escalated: 'بانتظار المالك أو التصعيد',
    open: 'مفتوح، لم يثبت زواله',
    verified_resolved: '✅ أُصلح وتحقّق زواله بدليل',
  };
  return items.map((r) => [
    `العطل: ${r.title}`,
    `الحالة: ${statusAr[r.status]}`,
    `السبب ${r.confidence === 'confirmed' ? 'المؤكد' : 'المحتمل'}: ${r.cause}`,
    `الدليل: ${r.evidence.join('؛ ') || 'غير متوفر'}`,
    `الإجراء المقترح: ${r.proposedAction}`,
    `معيار التحقق: ${r.verificationRequirement}`,
    `آخر إجراء موثق: ${r.latestAction || 'لا يوجد'}`,
    `نتيجة تحقق مسجلة: ${r.verificationEvidence || 'غير متوفرة'}`,
  ].join('\n')).join('\n\n');
}
