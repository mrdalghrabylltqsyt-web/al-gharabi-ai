/** Agent tool permissions. Sensitive actions require a separate owner-confirmed route. */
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
/** Role entitlement is not execution approval. Sensitive actions must never use external delegation. */
export function canUseTool(operator: AgentOperator, permission: ToolPermission): PermissionDecision {
  if (permission === 'SENSITIVE') {
    return {
      allowed: false,
      code: 'OPERATOR_NOT_ALLOWED',
      reason: 'العمليات الحساسة محجوبة من مسار الوكيل التلقائي وتحتاج تأكيد المالك عبر مسار مستقل.',
    };
  }
  const allowed = OPERATOR_PERMISSIONS[operator] || [];
  if (allowed.includes(permission)) return { allowed: true };
  return {
    allowed: false,
    code: 'OPERATOR_NOT_ALLOWED',
    reason: `صلاحية ${permission} مطلوبة لهذه الأداة، والمُشغّل (${operator}) لا يملكها.`,
  };
}
/** External actions require scoped delegation; sensitive actions are denied earlier. */
export function toolRequiresApproval(permission: ToolPermission): boolean {
  return permission === 'EXTERNAL_ACTION' || permission === 'SENSITIVE';
}
