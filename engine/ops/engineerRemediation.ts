/**
 * Engineer v3 — dependency-aware remediation ordering (2026-12-24).
 *
 * الخطة تُرتَّب باحترام الاعتماديات: لا يُعاد إجراء تابع قبل سلامة ما يعتمد عليه،
 * والعطل الذي يحتاج المالك/مهندس الكود يبقى بوابة لا تُتجاوَز. الدورة في الاعتماديات
 * تُعلن وتُحجب كاملة بدل اختيار ترتيب عشوائي. لا تنفيذ هنا — ترتيب ومراجعة فقط.
 *
 * منطق صافٍ: لا شبكة، لا ساعة، ولا أسرار.
 */
import type { RepairActionKind } from './repairCycle';

export type RemediationTaskKind = RepairActionKind | 'developer';

export interface RemediationTask {
  id: string;
  title: string;
  service: string;
  action: RemediationTaskKind;
  safe: boolean;
  requiresOwner?: boolean;
  /** معرفات مهام يجب أن تسبق هذه المهمة. */
  dependsOn?: string[];
  /** أقل رقم = أعلى أولوية بين المهام المستقلة. */
  priority?: number;
  reason?: string;
  evidence?: string[];
}

export interface PlannedRemediation {
  order: number;
  id: string;
  title: string;
  service: string;
  action: RemediationTaskKind;
  safe: boolean;
  requiresOwner: boolean;
  autoExecute: false;
  reason: string;
  dependencies: string[];
}

export type RemediationBlockReason = 'cycle' | 'missing_dependency' | 'owner_gated_dependency' | 'developer_gated_dependency' | 'unsafe' | 'duplicate' | 'cap';

export interface BlockedRemediation {
  id: string;
  title: string;
  reason: RemediationBlockReason;
  detail: string;
}

export interface RemediationPlan {
  ordered: PlannedRemediation[];
  executable: PlannedRemediation[];
  gated: PlannedRemediation[];
  blocked: BlockedRemediation[];
  cycles: string[][];
  policy: { autoExecute: false; ownerApprovalRequired: boolean; maxSteps: number };
  summaryAr: string;
}

export const REMEDIATION_POLICY = Object.freeze({
  maxSteps: 25,
});

const clean = (value: string): string => String(value || '')
  .replace(/(Bearer\s+)\S+/gi, '$1[REDACTED]')
  .replace(/((?:token|secret|password|api[_-]?key)\s*[=:]\s*)[^\s,;]+/gi, '$1[REDACTED]')
  .slice(0, 240);

function findCycles(ids: string[], deps: Map<string, string[]>): string[][] {
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    color.set(id, 1);
    stack.push(id);
    for (const dep of deps.get(id) || []) {
      if (!deps.has(dep)) continue;
      const c = color.get(dep) || 0;
      if (c === 0) visit(dep);
      else if (c === 1) {
        const start = stack.lastIndexOf(dep);
        const cycle = stack.slice(start >= 0 ? start : 0).concat(dep);
        const key = [...cycle].sort().join('|');
        if (!seen.has(key)) { seen.add(key); cycles.push(cycle); }
      }
    }
    stack.pop();
    color.set(id, 2);
  };
  for (const id of ids) if ((color.get(id) || 0) === 0) visit(id);
  return cycles;
}

function topoSort(tasks: RemediationTask[], deps: Map<string, string[]>, excluded: Set<string>): RemediationTask[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const pending = new Map<string, number>();
  const children = new Map<string, string[]>();
  for (const t of tasks) {
    if (excluded.has(t.id)) continue;
    const valid = (deps.get(t.id) || []).filter((d) => byId.has(d) && !excluded.has(d));
    pending.set(t.id, valid.length);
    for (const d of valid) children.set(d, [...(children.get(d) || []), t.id]);
  }
  const rank = (t: RemediationTask) => Number.isFinite(t.priority) ? Number(t.priority) : 100;
  const ready = tasks.filter((t) => !excluded.has(t.id) && pending.get(t.id) === 0)
    .sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
  const out: RemediationTask[] = [];
  while (ready.length) {
    const t = ready.shift()!;
    out.push(t);
    for (const child of children.get(t.id) || []) {
      const n = (pending.get(child) || 0) - 1;
      pending.set(child, n);
      if (n === 0) {
        const node = byId.get(child);
        if (node) {
          ready.push(node);
          ready.sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
        }
      }
    }
  }
  return out;
}

function gatedAncestor(task: RemediationTask, byId: Map<string, RemediationTask>, memo: Map<string, string | null>): string | null {
  if (memo.has(task.id)) return memo.get(task.id) || null;
  memo.set(task.id, null);
  for (const depId of task.dependsOn || []) {
    const dep = byId.get(depId);
    if (!dep) continue;
    if (!dep.safe) { memo.set(task.id, depId); return depId; }
    if (dep.requiresOwner) { memo.set(task.id, depId); return depId; }
    const up = gatedAncestor(dep, byId, memo);
    if (up) { memo.set(task.id, up); return up; }
  }
  return null;
}

