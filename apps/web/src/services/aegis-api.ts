import {
  API_PREFIX,
  type ApiResponse,
  type RealtimeAuditLogEvent,
  type UserRole,
} from '@aegis/shared';
import { clientConfig } from '@/lib/config';
import type {
  AuditVerifyResult,
  LiveWorkflowSummary,
  PersistedWorkflowListItem,
  PersistedWorkflowTrace,
} from './audit-api';

export class AegisApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, status: number, code = 'API_ERROR', details?: unknown) {
    super(message);
    this.name = 'AegisApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface AuthSessionResponse {
  accessToken: string;
  user: AuthUser;
}

export interface PlannedStepDto {
  stepKey: string;
  sequenceNo: number;
  dependsOnKeys: string[];
  toolName: string;
  action?: string;
  description: string;
  arguments: Record<string, unknown>;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  requiresApproval: boolean;
  reversibility?: string;
  rationale?: string;
}

export interface AgentPlanResponse {
  plan: {
    title: string;
    userIntent: string;
    intentCategory: string;
    summary?: string;
    overallRiskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    clarificationNeeded: boolean;
    clarificationQuestion?: string | null;
    missingInformation: string[];
    extractedEntities: Record<string, unknown>;
    steps: PlannedStepDto[];
  };
  provider: 'gemini' | 'mock';
  model: string;
  executionMode: 'PLANNING_ONLY';
  note: string;
}

export interface CreateEngineWorkflowPayload {
  title: string;
  userPrompt: string;
  idempotencyKey?: string;
  steps: Array<{
    stepKey: string;
    sequenceNo: number;
    dependsOnKeys: string[];
    toolName: string;
    actionName?: string;
    description: string;
    inputPayload: Record<string, unknown>;
    reversibility: 'COMPENSATABLE' | 'SEMI_REVERSIBLE' | 'NON_REVERSIBLE';
    riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
    riskScore: number;
    policyDecision: 'AUTO_ALLOW' | 'REQUIRE_APPROVAL' | 'REQUIRE_DUAL_APPROVAL' | 'DENY';
    requiresApproval: boolean;
  }>;
}

export interface ToolInfoDto {
  name: string;
  description: string;
  category: string;
  reversibility: string;
  baseRiskScore: number;
  enabled: boolean;
}

export interface ProviderStatusDto {
  providerMode: string;
  simulated: boolean;
  testCredentialsConfigured?: boolean;
  liveCredentialsConfigured?: boolean;
  liveCredentialsBlocked?: boolean;
  defaultFromEmail?: string;
}

export interface CompensationAvailabilityDto {
  workflowId: string;
  canUndoAny: boolean;
  steps: Array<{
    stepId: string;
    stepKey: string;
    toolName: string;
    undoAvailable: boolean;
    compensationKind: string;
    compensationTool?: string | null;
    requiresApproval: boolean;
    reason: string;
    alreadyCompensated: boolean;
  }>;
}

/**
 * Unified typed REST API client for AEGIS AI.
 * Strictly validates the ApiResponse<T> envelope and throws AegisApiError on
 * any HTTP error, backend error payload, or malformed response.
 * Never returns simulated/fake success states.
 */
async function apiRequest<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {},
): Promise<{ data: T; meta?: ApiResponse<T>['meta'] }> {
  const { token, ...rest } = options;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(rest.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(`${clientConfig.apiUrl}${API_PREFIX}${path}`, {
      ...rest,
      headers,
      cache: 'no-store',
    });
  } catch (err) {
    throw new AegisApiError(
      err instanceof Error
        ? `Unable to reach AEGIS API (${err.message}). Ensure apps/api is running on ${clientConfig.apiUrl}.`
        : 'Unable to reach AEGIS API.',
      0,
      'NETWORK_ERROR',
    );
  }

  let payload: ApiResponse<T>;
  try {
    payload = (await res.json()) as ApiResponse<T>;
  } catch {
    throw new AegisApiError(
      `Invalid non-JSON response from API (HTTP ${res.status}).`,
      res.status,
      'INVALID_RESPONSE',
    );
  }

  if (!payload || typeof payload !== 'object' || !('data' in payload)) {
    throw new AegisApiError(
      `Malformed API envelope received (HTTP ${res.status}).`,
      res.status,
      'MALFORMED_ENVELOPE',
    );
  }

  if (!res.ok || payload.error || payload.data === null) {
    throw new AegisApiError(
      payload.error?.message ?? `Request failed with HTTP ${res.status}`,
      res.status,
      payload.error?.code ?? 'API_ERROR',
      payload.error?.details,
    );
  }

  return { data: payload.data, meta: payload.meta };
}

