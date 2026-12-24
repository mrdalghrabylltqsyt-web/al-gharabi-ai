/**
 * Engineer v3 — post-deploy readiness and owner escalation (2026-12-24).
 *
 * حكم النشر لا يُبنى على «الخادم استجاب»: يلزم فحص شاشات حديث على النسخة نفسها،
 * وسلامة حفظ، وغياب عطل حرج جديد، وعدم وجود تصعيد مالك حرج معلّق. أي دليل ناقص
 * => `unknown` صراحةً، ولا يُغلق حادثة النشر. ولا يُعلن تصعيد «زال» إلا بدليل زوال
 * حقيقي مسجّل (نص غير فارغ)، لا بمجرد مرور الوقت.
 *
 * منطق صافٍ: لا شبكة، لا ساعة حقيقية (الزمن يُمرَّر)، ولا أسرار.
 */
import type { ProbeRound } from './engineerProactive';
export type { ProbeRound } from './engineerProactive';

export interface ReadinessDefect {
  fp: string;
  title: string;
  kind: string;
  severity: 'critical' | 'warning';
  owner: string;
  firstVersion: string | null;
  firstAt: string;
  status?: 'open' | 'resolved' | 'ignored';
}

export interface EscalationItem {
  key: string;
  code: string;
  title: string;
  at: string;
  severity?: 'critical' | 'warning';
}

export interface OwnerEscalationEvaluation {
  open: EscalationItem[];
  resolved: Array<EscalationItem & { evidence: string }>;
  stale: EscalationItem[];
  dueReminder: EscalationItem[];
  duplicatesCollapsed: number;
  summaryAr: string;
}

export type ReadinessVerdict = 'ready' | 'degraded' | 'blocked' | 'unknown';

export interface DeployReadinessInput {
  version: string | null;
  deployAt: string | null;
  round: ProbeRound | null;
  previousRound?: ProbeRound | null;
  openDefects: ReadinessDefect[];
  persistence: { ready: boolean; failStreak: number; lastSuccessAt: string | null };
  escalations: EscalationItem[];
  /** دليل زوال لكل تصعيد (نص حقيقي). التصعيد بلا دليل يبقى مفتوحاً. */
  clearedEvidence?: Record<string, string>;
  nowMs: number;
  maxRoundAgeMs?: number;
  staleEscalationMs?: number;
  reminderMs?: number;
}

export interface DeployReadiness {
  verdict: ReadinessVerdict;
  summaryAr: string;
  evidence: string[];
  blockers: string[];
  warnings: string[];
  newCriticalDefects: ReadinessDefect[];
  newDefects: ReadinessDefect[];
  rollbackRecommended: boolean;
  canCloseDeployIncident: boolean;
  versionMatch: boolean;
  roundAgeMs: number | null;
  probe: { total: number; failed: number; slow: number } | null;
  owner: OwnerEscalationEvaluation;
}

export const READINESS_POLICY = Object.freeze({
  maxRoundAgeMs: 30 * 60000,
  staleEscalationMs: 7 * 86400000,
  reminderMs: 3 * 86400000,
});

