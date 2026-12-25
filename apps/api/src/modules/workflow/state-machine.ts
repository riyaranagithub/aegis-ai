import { WorkflowStatus } from '@aegis/shared';
import { ConflictError } from '../../errors/app-error';

const ALLOWED_WORKFLOW_TRANSITIONS: Record<WorkflowStatus, WorkflowStatus[]> = {
  [WorkflowStatus.CREATED]: [WorkflowStatus.PLANNING, WorkflowStatus.READY, WorkflowStatus.CANCELLED],
  [WorkflowStatus.PENDING]: [WorkflowStatus.PLANNING, WorkflowStatus.READY, WorkflowStatus.CANCELLED],
  [WorkflowStatus.PLANNING]: [
    WorkflowStatus.READY,
    WorkflowStatus.PLAN_READY,
    WorkflowStatus.NEEDS_CLARIFICATION,
    WorkflowStatus.POLICY_BLOCKED,
    WorkflowStatus.FAILED,
  ],
  [WorkflowStatus.NEEDS_CLARIFICATION]: [WorkflowStatus.PLANNING, WorkflowStatus.CANCELLED],
  [WorkflowStatus.READY]: [
    WorkflowStatus.RUNNING,
    WorkflowStatus.WAITING_FOR_APPROVAL,
    WorkflowStatus.PAUSED,
    WorkflowStatus.CANCELLED,
  ],
  [WorkflowStatus.PLAN_READY]: [
    WorkflowStatus.READY,
    WorkflowStatus.AWAITING_APPROVAL,
    WorkflowStatus.WAITING_FOR_APPROVAL,
    WorkflowStatus.EXECUTING,
    WorkflowStatus.RUNNING,
    WorkflowStatus.CANCELLED,
  ],
  [WorkflowStatus.WAITING_FOR_APPROVAL]: [
    WorkflowStatus.RUNNING,
    WorkflowStatus.EXECUTING,
    WorkflowStatus.PAUSED,
    WorkflowStatus.REJECTED,
    WorkflowStatus.EXPIRED,
    WorkflowStatus.CANCELLED,
    WorkflowStatus.FAILED,
  ],
  [WorkflowStatus.AWAITING_APPROVAL]: [
    WorkflowStatus.EXECUTING,
    WorkflowStatus.RUNNING,
    WorkflowStatus.PLANNING,
    WorkflowStatus.REJECTED,
    WorkflowStatus.EXPIRED,
    WorkflowStatus.CANCELLED,
  ],
  [WorkflowStatus.RUNNING]: [
    WorkflowStatus.WAITING_FOR_APPROVAL,
    WorkflowStatus.PAUSED,
    WorkflowStatus.COMPLETED,
    WorkflowStatus.COMPENSATING,
    WorkflowStatus.RECOVERING,
    WorkflowStatus.FAILED,
    WorkflowStatus.CANCELLED,
  ],
  [WorkflowStatus.EXECUTING]: [
    WorkflowStatus.AWAITING_APPROVAL,
    WorkflowStatus.WAITING_FOR_APPROVAL,
    WorkflowStatus.PAUSED,
    WorkflowStatus.COMPLETED,
    WorkflowStatus.COMPENSATING,
    WorkflowStatus.FAILED,
    WorkflowStatus.CANCELLED,
  ],
  [WorkflowStatus.PAUSED]: [
    WorkflowStatus.RUNNING,
    WorkflowStatus.EXECUTING,
    WorkflowStatus.READY,
    WorkflowStatus.RECOVERING,
    WorkflowStatus.CANCELLED,
  ],
  [WorkflowStatus.RECOVERING]: [
    WorkflowStatus.READY,
    WorkflowStatus.RUNNING,
    WorkflowStatus.FAILED,
    WorkflowStatus.COMPLETED,
    WorkflowStatus.CANCELLED,
  ],
  [WorkflowStatus.COMPENSATING]: [
    WorkflowStatus.ROLLED_BACK,
    WorkflowStatus.PARTIALLY_ROLLED_BACK,
    WorkflowStatus.COMPENSATION_FAILED,
  ],
  [WorkflowStatus.FAILED]: [
    WorkflowStatus.RECOVERING,
    WorkflowStatus.PLANNING,
    WorkflowStatus.COMPENSATING,
    WorkflowStatus.CANCELLED,
  ],
  [WorkflowStatus.COMPLETED]: [],
  [WorkflowStatus.ROLLED_BACK]: [],
  [WorkflowStatus.PARTIALLY_ROLLED_BACK]: [],
  [WorkflowStatus.COMPENSATION_FAILED]: [],
  [WorkflowStatus.REJECTED]: [],
  [WorkflowStatus.EXPIRED]: [],
  [WorkflowStatus.CANCELLED]: [],
  [WorkflowStatus.POLICY_BLOCKED]: [],
};

export function assertWorkflowTransition(from: WorkflowStatus, to: WorkflowStatus): void {
  const allowed = ALLOWED_WORKFLOW_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    throw new ConflictError(`Invalid workflow transition from "${from}" to "${to}".`);
  }
}
