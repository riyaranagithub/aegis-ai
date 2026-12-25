export const API_VERSION = 'v1';
export const API_PREFIX = `/api/${API_VERSION}`;

export const HEADERS = {
  IDEMPOTENCY_KEY: 'idempotency-key',
  REQUEST_ID: 'x-request-id',
} as const;

export const SOCKET_EVENTS = {
  WORKFLOW_STATUS_CHANGED: 'workflow:status_changed',
  WORKFLOW_PLAN_READY: 'workflow:plan_ready',
  APPROVAL_REQUIRED: 'approval:required',
  APPROVAL_RESOLVED: 'approval:resolved',
  STEP_STATUS_CHANGED: 'step:status_changed',
  LOG_APPENDED: 'log:appended',
  COMPENSATION_UPDATED: 'compensation:updated',
  MANUAL_REVIEW_ALERT: 'alert:manual_review',
} as const;
