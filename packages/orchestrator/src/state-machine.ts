import type { WorkflowStatus } from '@aegis/db';
import { InvalidStateTransitionError } from './errors';

/**
 * Canonical Workflow Execution Engine state machine.
 * Explicitly lists every valid transition; all others are rejected.
 */
export const VALID_WORKFLOW_TRANSITIONS: Record<WorkflowStatus, readonly WorkflowStatus[]> = {
  CREATED: ['PLANNING', 'READY', 'CANCELLED'],
  PENDING: ['PLANNING', 'READY', 'CANCELLED'],
  PLANNING: ['READY', 'PLAN_READY', 'NEEDS_CLARIFICATION', 'POLICY_BLOCKED', 'FAILED', 'CANCELLED'],
  NEEDS_CLARIFICATION: ['PLANNING', 'CANCELLED'],
  READY: ['RUNNING', 'WAITING_FOR_APPROVAL', 'PAUSED', 'CANCELLED'],
  PLAN_READY: ['READY', 'RUNNING', 'WAITING_FOR_APPROVAL', 'AWAITING_APPROVAL', 'CANCELLED'],
  RUNNING: [
    'WAITING_FOR_APPROVAL',
    'PAUSED',
    'COMPLETED',
    'FAILED',
    'CANCELLED',
    'RECOVERING',
    'COMPENSATING',
  ],
  EXECUTING: [
    'WAITING_FOR_APPROVAL',
    'AWAITING_APPROVAL',
    'PAUSED',
    'COMPLETED',
    'FAILED',
    'CANCELLED',
    'COMPENSATING',
  ],
  WAITING_FOR_APPROVAL: ['RUNNING', 'PAUSED', 'CANCELLED', 'REJECTED', 'EXPIRED', 'FAILED'],
  AWAITING_APPROVAL: ['RUNNING', 'EXECUTING', 'PAUSED', 'CANCELLED', 'REJECTED', 'EXPIRED'],
  PAUSED: ['RUNNING', 'READY', 'CANCELLED', 'RECOVERING'],
  RECOVERING: ['READY', 'RUNNING', 'FAILED', 'CANCELLED', 'COMPLETED'],
  COMPENSATING: ['ROLLED_BACK', 'PARTIALLY_ROLLED_BACK', 'COMPENSATION_FAILED'],
  FAILED: ['RECOVERING', 'CANCELLED', 'COMPENSATING', 'PLANNING'],
  COMPLETED: [],
  ROLLED_BACK: [],
  PARTIALLY_ROLLED_BACK: [],
  COMPENSATION_FAILED: [],
  REJECTED: [],
  EXPIRED: [],
  CANCELLED: [],
  POLICY_BLOCKED: [],
};

export function canWorkflowTransition(from: WorkflowStatus, to: WorkflowStatus): boolean {
  const allowed = VALID_WORKFLOW_TRANSITIONS[from] ?? [];
  return allowed.includes(to);
}

export function assertWorkflowTransition(from: WorkflowStatus, to: WorkflowStatus): void {
  if (!canWorkflowTransition(from, to)) {
    throw new InvalidStateTransitionError(from, to, 'Workflow');
  }
}

export const TERMINAL_WORKFLOW_STATES: ReadonlySet<WorkflowStatus> = new Set([
  'COMPLETED',
  'ROLLED_BACK',
  'PARTIALLY_ROLLED_BACK',
  'COMPENSATION_FAILED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED',
  'POLICY_BLOCKED',
]);
