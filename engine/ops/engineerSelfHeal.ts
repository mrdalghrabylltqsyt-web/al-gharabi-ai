/**
 * ضوابط الإصلاح الذاتي (المرحلة 2) — منطق صافٍ يفرض القائمة البيضاء قبل أي إجراء.
 *
 * القاعدة: المهندس ينفّذ فقط ما في القائمة البيضاء الصريحة. كل ما يمسّ إعداداً أو
 * سرّاً أو مخططاً أو بيانات أو نشراً/دمجاً/ترقية يبقى **اقتراحاً** بانتظار المالك.
 * فوق ذلك: مفتاح إيقاف، سقف محاولات لكل عطل، وقاطع دائرة عند تكرار الفشل — فلا
 * حلقة إصلاح لا نهائية.
 */
import { SAFE_REPAIR_ACTIONS, isSafeRepairAction, type RepairActionKind } from './repairCycle';

/** ما ينفّذه المهندس بنفسه. مصدره الوحيد `SAFE_REPAIR_ACTIONS`. */
export const ENGINEER_EXECUTABLE_ACTIONS: readonly RepairActionKind[] = SAFE_REPAIR_ACTIONS;

/** ما لا ينفّذه أبداً ويُعرض على المالك كاقتراح صريح. */
export const ENGINEER_PROPOSAL_ACTIONS = Object.freeze([
  'owner', 'developer',
  'change_env', 'change_secret', 'change_schema', 'delete_data', 'deploy', 'merge', 'upgrade_plan',
] as const);
export type EngineerProposalAction = (typeof ENGINEER_PROPOSAL_ACTIONS)[number];

export type EngineerActionMode = 'execute' | 'propose' | 'deny';

export function classifyEngineerAction(action: unknown): EngineerActionMode {
  if (isSafeRepairAction(action)) return 'execute';
  if (ENGINEER_PROPOSAL_ACTIONS.includes(String(action) as EngineerProposalAction)) return 'propose';
  return 'deny';
}

export const ENGINEER_SAFETY_POLICY = Object.freeze({
  /** محاولات لكل عطل قبل التصعيد. */
  maxAttemptsPerKey: 3,
  /** إجراءات في الساعة (سقف عام). */
  maxActionsPerHour: 12,
  /** فشل متتالٍ يفتح القاطع. */
  breakerFailureThreshold: 5,
  /** مدة فتح القاطع. */
  breakerPauseMs: 60 * 60 * 1000,
  /** لا إجراء ثقيل تحت ضغط الخطة الحرج. */
  heavyDeferUnderPressure: true,
});

export interface EngineerOwnerProposal {
  id: string;
  action: EngineerProposalAction | string;
  title: string;
  detail: string;
  evidence: string[];
  createdAt: string;
  requiresOwnerApproval: true;
  executable: false;
}

export interface EngineerSafetyState {
  /** مفتاح إيقاف المالك: true = لا إجراء تلقائي إطلاقاً. */
  killSwitch: boolean;
  /** القاطع مفتوح حتى هذا الوقت (0 = مغلق). */
  pausedUntilMs: number;
  consecutiveFailures: number;
  attemptsByKey: Record<string, number>;
  actions: number[];
  proposals: EngineerOwnerProposal[];
  lastOutcome: 'ok' | 'failed' | null;
  lastOutcomeAt: string | null;
}

export function emptyEngineerSafety(): EngineerSafetyState {
  return { killSwitch: false, pausedUntilMs: 0, consecutiveFailures: 0, attemptsByKey: {}, actions: [], proposals: [], lastOutcome: null, lastOutcomeAt: null };
}

