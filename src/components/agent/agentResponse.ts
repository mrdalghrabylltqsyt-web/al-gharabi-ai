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
