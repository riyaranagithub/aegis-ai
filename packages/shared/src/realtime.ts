import type { RiskLevel, StepStatus, WorkflowStatus } from './enums';

/**
 * Canonical Socket.IO event names shared between @aegis/api and @aegis/web.
 * Every event is emitted strictly AFTER the underlying PostgreSQL write succeeds.
 */
export const AEGIS_REALTIME_EVENTS = {
  // Client -> Server subscription commands
  SUBSCRIBE_WORKFLOW: 'subscribe:workflow',
  UNSUBSCRIBE_WORKFLOW: 'unsubscribe:workflow',
  SUBSCRIBE_MONITORING: 'subscribe:monitoring',
  SUBSCRIBE_AUDIT: 'subscribe:audit',

  // Server -> Client acknowledgement / errors
  SUBSCRIBED: 'subscribed',
  ACCESS_DENIED: 'access:denied',

  // Server -> Client persisted DB-backed events
  WORKFLOW_UPDATED: 'workflow:updated',
  STEP_UPDATED: 'step:updated',
  APPROVAL_UPDATED: 'approval:updated',
  AUDIT_LOG_CREATED: 'audit:created',
  WORKFLOW_ERROR: 'workflow:error',
  RECOVERY_UPDATED: 'recovery:updated',
  COMPENSATION_UPDATED: 'compensation:updated',
} as const;

export type AuditTraceCategory =
  | 'REQUEST'
  | 'PLAN'
  | 'POLICY'
  | 'APPROVAL'
  | 'EXECUTION'
  | 'CHECKPOINT'
  | 'RETRY'
  | 'ERROR'
  | 'RECOVERY'
  | 'COMPENSATION'
  | 'SYSTEM';

export interface RealtimeWorkflowStepSummary {
  id: string;
  stepKey: string;
  sequenceNo: number;
  toolName: string;
  actionName: string | null;
  status: StepStatus | string;
  riskLevel: RiskLevel | string;
  riskScore: number;
  requiresApproval: boolean;
  attemptCount: number;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  failedAt: string | null;
}

export interface RealtimeWorkflowEvent {
  eventType: string;
  workflowId: string;
  traceId: string;
  title: string;
  status: WorkflowStatus | string;
  riskLevel: RiskLevel | string;
  maxRiskScore: number;
  activeStep: RealtimeWorkflowStepSummary | null;
  completedStepCount: number;
  totalStepCount: number;
  pendingApprovalCount: number;
  failedStepCount: number;
  requiresManualReview: boolean;
  failureReason: string | null;
  version: number;
  updatedAt: string;
  emittedAt: string;
}

export interface RealtimeAuditLogEvent {
  id: string;
  workflowId: string | null;
  actorId: string | null;
  actorType: string;
  actorLabel: string;
  action: string;
  resourceType: string;
  resourceId: string;
  traceId: string | null;
  details: Record<string, unknown>;
  prevHash: string;
  eventHash: string;
  createdAt: string;
}

export interface RealtimeApprovalEvent {
  approvalId: string;
  workflowId: string;
  stepId: string | null;
  status: string;
  riskLevel: string;
  toolName?: string;
  decisionNote?: string | null;
  decidedAt?: string | null;
  emittedAt: string;
}
