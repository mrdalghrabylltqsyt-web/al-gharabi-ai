/**
 * Agent tool permissions. Role access is necessary but never sufficient for
 * sensitive or external side effects. The orchestrator enforces an additional
 * explicit approval/delegation gate before invoking these tools.
 */
export type ToolPermission = 'READ' | 'WRITE' | 'EXECUTE' | 'EXTERNAL_ACTION' | 'SENSITIVE';
export type AgentOperator = 'staff' | 'owner' | 'system';
export interface PermissionDecision {
  allowed: boolean;
  code?: 'OPERATOR_NOT_ALLOWED';
  reason?: string;
}
const OPERATOR_PERMISSIONS: Record<AgentOperator, ReadonlyArray<ToolPermission>> = {
  staff: ['READ', 'EXECUTE'],
  owner: ['READ', 'WRITE', 'EXECUTE', 'EXTERNAL_ACTION', 'SENSITIVE'],
  system: ['READ', 'WRITE', 'EXECUTE'],
};
export function canUseTool(operator: AgentOperator, permission: ToolPermission): PermissionDecision {
  const allowed = OPERATOR_PERMISSIONS[operator] || [];
  if (allowed.includes(permission)) return { allowed: true };
  return {
    allowed: false,
    code: 'OPERATOR_NOT_ALLOWED',
    reason: `صلاحية ${permission} مطلوبة لهذه الأداة، والمُشغّل (${operator}) لا يملكها.`,
  };
}
/**
 * Fail closed: owner role alone is not approval to execute a sensitive tool.
 * The orchestrator checks delegationCheck for both classes; absent an explicit
 * server-side authorization it must leave the task waiting, not run the tool.
 * A YouTube delegation must never authorize unrelated sensitive tools.
 */
export function toolRequiresApproval(permission: ToolPermission): boolean {
  return permission === 'EXTERNAL_ACTION' || permission === 'SENSITIVE';
}