export function planRemediation(tasks: RemediationTask[], opts: { maxSteps?: number } = {}): RemediationPlan {
  const cap = Math.max(1, Math.min(REMEDIATION_POLICY.maxSteps, Math.floor(Number.isFinite(opts.maxSteps) ? Number(opts.maxSteps) : REMEDIATION_POLICY.maxSteps)));
  const blocked: BlockedRemediation[] = [];
  const byId = new Map<string, RemediationTask>();
  for (const raw of tasks) {
    const id = clean(raw.id).slice(0, 80);
    if (!id || byId.has(id)) { blocked.push({ id: id || '(بلا معرف)', title: clean(raw.title), reason: 'duplicate', detail: 'معرّف مكرر أو فارغ — لا يُرتَّب مرتين.' }); continue; }
    byId.set(id, { ...raw, id, title: clean(raw.title), service: clean(raw.service), reason: raw.reason ? clean(raw.reason) : '', evidence: (raw.evidence || []).slice(0, 3).map(clean), dependsOn: (raw.dependsOn || []).map((d) => clean(d)).filter(Boolean) });
  }
  const list = [...byId.values()];
  const deps = new Map<string, string[]>(list.map((t) => [t.id, [...new Set(t.dependsOn || [])]]));
  const cycles = findCycles(list.map((t) => t.id), deps);
  const cycleIds = new Set(cycles.flat());
  for (const cycle of cycles) {
    blocked.push({ id: cycle[0], title: byId.get(cycle[0])?.title || cycle[0], reason: 'cycle', detail: `دورة اعتماديات: ${cycle.join(' ← ')} — لا ترتيب آمن، تُحجب كلها.` });
  }

  const missing = new Set<string>();
  for (const t of list) {
    const bad = (deps.get(t.id) || []).filter((d) => !byId.has(d));
    if (bad.length) {
      missing.add(t.id);
      blocked.push({ id: t.id, title: t.title, reason: 'missing_dependency', detail: `اعتمادية غير موجودة: ${bad.join('، ')}` });
    }
  }

  // تابع لدورة لا يُنفَّذ كذلك: لا يجوز اعتباره مستقلاً بعد إسقاط سلفه.
  const cycleDependent = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of list) {
      if (cycleIds.has(t.id) || cycleDependent.has(t.id) || missing.has(t.id)) continue;
      if ((deps.get(t.id) || []).some((d) => cycleIds.has(d) || cycleDependent.has(d))) {
        cycleDependent.add(t.id);
        blocked.push({ id: t.id, title: t.title, reason: 'cycle', detail: 'يعتمد على عضو في دورة اعتماديات أو على تابع لها — لا ترتيب آمن.' });
        grew = true;
      }
    }
  }

  const memo = new Map<string, string | null>();
  const gatedDependency = new Map<string, string>();
  for (const t of list) {
    if (cycleIds.has(t.id) || cycleDependent.has(t.id) || missing.has(t.id)) continue;
    const g = gatedAncestor(t, byId, memo);
    if (g) {
      gatedDependency.set(t.id, g);
      const gate = byId.get(g);
      const reason: RemediationBlockReason = gate?.requiresOwner || gate?.action === 'owner' ? 'owner_gated_dependency' : 'developer_gated_dependency';
      blocked.push({ id: t.id, title: t.title, reason, detail: `يعتمد على «${gate?.title || g}» الذي لا يُنفَّذ آلياً.` });
    }
  }

  const eligible = list.filter((t) => !cycleIds.has(t.id) && !cycleDependent.has(t.id) && !missing.has(t.id) && !gatedDependency.has(t.id));
  const sorted = topoSort(eligible, deps, new Set());
  const ordered: PlannedRemediation[] = [];
  const executable: PlannedRemediation[] = [];
  const gated: PlannedRemediation[] = [];
  for (const t of sorted) {
    if (ordered.length >= cap) { blocked.push({ id: t.id, title: t.title, reason: 'cap', detail: `تجاوز سقف ${cap} خطوة — يُرتَّب في مراجعة تالية.` }); continue; }
    const item: PlannedRemediation = {
      order: ordered.length + 1,
      id: t.id,
      title: t.title,
      service: t.service,
      action: t.action,
      safe: t.safe,
      requiresOwner: t.requiresOwner === true || !t.safe,
      autoExecute: false,
      reason: t.reason || (t.safe ? 'إجراء آمن بعد سلامة اعتمادياته' : 'يحتاج مراجعة/موافقة قبل التنفيذ'),
      dependencies: deps.get(t.id) || [],
    };
    ordered.push(item);
    if (t.safe && !item.requiresOwner) executable.push(item);
    else gated.push(item);
  }
  for (const t of list) {
    if (t.safe || cycleIds.has(t.id) || cycleDependent.has(t.id) || missing.has(t.id) || gatedDependency.has(t.id)) continue;
    if (!ordered.some((x) => x.id === t.id)) blocked.push({ id: t.id, title: t.title, reason: 'unsafe', detail: 'غير آمن أو بيد المالك/مهندس الكود — لا يُرتَّب للتنفيذ التلقائي.' });
  }

  const summaryAr = !list.length
    ? 'لا مهام إصلاح مفتوحة.'
    : executable.length
      ? `خطة آمنة من ${executable.length} خطوة قابلة للتنفيذ، ${gated.length} بوابة تحتاج موافقة، و${blocked.length} محجوبة بدليل.`
      : `لا خطوة آمنة قابلة للتنفيذ الآن: ${gated.length} بوابة و${blocked.length} محجوبة.`;

  return {
    ordered,
    executable,
    gated,
    blocked,
    cycles,
    policy: { autoExecute: false, ownerApprovalRequired: gated.length > 0 || blocked.length > 0, maxSteps: cap },
    summaryAr,
  };
}