export function normalizeEngineerSafety(raw: any): EngineerSafetyState {
  const base = emptyEngineerSafety();
  if (!raw || typeof raw !== 'object') return base;
  const attempts: Record<string, number> = {};
  if (raw.attemptsByKey && typeof raw.attemptsByKey === 'object') {
    for (const [k, v] of Object.entries(raw.attemptsByKey)) if (Number.isFinite(Number(v))) attempts[String(k).slice(0, 120)] = Math.max(0, Number(v));
  }
  const proposals: EngineerOwnerProposal[] = Array.isArray(raw.proposals)
    ? raw.proposals.filter((p: any) => p && typeof p.id === 'string').slice(-20).map((p: any) => ({
      id: String(p.id), action: String(p.action || 'owner').slice(0, 40), title: String(p.title || '').slice(0, 160),
      detail: String(p.detail || '').slice(0, 400), evidence: Array.isArray(p.evidence) ? p.evidence.map((e: any) => String(e).slice(0, 200)).slice(0, 5) : [],
      createdAt: String(p.createdAt || new Date(0).toISOString()), requiresOwnerApproval: true as const, executable: false as const,
    }))
    : [];
  return {
    killSwitch: raw.killSwitch === true,
    pausedUntilMs: Number.isFinite(Number(raw.pausedUntilMs)) ? Math.max(0, Number(raw.pausedUntilMs)) : 0,
    consecutiveFailures: Math.max(0, Number(raw.consecutiveFailures) || 0),
    attemptsByKey: attempts,
    actions: Array.isArray(raw.actions) ? raw.actions.filter((x: any) => Number.isFinite(x)).slice(-50) : [],
    proposals,
    lastOutcome: raw.lastOutcome === 'ok' || raw.lastOutcome === 'failed' ? raw.lastOutcome : null,
    lastOutcomeAt: typeof raw.lastOutcomeAt === 'string' ? raw.lastOutcomeAt : null,
  };
}

export interface EngineerSafetyGateInput {
  action: unknown;
  incidentKey?: string;
  heavy?: boolean;
  pressureCritical?: boolean;
  nowMs: number;
}

export interface EngineerSafetyGateResult {
  allow: boolean;
  mode: EngineerActionMode;
  reason: string;
}

/** البوابة الوحيدة قبل أي إجراء: قائمة بيضاء ← مفتاح إيقاف ← قاطع ← سقف محاولات/ساعة. */
export function engineerSafetyGate(state: EngineerSafetyState, input: EngineerSafetyGateInput): EngineerSafetyGateResult {
  const mode = classifyEngineerAction(input.action);
  if (mode === 'deny') return { allow: false, mode, reason: `إجراء غير معروف «${String(input.action).slice(0, 40)}» — لا يُنفَّذ.` };
  if (mode === 'propose') return { allow: false, mode, reason: 'يحتاج موافقة المالك — اقتراح فقط.' };
  if (state.killSwitch) return { allow: false, mode, reason: 'مفتاح إيقاف المالك مفعّل.' };
  if (state.pausedUntilMs > input.nowMs) {
    return { allow: false, mode, reason: `قاطع الدائرة مفتوح حتى ${new Date(state.pausedUntilMs).toISOString()} بعد ${state.consecutiveFailures} فشل متتالٍ.` };
  }
  if (input.incidentKey && (state.attemptsByKey[input.incidentKey] || 0) >= ENGINEER_SAFETY_POLICY.maxAttemptsPerKey) {
    return { allow: false, mode, reason: `بلغ سقف المحاولات (${ENGINEER_SAFETY_POLICY.maxAttemptsPerKey}) لهذا العطل.` };
  }
  const lastHour = state.actions.filter((t) => input.nowMs - t < 3_600_000).length;
  if (lastHour >= ENGINEER_SAFETY_POLICY.maxActionsPerHour) return { allow: false, mode, reason: 'بلغ سقف الإجراءات في الساعة.' };
  if (input.heavy && input.pressureCritical && ENGINEER_SAFETY_POLICY.heavyDeferUnderPressure) {
    return { allow: false, mode, reason: 'إصلاح ثقيل مؤجَّل تحت ضغط الخطة المجانية.' };
  }
  return { allow: true, mode, reason: 'مسموح ضمن القائمة البيضاء.' };
}

