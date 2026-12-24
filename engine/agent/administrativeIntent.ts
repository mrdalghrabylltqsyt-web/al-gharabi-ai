import type { AgentPlan } from './planner';

/** Narrow, explicit administrative read intents. No marketing or write tools. */
export type AdministrativeIntent = 'previous_task' | 'jobs_read' | 'system_read' | null;
export function administrativeIntent(input: string): AdministrativeIntent {
  const t = String(input || '').normalize('NFKC').replace(/[\u064B-\u065F]/g, '').toLowerCase();
  if (/(آخر|اخر|السابقة|السابق|الماضية|الماضي|previous|last)[^\n]{0,60}(مهمة|مهام|نتائج|تقرير)|(نتائج|تقرير)[^\n]{0,60}(آخر|اخر|السابقة|السابق|previous|last)/i.test(t)) return 'previous_task';
  if (/(اعرض|أعرض|اريد|أريد|اقرأ|قراءة|شوف|وريني|هات|قائمة|ما هي|شنو)[^\n]{0,70}(المهام|مهام|الوظائف|الطابور)|(المهام|مهام)[^\n]{0,50}(المعلقة|المفتوحة|المتأخرة)/i.test(t) && !/(أنشئ|انشئ|اضف|أضف|نفذ|نفّذ|اعتمد|احذف)/.test(t)) return 'jobs_read';
  if (/(حالة|صحة|وضع)[^\n]{0,30}(النظام|السيستم)|(افحص|فحص)[^\n]{0,20}(حالة النظام|صحة النظام)/.test(t)) return 'system_read';
  return null;
}
export function administrativePlan(intent: AdministrativeIntent): AgentPlan | null {
  if (intent === 'previous_task') return null; // Served from stored evidence, never an execution plan.
  if (intent === 'jobs_read') return { kind: 'jobs', primaryToolId: 'jobs_list', summary: 'قراءة المهام دون إنشاء أو تعديل', steps: [{ toolId: 'jobs_list', label: 'قائمة المهام', args: {} }], requiresAi: false, requiresApproval: false, reason: 'طلب إداري للقراءة فقط' };
  if (intent === 'system_read') return { kind: 'status', primaryToolId: 'system_health', summary: 'قراءة صحة النظام دون تنفيذ تحقق', steps: [{ toolId: 'system_health', label: 'حالة النظام', args: {} }], requiresAi: false, requiresApproval: false, reason: 'طلب إداري للقراءة فقط' };
  return null;
}