export const aegisApi = {
  auth: {
    login: (email: string, password: string) =>
      apiRequest<AuthSessionResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }).then((r) => r.data),
    register: (body: { name: string; email: string; password: string }) =>
      apiRequest<AuthSessionResponse>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(body),
      }).then((r) => r.data),
    me: (token: string) =>
      apiRequest<AuthUser>('/auth/me', { token }).then((r) => r.data),
  },

  agent: {
    plan: (token: string, prompt: string) =>
      apiRequest<AgentPlanResponse>('/agent/plan', {
        method: 'POST',
        token,
        body: JSON.stringify({ prompt }),
      }).then((r) => r.data),
  },

  engine: {
    listWorkflows: (token: string) =>
      apiRequest<PersistedWorkflowListItem[]>('/engine/workflows', { token }).then((r) => r.data),
    getWorkflow: (token: string, id: string) =>
      apiRequest<PersistedWorkflowListItem>(`/engine/workflows/${encodeURIComponent(id)}`, {
        token,
      }).then((r) => r.data),
    createWorkflow: (token: string, body: CreateEngineWorkflowPayload) =>
      apiRequest<PersistedWorkflowListItem>('/engine/workflows', {
        method: 'POST',
        token,
        body: JSON.stringify(body),
      }).then((r) => r.data),
    run: (token: string, id: string) =>
      apiRequest<PersistedWorkflowListItem>(`/engine/workflows/${encodeURIComponent(id)}/run`, {
        method: 'POST',
        token,
      }).then((r) => r.data),
    resume: (token: string, id: string) =>
      apiRequest<PersistedWorkflowListItem>(`/engine/workflows/${encodeURIComponent(id)}/resume`, {
        method: 'POST',
        token,
      }).then((r) => r.data),
    pause: (token: string, id: string) =>
      apiRequest<PersistedWorkflowListItem>(`/engine/workflows/${encodeURIComponent(id)}/pause`, {
        method: 'POST',
        token,
      }).then((r) => r.data),
    cancel: (token: string, id: string) =>
      apiRequest<PersistedWorkflowListItem>(`/engine/workflows/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        token,
      }).then((r) => r.data),
    recover: (token: string, id: string) =>
      apiRequest<PersistedWorkflowListItem>(`/engine/workflows/${encodeURIComponent(id)}/recover`, {
        method: 'POST',
        token,
      }).then((r) => r.data),
  },

  recovery: {
    listInterrupted: (token: string) =>
      apiRequest<Array<{ id: string; title: string; status: string }>>('/recovery/interrupted', {
        token,
      }).then((r) => r.data),
    recoverWorkflow: (token: string, id: string) =>
      apiRequest<Record<string, unknown>>(`/recovery/workflows/${encodeURIComponent(id)}/recover`, {
        method: 'POST',
        token,
      }).then((r) => r.data),
  },

  compensation: {
    availability: (token: string, id: string) =>
      apiRequest<CompensationAvailabilityDto>(
        `/compensation/workflows/${encodeURIComponent(id)}/availability`,
        { token },
      ).then((r) => r.data),
    execute: (token: string, id: string, reason: string) =>
      apiRequest<Record<string, unknown>>(
        `/compensation/workflows/${encodeURIComponent(id)}/execute`,
        {
          method: 'POST',
          token,
          body: JSON.stringify({ reason }),
        },
      ).then((r) => r.data),
  },

  audit: {
    list: (token: string, limit = 100) =>
      apiRequest<RealtimeAuditLogEvent[]>(`/audit?limit=${limit}`, { token }),
    verify: (token: string) =>
      apiRequest<AuditVerifyResult>('/audit/verify', { method: 'POST', token }).then((r) => r.data),
    workflowTrace: (token: string, id: string) =>
      apiRequest<PersistedWorkflowTrace>(
        `/audit/workflows/${encodeURIComponent(id)}/trace`,
        { token },
      ).then((r) => r.data),
  },

  monitoring: {
    liveSummary: (token: string) =>
      apiRequest<LiveWorkflowSummary>('/monitoring/live-summary', { token }).then((r) => r.data),
  },

  tools: {
    list: (token: string) => apiRequest<ToolInfoDto[]>('/tools', { token }).then((r) => r.data),
  },

  payments: {
    status: (token: string) =>
      apiRequest<ProviderStatusDto>('/payments/status', { token }).then((r) => r.data),
  },

  emails: {
    status: (token: string) =>
      apiRequest<ProviderStatusDto>('/emails/status', { token }).then((r) => r.data),
  },
};
