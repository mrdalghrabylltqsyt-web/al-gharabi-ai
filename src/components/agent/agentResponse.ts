export type AgentTaskResponse = { kind: 'task'; task: { id: string; task: string; status: string; [key: string]: any } };
export type AgentResponse = AgentTaskResponse
  | { kind: 'report'; task?: never; report: any; source: string; toolsExecutedForReport: number }
  | { kind: 'tasks'; task?: never; tasks: any[]; source: string }
  | { kind: 'status'; task?: never; status: any; source: string };

export function classifyAgentResponse(response: any): AgentResponse {
  if (!response || response.success !== true) throw new Error('لم يؤكد الخادم نجاح الطلب.');
  if (response.task && typeof response.task.id === 'string' && typeof response.task.task === 'string' && typeof response.task.status === 'string') return { kind: 'task', task: response.task };
  if (response.source === 'stored_task_only' && response.report && response.toolsExecutedForReport === 0) return { kind: 'report', report: response.report, source: response.source, toolsExecutedForReport: 0 };
  if (response.source === 'stored_tasks_only' && Array.isArray(response.tasks)) return { kind: 'tasks', tasks: response.tasks, source: response.source };
  if (response.source === 'agent_status_only' && response.status && typeof response.status === 'object') return { kind: 'status', status: response.status, source: response.source };
  throw new Error('استجابة غير معروفة من الخادم؛ لم تُسجل مهمة جديدة.');
}

/** حالة كل خطوة كما تُعرض للمالك: مخططة/نُفذت/متحققة/لم تُنفَّذ/مرفوضة/فشلت. */
export type AgentStepState = 'planned' | 'executed' | 'verified' | 'skipped' | 'denied' | 'failed';
export const AGENT_STEP_STATE_LABELS_AR: Readonly<Record<AgentStepState, string>> = Object.freeze({
  planned: 'مخططة',
  executed: 'نُفذت',
  verified: 'متحققة',
  skipped: 'لم تُنفَّذ',
  denied: 'مرفوضة',
  failed: 'فشلت',
});
export interface AgentStepView { index: number; toolId: string; label: string; state: AgentStepState; }

/**
 * يشتقّ حالة العرض لكل خطوة من الخطة مقابل سجل التنفيذ الحقيقي فقط.
 * لا يخترع تنفيذاً: خطوة بلا سجل بعد انتهاء المهمة = لم تُنفَّذ، والرفض من
 * الصلاحية أو السياسة يُعرض مرفوضاً لا فاشلاً.
 */
export function agentStepStatuses(task: any): AgentStepView[] {
  const steps: any[] = Array.isArray(task?.plan?.steps) ? task.plan.steps : [];
  const journal: any[] = Array.isArray(task?.journal) ? task.journal : [];
  const finished = Boolean(task?.status) && !['queued', 'planning', 'executing'].includes(task.status);
  const primary = task?.plan?.primaryToolId;
  return steps.map((step, index) => {
    const base = { index, toolId: String(step?.toolId || ''), label: String(step?.label || step?.toolId || '') };
    // السجل يحمل رقم الخطوة؛ عند غيابه نطابق أول سجل لنفس الأداة.
    const entry = journal.find((e) => e && e.step === index) || journal.find((e) => e && e.toolId === base.toolId);
    if (!entry) return { ...base, state: (finished ? 'skipped' : 'planned') as AgentStepState };
    if (entry.ok === true) return { ...base, state: (task?.verified === true && base.toolId === primary ? 'verified' : 'executed') as AgentStepState };
    if (entry.code === 'PERMISSION_DENIED' || entry.code === 'POLICY_DENIED') return { ...base, state: 'denied' as AgentStepState };
    return { ...base, state: 'failed' as AgentStepState };
  });
}
