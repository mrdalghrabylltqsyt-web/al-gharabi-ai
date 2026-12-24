import { getAgentTool } from './tools';
import type { AgentPlan } from './planner';

export type ExecutionPolicy = 'normal' | 'read_only' | 'no_tools';
const NO_TOOLS = /(لا\s*(?:تعيد\s*)?(?:تشغيل|تشغل|تشغّل|تستخدم|تنفذ|تنفّذ)\s*(?:أي\s*)?(?:أداة|اداة|أدوات|ادوات)|دون\s*(?:تشغيل|استخدام|تنفيذ)\s*(?:أي\s*)?(?:أداة|اداة|أدوات|ادوات)|بدون\s*(?:تشغيل|استخدام)\s*(?:أي\s*)?(?:أداة|اداة|أدوات|ادوات))/i;
const READ_ONLY = /(القراءة\s*فقط|قراءة\s*فقط|read[ -]?only|دون\s*(?:تعديل|كتابة|إرسال|ارسال|نشر)|لا\s*(?:تعدل|تعدّل|ترسل|تنشر))/i;
export function requestedPolicy(task: string, requested: unknown): ExecutionPolicy {
  if (requested !== undefined && requested !== 'normal' && requested !== 'read_only' && requested !== 'no_tools') throw new Error('سياسة التنفيذ غير معروفة.');
  if (requested === 'no_tools' || NO_TOOLS.test(task)) return 'no_tools';
  if (requested === 'read_only' || READ_ONLY.test(task)) return 'read_only';
  return 'normal';
}
/** هل تسمح السياسة بتنفيذ خطوة بهذه الصلاحية؟ بوابة المنسّق نفسها، لا الواجهة فقط. */
export function policyAllowsStep(policy: ExecutionPolicy, permission: string): boolean {
  if (policy === 'no_tools') return false;
  if (policy === 'read_only') return permission === 'READ';
  return true;
}
export function isPlanAllowed(plan: AgentPlan | null, policy: ExecutionPolicy): boolean {
  if (!plan) return false;
  return plan.steps.every((s) => policyAllowsStep(policy, String(getAgentTool(s.toolId)?.permission || '')));
}
export const EXECUTION_POLICY_LABELS_AR: Readonly<Record<ExecutionPolicy, string>> = Object.freeze({
  normal: 'تنفيذ عادي',
  read_only: 'قراءة فقط',
  no_tools: 'بلا أدوات',
});
