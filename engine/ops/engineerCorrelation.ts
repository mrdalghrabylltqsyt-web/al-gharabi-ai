/**
 * Engineer v3 — causal correlation (2026-12-24).
 *
 * ربط العطل بما وقع حوله فعلاً: نشر جديد، إشارة قياس، أو خدمة تابعة معطّلة. الغرض
 * ترتيب الفرضيات بدليل، لا إعلان سبب مؤكد ولا تنفيذ إصلاح. أي ارتباط زمني يبقى
 * «محتملاً» حتى يثبته فحص/اختبار مستقل؛ والعطل الذي لا دليل له يُعلن مجهولاً بصراحة.
 *
 * منطق صافٍ: لا شبكة، لا ساعة حقيقية (الزمن يُمرَّر)، ولا أسرار في المخرجات.
 */
import type { Diagnosis } from './engineerDiagnosis';

export type CorrelationCategory = Diagnosis['category'];

export interface DeployEvent {
  version: string;
  at: string;
  status?: 'success' | 'failed' | 'unknown';
  summary?: string;
}

export interface TelemetrySignal {
  name: string;
  at: string;
  value: number;
  unit?: string;
  threshold?: number;
  status?: 'ok' | 'warn' | 'critical';
  service?: string;
  detail?: string;
}

export interface ServiceNode {
  service: string;
  label?: string;
  dependsOn: string[];
  status?: 'ok' | 'degraded' | 'down' | 'unknown';
  evidence?: string;
}

export interface KnownPattern {
  fingerprint: string;
  rootCause: string;
  verificationEvidence: string;
  verified: boolean;
  category?: CorrelationCategory;
}

export interface IncidentForCorrelation {
  key: string;
  title: string;
  category?: CorrelationCategory;
  firstAt: string;
  lastAt?: string;
  version?: string | null;
  service?: string | null;
  where?: string[];
  evidence?: string[];
}

export type CausalKind = 'deploy_regression' | 'telemetry_pressure' | 'dependency_failure' | 'known_verified_pattern' | 'unknown';

export interface CausalHypothesis {
  id: string;
  kind: CausalKind;
  cause: string;
  confidence: 'suspected' | 'unknown';
  score: number;
  evidence: string[];
  relatedDeploy: string | null;
  relatedSignals: string[];
  relatedServices: string[];
  recommendedAction: string;
  /** لا شيء هنا يُنفَّذ تلقائياً — الترجيح للمراجعة فقط. */
  safeToAutoApply: false;
}

export interface IncidentCorrelation {
  incidentKey: string;
  title: string;
  category: CorrelationCategory;
  deployRelation: 'after_deploy' | 'before_deploy' | 'no_deploy' | 'unknown';
  novelty: 'correlated' | 'novel';
  hypotheses: CausalHypothesis[];
  summaryAr: string;
}

export const CORRELATION_POLICY = Object.freeze({
  /** النشر يُربط فقط إن وقع قبيل أول ظهور العطل داخل هذه النافذة. */
  deployWindowMs: 6 * 3600000,
  /** إشارة القياس تُربط إن وقعت حول العطل داخل هذه النافذة. */
  telemetryWindowMs: 3600000,
  /** أقل درجة تُعرض بها فرضية غير «مجهولة». */
  minHypothesisScore: 25,
  maxHypotheses: 5,
  maxEvidence: 4,
});

