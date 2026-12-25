import {
  API_PREFIX,
  type ApiResponse,
  type RealtimeAuditLogEvent,
  type UserRole,
} from '@aegis/shared';
import { clientConfig } from '@/lib/config';

export interface AuditVerifyResult {
  valid: boolean;
  checkedCount: number;
  brokenLogId: string | null;
  verifiedAt: string;
}

export interface LiveWorkflowSummary {
  totalWorkflows: number;
  byStatus: Record<string, number>;
  activeCount: number;
  waitingApprovalCount: number;
  completedCount: number;
  failedCount: number;
  recoveringCount: number;
  pendingApprovals: number;
  recentErrors: Array<{
    id: string;
    workflowId: string;
    stepKey: string;
    toolName: string;
    errorMessage: string | null;
    failedAt: string | null;
  }>;
  totalAuditRecords: number | null;
  connectedSocketClients: number;
  capturedAt: string;
}

export interface PersistedWorkflowListItem {
  id: string;
  traceId: string;
  title: string;
  status: string;
  riskLevel: string;
  maxRiskScore: number;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  steps: Array<{ id: string; status: string; stepKey: string; toolName: string }>;
  approvals: Array<{ id: string; status: string }>;
}

export interface PersistedWorkflowTrace {
  workflow: {
    id: string;
    traceId: string;
    title: string;
    userPrompt: string;
    status: string;
    riskLevel: string;
    maxRiskScore: number;
    planHash: string;
    planSummary: string | null;
    modelName: string | null;
    requiresManualReview: boolean;
    failureReason: string | null;
    version: number;
    createdBy: { id: string; name: string; email: string; role: UserRole };
    startedAt: string | null;
    completedAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  summary: {
    activeStepId: string | null;
    activeStepKey: string | null;
    completedStepCount: number;
    totalStepCount: number;
    pendingApprovalCount: number;
    failedStepCount: number;
    checkpointCount: number;
    toolExecutionCount: number;
    compensationCount: number;
    recoveryEventCount: number;
    auditEventCount: number;
    recoveryStatus: string;
  };
  steps: Array<{
    id: string;
    stepKey: string;
    sequenceNo: number;
    toolName: string;
    actionName: string | null;
    description: string;
    status: string;
    riskLevel: string;
    riskScore: number;
    policyDecision: string;
    requiresApproval: boolean;
    attemptCount: number;
    inputPayload: Record<string, unknown> | null;
    outputPayload: Record<string, unknown> | null;
    errorClass: string | null;
    errorCode: string | null;
    errorMessage: string | null;
    externalRefId: string | null;
    startedAt: string | null;
    completedAt: string | null;
    failedAt: string | null;
  }>;
  approvals: Array<{
    id: string;
    stepId: string | null;
    toolName: string;
    status: string;
    riskLevel: string;
    riskScore: number;
    humanSummary: string;
    decisionNote: string | null;
    requiredApprovals: number;
    requestedBy: { id: string; name: string; role: UserRole };
    decidedBy: { id: string; name: string; role: UserRole } | null;
    decidedAt: string | null;
    expiresAt: string;
    createdAt: string;
  }>;
  checkpoints: Array<{
    id: string;
    stepId: string | null;
    checkpointSeq: number;
    phase: string;
    stepStatusAtSnapshot: string;
    attemptNo: number;
    idempotencyKey: string;
    stateHash: string;
    createdAt: string;
  }>;
  toolExecutions: Array<{
    id: string;
    stepId: string;
    toolName: string;
    attemptNo: number;
    status: string;
    idempotencyKey: string;
    externalRefId: string | null;
    durationMs: number | null;
    errorMessage: string | null;
    startedAt: string;
    completedAt: string | null;
  }>;
  compensationLogs: Array<{
    id: string;
    stepId: string | null;
    actionType: string;
    status: string;
    reason: string | null;
    errorMessage: string | null;
    createdAt: string;
    completedAt: string | null;
  }>;
  auditLogs: RealtimeAuditLogEvent[];
}

async function requestJson<T>(
  path: string,
  options: RequestInit & { token?: string } = {},
): Promise<{ data: T; meta?: ApiResponse<T>['meta'] }> {
  const { token, ...rest } = options;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(rest.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${clientConfig.apiUrl}${API_PREFIX}${path}`, {
    ...rest,
    headers,
    cache: 'no-store',
  });

  const payload = (await res.json()) as ApiResponse<T>;
  if (!res.ok || payload.error || payload.data === null) {
    throw new Error(payload.error?.message ?? `Request failed with HTTP ${res.status}`);
  }
  return { data: payload.data, meta: payload.meta };
}

export const auditApi = {
  async listAuditLogs(
    token: string,
    params?: {
      workflowId?: string;
      action?: string;
      actorType?: string;
      search?: string;
      limit?: number;
    },
  ): Promise<{ events: RealtimeAuditLogEvent[]; total: number }> {
    const qs = new URLSearchParams();
    if (params?.workflowId) qs.set('workflowId', params.workflowId);
    if (params?.action) qs.set('action', params.action);
    if (params?.actorType) qs.set('actorType', params.actorType);
    if (params?.search) qs.set('search', params.search);
    if (params?.limit) qs.set('limit', String(params.limit));
    const query = qs.toString() ? `?${qs.toString()}` : '';
    const res = await requestJson<RealtimeAuditLogEvent[]>(`/audit${query}`, { token });
    return {
      events: res.data,
      total: typeof res.meta?.total === 'number' ? res.meta.total : res.data.length,
    };
  },

  async verifyIntegrity(token: string): Promise<AuditVerifyResult> {
    const res = await requestJson<AuditVerifyResult>('/audit/verify', {
      method: 'POST',
      token,
    });
    return res.data;
  },

  async getWorkflowTrace(token: string, workflowId: string): Promise<PersistedWorkflowTrace> {
    const res = await requestJson<PersistedWorkflowTrace>(
      `/audit/workflows/${encodeURIComponent(workflowId)}/trace`,
      { token },
    );
    return res.data;
  },

  async listPersistedWorkflows(token: string): Promise<PersistedWorkflowListItem[]> {
    const res = await requestJson<PersistedWorkflowListItem[]>('/engine/workflows', { token });
    return res.data;
  },

  async getLiveSummary(token: string): Promise<LiveWorkflowSummary> {
    const res = await requestJson<LiveWorkflowSummary>('/monitoring/live-summary', { token });
    return res.data;
  },
};