/** يسجّل نتيجة إجراء: يصفّر القاطع عند النجاح، ويفتحه بعد فشل متتالٍ. */
export function recordEngineerSafetyOutcome(state: EngineerSafetyState, input: {
  ok: boolean; action: unknown; incidentKey?: string; nowMs: number;
}): EngineerSafetyState {
  const at = new Date(input.nowMs).toISOString();
  const actions = [...state.actions, input.nowMs].slice(-50);
  if (classifyEngineerAction(input.action) === 'execute') {
    state.actions = actions;
    if (input.incidentKey) state.attemptsByKey[input.incidentKey] = (state.attemptsByKey[input.incidentKey] || 0) + 1;
  }
  state.lastOutcome = input.ok ? 'ok' : 'failed';
  state.lastOutcomeAt = at;
  if (input.ok) {
    state.consecutiveFailures = 0;
  } else {
    state.consecutiveFailures += 1;
    if (state.consecutiveFailures >= ENGINEER_SAFETY_POLICY.breakerFailureThreshold) {
      state.pausedUntilMs = input.nowMs + ENGINEER_SAFETY_POLICY.breakerPauseMs;
      state.consecutiveFailures = 0;
    }
  }
  return state;
}

/** اقتراح بيد المالك — لا يُنفَّذ ولا يُعرض كإجراء متاح. */
export function buildOwnerProposal(input: {
  action: unknown; title: string; detail: string; evidence?: string[]; nowMs: number; id: string;
}): EngineerOwnerProposal {
  return {
    id: String(input.id),
    action: String(input.action || 'owner').slice(0, 40),
    title: String(input.title || '').slice(0, 160),
    detail: String(input.detail || '').slice(0, 400),
    evidence: (input.evidence || []).map((e) => String(e).slice(0, 200)).slice(0, 5),
    createdAt: new Date(input.nowMs).toISOString(),
    requiresOwnerApproval: true,
    executable: false,
  };
}

/** يضيف اقتراحاً بلا تكرار (نفس العنوان) ويحتفظ بآخر 20. */
export function addOwnerProposal(state: EngineerSafetyState, proposal: EngineerOwnerProposal): boolean {
  if (state.proposals.some((p) => p.title === proposal.title && p.action === proposal.action)) return false;
  state.proposals = [...state.proposals, proposal].slice(-20);
  return true;
}

/** ارتفاع مفاجئ في الأخطاء: عدد أخطاء الدقيقة مقابل خط أساس. */
export function detectErrorSpike(input: {
  errorsLastMinute: number; baselinePerMinute: number; minAbsolute?: number; factor?: number;
}): { spike: boolean; severity: 'warning' | 'critical' | null; detail: string } {
  const minAbsolute = input.minAbsolute ?? 5;
  const factor = input.factor ?? 3;
  const errors = Math.max(0, Number(input.errorsLastMinute) || 0);
  const baseline = Math.max(0, Number(input.baselinePerMinute) || 0);
  if (errors < minAbsolute) return { spike: false, severity: null, detail: `أخطاء الدقيقة ${errors} تحت الحد المطلق ${minAbsolute}` };
  if (errors <= baseline * factor) return { spike: false, severity: null, detail: `أخطاء الدقيقة ${errors} ضمن ${factor}× خط الأساس ${baseline}` };
  return { spike: true, severity: errors >= minAbsolute * 4 ? 'critical' : 'warning', detail: `أخطاء الدقيقة ${errors} مقابل خط أساس ${baseline} (≥${factor}×)` };
}

export function summarizeEngineerSafety(state: EngineerSafetyState, nowMs: number) {
  return {
    killSwitch: state.killSwitch,
    breakerOpen: state.pausedUntilMs > nowMs,
    pausedUntil: state.pausedUntilMs > nowMs ? new Date(state.pausedUntilMs).toISOString() : null,
    consecutiveFailures: state.consecutiveFailures,
    actionsLastHour: state.actions.filter((t) => nowMs - t < 3_600_000).length,
    proposals: state.proposals.slice(-10),
    policy: {
      executable: [...ENGINEER_EXECUTABLE_ACTIONS],
      proposalOnly: [...ENGINEER_PROPOSAL_ACTIONS],
      maxAttemptsPerKey: ENGINEER_SAFETY_POLICY.maxAttemptsPerKey,
      maxActionsPerHour: ENGINEER_SAFETY_POLICY.maxActionsPerHour,
      breakerFailureThreshold: ENGINEER_SAFETY_POLICY.breakerFailureThreshold,
      breakerPauseMinutes: ENGINEER_SAFETY_POLICY.breakerPauseMs / 60000,
    },
  };
}