const clean = (value: string): string => String(value || '')
  .replace(/(Bearer\s+)\S+/gi, '$1[REDACTED]')
  .replace(/((?:token|secret|password|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[REDACTED]')
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
  .slice(0, 280);

const ms = (value: string | null | undefined): number | null => {
  const t = Date.parse(String(value || ''));
  return Number.isFinite(t) ? t : null;
};

const SERVICE_BY_CATEGORY: Record<CorrelationCategory, string> = {
  storage: 'database',
  scheduler: 'scheduler',
  backup: 'backup',
  provider: 'providers',
  resource: 'runtime',
  authorization: 'auth',
  unknown: 'app',
};

export function serviceForCategory(category: CorrelationCategory): string {
  return SERVICE_BY_CATEGORY[category] || 'app';
}

/** فئة العطل من نوعه وقاعدته — نفس التصنيف المستخدم في المعرفة، مع قاعدة الحفظ صريحة. */
export function categoryOfDefect(input: { kind?: string | null; rule?: string | null }): CorrelationCategory {
  const rule = String(input.rule || '');
  if (rule === 'persist' || rule.startsWith('http:/api/health') || rule.startsWith('http:/api/readiness')) return 'storage';
  if (rule.startsWith('refresh:') || rule.startsWith('oauth-') || rule.startsWith('graph-perm:') || rule.startsWith('metrics-perm:')) return 'authorization';
  if (rule === 'backup-failed' || rule === 'backup-slow' || rule === 'backup-reauth') return 'backup';
  if (rule.startsWith('slow:') || rule.startsWith('client-gateway')) return 'resource';
  switch (String(input.kind || '')) {
    case 'provider': return 'provider';
    case 'performance': return 'resource';
    case 'config': return 'authorization';
    default: return 'unknown';
  }
}

function closestDeploy(incident: IncidentForCorrelation, deploys: DeployEvent[]): { deploy: DeployEvent; deltaMs: number } | null {
  const first = ms(incident.firstAt);
  if (first == null) return null;
  let best: { deploy: DeployEvent; deltaMs: number } | null = null;
  for (const d of deploys) {
    const at = ms(d.at);
    if (at == null || at > first + 60000) continue;
    const delta = first - at;
    if (delta > CORRELATION_POLICY.deployWindowMs) continue;
    if (!best || delta < best.deltaMs) best = { deploy: d, deltaMs: delta };
  }
  return best;
}

function deployHypothesis(incident: IncidentForCorrelation, matched: { deploy: DeployEvent; deltaMs: number }, nowMs: number): CausalHypothesis | null {
  const minutes = Math.max(0, Math.round(matched.deltaMs / 60000));
  let score = matched.deltaMs <= 30 * 60000 ? 55 : matched.deltaMs <= 2 * 3600000 ? 38 : 26;
  const evidence = [`أول ظهور ${incident.firstAt} بعد النشر ${matched.deploy.version} بـ${minutes} دقيقة`];
  if (incident.version && matched.deploy.version && incident.version === matched.deploy.version) {
    score += 20;
    evidence.push(`العطل مسجّل على النسخة المنشورة نفسها ${matched.deploy.version}`);
  }
  if (matched.deploy.status === 'failed') {
    score += 25;
    evidence.push('سجل النشر يقول إن النشر فشل');
  }
  if (matched.deploy.summary) evidence.push(`ملخص النشر: ${clean(matched.deploy.summary)}`);
  if (nowMs && nowMs < Date.parse(incident.firstAt)) return null;
  return {
    id: `deploy:${matched.deploy.version}`,
    kind: 'deploy_regression',
    cause: `تزامن أول ظهور العطل مع النشر ${matched.deploy.version}. هذا ارتباط زمني محتمل، وليس إثباتاً أن النشر هو السبب.`,
    confidence: 'suspected',
    score,
    evidence: evidence.slice(0, CORRELATION_POLICY.maxEvidence).map(clean),
    relatedDeploy: matched.deploy.version,
    relatedSignals: [],
    relatedServices: [],
    recommendedAction: 'راجع فرق النشر وملفات المسار المذكور، وشغّل اختبار انحدار على النسخة السابقة قبل أي تراجع.',
    safeToAutoApply: false,
  };
}

function abnormalSignal(s: TelemetrySignal): boolean {
  if (s.status === 'warn' || s.status === 'critical') return true;
  return typeof s.threshold === 'number' && Number.isFinite(s.value) && s.value >= s.threshold;
}

function signalInWindow(s: TelemetrySignal, incident: IncidentForCorrelation): boolean {
  const at = ms(s.at);
  const first = ms(incident.firstAt);
  if (at == null || first == null) return false;
  const last = ms(incident.lastAt) ?? first;
  return at >= first - CORRELATION_POLICY.telemetryWindowMs && at <= last + CORRELATION_POLICY.telemetryWindowMs;
}

function telemetryHypotheses(incident: IncidentForCorrelation, signals: TelemetrySignal[], service: string): CausalHypothesis[] {
  const relevant = signals
    .filter((s) => abnormalSignal(s) && signalInWindow(s, incident))
    .filter((s) => !s.service || s.service === service || incident.category === 'unknown');
  const groups = new Map<string, TelemetrySignal[]>();
  for (const s of relevant) {
    const key = `${s.service || service}|${s.name}`;
    const list = groups.get(key) || [];
    list.push(s);
    groups.set(key, list);
  }
  const out: CausalHypothesis[] = [];
  for (const [key, list] of groups) {
    const newest = list.slice().sort((a, b) => String(b.at).localeCompare(String(a.at)))[0];
    const exactService = newest.service === service;
    const critical = list.some((s) => s.status === 'critical') || (typeof newest.threshold === 'number' && newest.value >= newest.threshold * 1.25);
    const score = 30 + (exactService ? 20 : 0) + (critical ? 15 : 0) + Math.min(10, list.length * 3);
    const value = `${newest.value}${newest.unit ? ` ${newest.unit}` : ''}`;
    const threshold = typeof newest.threshold === 'number' ? ` (الحد ${newest.threshold}${newest.unit ? ` ${newest.unit}` : ''})` : '';
    out.push({
      id: `signal:${key}`,
      kind: 'telemetry_pressure',
      cause: `إشارة قياس متزامنة: ${clean(newest.name)} = ${clean(value)}${threshold}. قد تفسّر الضغط أو البطء، ولا تثبت وحدها سبب العطل.`,
      confidence: 'suspected',
      score,
      evidence: [`${newest.name}: ${value}${threshold} عند ${newest.at}`, ...(newest.detail ? [clean(newest.detail)] : [])].slice(0, CORRELATION_POLICY.maxEvidence),
      relatedDeploy: null,
      relatedSignals: [newest.name],
      relatedServices: newest.service ? [newest.service] : [service],
      recommendedAction: 'راجع اتجاه الإشارة قبل العطل وبعده، وأعد القياس بعد الخطوة الآمنة؛ لا تغيّر حدود الإنتاج بناءً على قراءة واحدة.',
      safeToAutoApply: false,
    });
  }
  return out;
}

function dependencyHypotheses(incident: IncidentForCorrelation, nodes: ServiceNode[], service: string): { hypotheses: CausalHypothesis[]; evidence: string[] } {
  const byService = new Map(nodes.map((n) => [n.service, n]));
  const out: CausalHypothesis[] = [];
  const notes: string[] = [];
  const direct = byService.get(service);
  const affected = nodes.filter((n) => n.status === 'down' || n.status === 'degraded');
  for (const node of affected) {
    const relevant = node.service === service
      || direct?.dependsOn?.includes(node.service)
      || incident.category === 'unknown';
    if (!relevant) continue;
    const down = node.status === 'down';
    const score = down ? 55 : 38;
    out.push({
      id: `dependency:${node.service}`,
      kind: 'dependency_failure',
      cause: `الخدمة التابعة ${clean(node.label || node.service)} في حالة ${down ? 'توقف' : 'تدهور'}; أي مسار يعتمد عليها قد يفشل بالسبب نفسه.`,
      confidence: 'suspected',
      score,
      evidence: [`${node.service} = ${node.status}`, ...(node.evidence ? [clean(node.evidence)] : [])].slice(0, CORRELATION_POLICY.maxEvidence),
      relatedDeploy: null,
      relatedSignals: [],
      relatedServices: [node.service],
      recommendedAction: `أصلح/تحقّق من ${clean(node.label || node.service)} أولاً، ثم أعد فحص المسار المعطل. لا تُعد محاولة الإجراء التابع قبل سلامة ما يعتمد عليه.`,
      safeToAutoApply: false,
    });
  }
  for (const dep of direct?.dependsOn || []) {
    const node = byService.get(dep);
    if (!node) { notes.push(`الخدمة ${service} تعتمد على ${dep} لكن حالتها غير معلنة`); continue; }
    if (node.status === 'ok') notes.push(`${dep} سليمة عند وقوع العطل — لا دليل على عطل خدمة تابعة من هذه الجهة`);
    else if (node.status === 'unknown') notes.push(`${dep} حالتها غير معروفة — لا تُبنى عليها فرضية مؤكدة`);
  }
  return { hypotheses: out, evidence: notes };
}

function knownPatternHypothesis(incident: IncidentForCorrelation, patterns: KnownPattern[]): CausalHypothesis | null {
  const match = patterns.find((p) => p.fingerprint === incident.key && p.verified && p.verificationEvidence.trim());
  if (!match) return null;
  return {
    id: `known:${match.fingerprint}`,
    kind: 'known_verified_pattern',
    cause: `سابقة متحققة بالبصمة نفسها: ${clean(match.rootCause)}. السابقة دليل للترجيح فقط، وليست إذناً بتنفيذ إصلاح قديم.`,
    confidence: 'suspected',
    score: 35,
    evidence: [`دليل التحقق السابق: ${clean(match.verificationEvidence)}`],
    relatedDeploy: null,
    relatedSignals: [],
    relatedServices: [],
    recommendedAction: 'قارن ظروف الحادثة الحالية بالسابقة، وتحقّق من السبب بدليل جديد قبل أي إجراء.',
    safeToAutoApply: false,
  };
}

export function correlateIncident(
  incident: IncidentForCorrelation,
  deploys: DeployEvent[],
  signals: TelemetrySignal[],
  services: ServiceNode[],
  patterns: KnownPattern[] = [],
  nowMs = Date.now(),
): IncidentCorrelation {
  const category = incident.category || categoryOfDefect({});
  const service = incident.service || serviceForCategory(category);
  const matched = closestDeploy(incident, deploys);
  const hypotheses: CausalHypothesis[] = [];
  if (matched) {
    const h = deployHypothesis(incident, matched, nowMs);
    if (h) hypotheses.push(h);
  }
  hypotheses.push(...telemetryHypotheses(incident, signals, service));
  const dep = dependencyHypotheses(incident, services, service);
  hypotheses.push(...dep.hypotheses);
  const known = knownPatternHypothesis(incident, patterns);
  if (known) hypotheses.push(known);

  const ranked = hypotheses
    .filter((h) => h.score >= CORRELATION_POLICY.minHypothesisScore)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, CORRELATION_POLICY.maxHypotheses);

  const novelty: IncidentCorrelation['novelty'] = ranked.length ? 'correlated' : 'novel';
  if (!ranked.length) {
    const evidence = [
      matched ? `النشر ${matched.deploy.version} وقع قبل العطل لكن خارج نافذة الترجيح` : 'لا نشر جديد داخل نافذة الارتباط',
      'لا إشارة قياس غير طبيعية متزامنة',
      'لا خدمة تابعة معلنة كمعطّلة',
      ...dep.evidence,
    ];
    ranked.push({
      id: 'unknown:insufficient-evidence',
      kind: 'unknown',
      cause: 'لم يوجد دليل كافٍ يحدد السبب الجذري. لن أخترع سبباً ولا أُنفّذ إصلاحاً تخمينياً.',
      confidence: 'unknown',
      score: 0,
      evidence: evidence.slice(0, CORRELATION_POLICY.maxEvidence).map(clean),
      relatedDeploy: null,
      relatedSignals: [],
      relatedServices: [],
      recommendedAction: 'اجمع دليلاً جديداً (أعد إنتاج العطل، افحص السجل الحقيقي، قارن نسخة سابقة) ثم أعد التشخيص.',
      safeToAutoApply: false,
    });
  }

  const deployRelation: IncidentCorrelation['deployRelation'] = matched
    ? 'after_deploy'
    : deploys.some((d) => { const at = ms(d.at); const first = ms(incident.firstAt); return at != null && first != null && at > first; })
      ? 'before_deploy'
      : deploys.length ? 'no_deploy' : 'unknown';

  const summaryAr = novelty === 'novel'
    ? `«${clean(incident.title)}»: عطل جديد بلا دليل كافٍ يربطه بنشر أو إشارة أو خدمة تابعة.`
    : `«${clean(incident.title)}»: ${ranked.length} فرضية مرتبطة بدليل (أعلاها: ${clean(ranked[0].cause)}). كلها محتملة ولا تُنفَّذ تلقائياً.`;

  return {
    incidentKey: incident.key,
    title: clean(incident.title),
    category,
    deployRelation,
    novelty,
    hypotheses: ranked,
    summaryAr,
  };
}

export function correlationSummaryAr(items: IncidentCorrelation[]): string {
  if (!items.length) return 'لا أعطال مفتوحة للربط السببي.';
  const novel = items.filter((i) => i.novelty === 'novel').length;
  const deploy = items.filter((i) => i.deployRelation === 'after_deploy').length;
  return `${items.length} عطلاً مفتوحاً: ${deploy} ظهر بعد نشر، و${novel} بلا دليل كافٍ (مجهول بصراحة). لا سبب مؤكد من الارتباط وحده.`;
}