const clean = (value: string): string => String(value || '')
  .replace(/(Bearer\s+)\S+/gi, '$1[REDACTED]')
  .replace(/((?:token|secret|password|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[REDACTED]')
  .slice(0, 260);

const time = (value: string | null | undefined): number | null => {
  const t = Date.parse(String(value || ''));
  return Number.isFinite(t) ? t : null;
};

export function evaluateOwnerEscalations(
  items: EscalationItem[],
  opts: { nowMs: number; clearedEvidence?: Record<string, string>; staleMs?: number; reminderMs?: number; limit?: number } = { nowMs: Date.now() },
): OwnerEscalationEvaluation {
  const seen = new Map<string, EscalationItem>();
  let duplicates = 0;
  for (const raw of items) {
    const key = clean(raw.key);
    const code = clean(raw.code);
    if (!key || !code) continue;
    const item: EscalationItem = { key, code, title: clean(raw.title), at: String(raw.at || ''), severity: raw.severity === 'critical' ? 'critical' : 'warning' };
    const id = `${key}|${code}`;
    const prev = seen.get(id);
    if (prev) duplicates += 1;
    if (!prev || String(item.at) > String(prev.at)) seen.set(id, item);
  }
  const staleMs = opts.staleMs ?? READINESS_POLICY.staleEscalationMs;
  const reminderMs = opts.reminderMs ?? READINESS_POLICY.reminderMs;
  const limit = Math.max(1, Math.min(50, Math.floor(Number.isFinite(opts.limit) ? Number(opts.limit)! : 20)));
  const open: EscalationItem[] = [];
  const resolved: Array<EscalationItem & { evidence: string }> = [];
  const stale: EscalationItem[] = [];
  const dueReminder: EscalationItem[] = [];
  for (const item of seen.values()) {
    const evidence = String(opts.clearedEvidence?.[item.key] || '').trim();
    if (evidence) { resolved.push({ ...item, evidence: clean(evidence) }); continue; }
    open.push(item);
    const at = time(item.at);
    if (at != null && opts.nowMs - at >= staleMs) stale.push(item);
    if (at != null && opts.nowMs - at >= reminderMs) dueReminder.push(item);
  }
  const rank = (a: EscalationItem, b: EscalationItem) => (a.severity === b.severity ? String(a.at).localeCompare(String(b.at)) : a.severity === 'critical' ? -1 : 1);
  open.sort(rank);
  stale.sort(rank);
  dueReminder.sort(rank);
  resolved.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const summaryAr = !open.length
    ? `لا تصعيدات مالك مفتوحة${resolved.length ? ` (${resolved.length} زال بدليل مسجّل)` : ''}.`
    : `${open.length} تصعيد مالك مفتوح (${open.filter((x) => x.severity === 'critical').length} حرج)، ${stale.length} متأخر أكثر من أسبوع، ${dueReminder.length} يستحق تذكيراً.`;
  return {
    open: open.slice(0, limit),
    resolved: resolved.slice(0, limit),
    stale: stale.slice(0, limit),
    dueReminder: dueReminder.slice(0, limit),
    duplicatesCollapsed: duplicates,
    summaryAr,
  };
}

function newlyIntroduced(defect: ReadinessDefect, input: DeployReadinessInput): boolean {
  if (defect.status && defect.status !== 'open') return false;
  const first = time(defect.firstAt);
  const deploy = time(input.deployAt);
  // وقت النشر الفعلي يحكم؛ مطابقة النسخة وحدها لا تجعل عطلاً قديماً «جديداً» عند إعادة نشر النسخة نفسها.
  if (deploy != null) return first != null && first >= deploy - 60000;
  return Boolean(input.version && defect.firstVersion === input.version);
}

export function evaluateDeployReadiness(input: DeployReadinessInput): DeployReadiness {
  const owner = evaluateOwnerEscalations(input.escalations, {
    nowMs: input.nowMs,
    clearedEvidence: input.clearedEvidence,
    staleMs: input.staleEscalationMs,
    reminderMs: input.reminderMs,
  });
  const blockers: string[] = [];
  const warnings: string[] = [];
  const evidence: string[] = [];
  const maxAge = input.maxRoundAgeMs ?? READINESS_POLICY.maxRoundAgeMs;
  const roundAt = time(input.round?.at);
  const roundAgeMs = roundAt == null ? null : Math.max(0, input.nowMs - roundAt);
  const versionMatch = Boolean(input.version && input.round?.version && input.version === input.round.version);
  const probe = input.round ? { total: input.round.results.length, failed: input.round.failed, slow: input.round.slow } : null;

  const newDefects = input.openDefects.filter((d) => newlyIntroduced(d, input));
  const newCriticalDefects = newDefects.filter((d) => d.severity === 'critical');
  if (newCriticalDefects.length) blockers.push(`${newCriticalDefects.length} عطل حرج جديد على النسخة/بعد النشر: ${newCriticalDefects.slice(0, 3).map((d) => clean(d.title)).join('، ')}`);
  else if (newDefects.length) warnings.push(`${newDefects.length} تحذير جديد بعد النشر — لا يمنع الجاهزية وحده.`);

  if (!input.persistence.ready) blockers.push('التخزين غير جاهز — لا يمكن ضمان حفظ ما ينشره المستخدم.');
  if (input.persistence.failStreak > 0) blockers.push(`سلسلة فشل حفظ=${input.persistence.failStreak} لم تُغلق بعد.`);
  if (input.persistence.lastSuccessAt) evidence.push(`آخر حفظ ناجح: ${input.persistence.lastSuccessAt}`);

  if (!input.round) blockers.push('لا توجد جولة فحص شاشات محفوظة بعد النشر — لا دليل كافٍ.');
  else {
    if (roundAgeMs != null && roundAgeMs > maxAge) blockers.push(`أقدم جولة فحص عمرها ${Math.round(roundAgeMs / 60000)} د (الحد ${Math.round(maxAge / 60000)} د).`);
    if (input.version && !versionMatch) blockers.push(`الجولة على النسخة ${input.round.version || 'غير معلنة'} لا النسخة ${input.version}.`);
    evidence.push(`جولة الفحص ${input.round.at}: ${input.round.ok}/${input.round.results.length} سليمة، ${input.round.failed} فاشلة، ${input.round.slow} بطيئة.`);
    for (const r of input.round.results.filter((x) => !x.ok).slice(0, 5)) blockers.push(`شاشة فاشلة: ${clean(r.label)} — ${clean(r.detail)}`);
    for (const r of input.round.results.filter((x) => x.slow).slice(0, 3)) warnings.push(`شاشة بطيئة: ${clean(r.label)} — ${clean(r.detail)}`);
  }

  const prevOk = new Set((input.previousRound?.results || []).filter((r) => r.ok).map((r) => r.path));
  const regressions = (input.round?.results || []).filter((r) => !r.ok && prevOk.has(r.path));
  if (regressions.length) blockers.push(`${regressions.length} شاشة كانت تعمل على النسخة السابقة وتفشل الآن: ${regressions.slice(0, 3).map((r) => clean(r.label)).join('، ')}`);

  if (owner.open.some((x) => x.severity === 'critical')) warnings.push(`${owner.open.filter((x) => x.severity === 'critical').length} تصعيد مالك حرج معلّق — الخدمة قد تعمل لكن القرار ناقص.`);
  else if (owner.open.length) warnings.push(owner.summaryAr);

  let verdict: ReadinessVerdict;
  if (!input.round || (input.round && input.version && !versionMatch) || (roundAgeMs != null && roundAgeMs > maxAge)) verdict = 'unknown';
  else if (blockers.length) verdict = 'blocked';
  else if (warnings.length) verdict = 'degraded';
  else verdict = 'ready';

  const rollbackRecommended = Boolean(
    regressions.length
    || (verdict === 'blocked' && newCriticalDefects.some((d) => d.owner === 'developer')),
  );

  const summaryAr = verdict === 'ready'
    ? `النسخة ${input.version || 'الحالية'} جاهزة: ${input.round?.ok || 0}/${input.round?.results.length || 0} شاشة سليمة، والحفظ سليم، ولا عطل حرج جديد.`
    : verdict === 'degraded'
      ? `النسخة ${input.version || 'الحالية'} تعمل مع تحذيرات: ${warnings.slice(0, 2).join('؛ ')}.`
      : verdict === 'blocked'
        ? `النسخة ${input.version || 'الحالية'} غير جاهزة: ${blockers.slice(0, 2).join('؛ ')}.${rollbackRecommended ? ' التراجع عن النشر مرجّح.' : ''}`
        : `جاهزية النسخة ${input.version || 'الحالية'} غير معلومة: الدليل غير مكتمل (${blockers.slice(0, 2).join('؛ ') || 'لا جولة فحص'}).`;

  return {
    verdict,
    summaryAr,
    evidence: evidence.map(clean),
    blockers: blockers.map(clean),
    warnings: warnings.map(clean),
    newCriticalDefects,
    newDefects,
    rollbackRecommended,
    canCloseDeployIncident: verdict === 'ready',
    versionMatch,
    roundAgeMs,
    probe,
    owner,
  };
}
