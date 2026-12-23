import { getAgentTool } from './tools';
import type { AgentPlan } from './planner';
/** A replay cannot inherit a prior approval or duplicate a side effect. */
export function canReplayWithoutNewAuthorization(plan: AgentPlan | null | undefined): boolean {
  return Boolean(plan && plan.steps.length > 0 && plan.steps.every((step) => getAgentTool(step.toolId)?.permission === 'READ'));
}
