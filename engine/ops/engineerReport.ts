import type { EngineerState, EngineerReport } from './siteEngineer';
import type { Diagnosis } from './engineerDiagnosis';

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
}

/** Read-only projection of persisted incident memory and actual repair reports.
 * Never convert an attempted action into a verified success. */
export function engineerDiagnosisReports(state: EngineerState): EngineerDiagnosisReport[] {
  const latest = new Map<string, EngineerReport>();
  for (const r of state.reports) if (!latest.has(r.incidentKey)) latest.set(r.incidentKey, r);
  const out: EngineerDiagnosisReport[] = [];
  for (const [key, memory] of Object.entries(state.incidents)) {
    const d = memory.diagnosis;
    if (!d) continue;
    const r = latest.get(key);
    out.push({ incidentKey: key, title: memory.title || key, category: d.category,
      confidence: d.confidence, cause: d.cause, evidence: d.evidence,
      proposedAction: d.proposedAction, verificationRequirement: d.verification,
      status: memory.escalatedAt || d.requiresOwner ? 'escalated' : 'open',
      latestAction: r?.action || null,
      verificationEvidence: r?.verificationResult || null,
      requiresOwner: d.requiresOwner });
  }
  return out;
}

export function engineerDiagnosisSummaryAr(state: EngineerState): string {
  const items = engineerDiagnosisReports(state);
  if (!items.length) return 'لا توجد حوادث مفتوحة لها تشخيص محفوظ.';
  return items.map((r) => [
    `العطل: ${r.title}`,
    `الحالة: ${r.status === 'escalated' ? 'بانتظار المالك أو التصعيد' : 'مفتوح، لم يثبت زواله'}`,
    `السبب ${r.confidence === 'confirmed' ? 'المؤكد' : 'المحتمل'}: ${r.cause}`,
    `الدليل: ${r.evidence.join('؛ ') || 'غير متوفر'}`,
    `الإجراء المقترح: ${r.proposedAction}`,
    `معيار التحقق: ${r.verificationRequirement}`,
    `آخر إجراء موثق: ${r.latestAction || 'لا يوجد'}`,
    `نتيجة تحقق مسجلة: ${r.verificationEvidence || 'غير متوفرة'}`,
  ].join('\n')).join('\n\n');
}
