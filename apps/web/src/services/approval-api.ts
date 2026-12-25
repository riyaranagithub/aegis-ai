import {
  API_PREFIX,
  type ApiResponse,
  type ApprovalStatus,
  type RiskLevel,
  type UserRole,
} from '@aegis/shared';
import { clientConfig } from '@/lib/config';

export interface BackendApprovalVote {
  voterId: string;
  voterName: string;
  voterRole: UserRole;
  decision: 'APPROVE' | 'REJECT';
  note: string | null;
  decidedAt: string;
}

export interface BackendApprovalRecord {
  id: string;
  workflowId: string;
  stepId: string;
  planHash: string;
  actionPayloadHash: string;
  status: ApprovalStatus;
  requiredApprovals: number;
  votes: BackendApprovalVote[];
  reason: string;
  riskLevel: RiskLevel;
  riskScore: number;
  toolName: string;
  triggeredRules: Array<{ ruleId: string; severity: RiskLevel; reason: string }>;
  payloadPreview: Record<string, unknown>;
  requestedById: string;
  requestedByName: string;
  decidedById: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  revalidatedAt: string | null;
  expiresAt: string;
  decidedAt: string | null;
  version: number;
  createdAt: string;
}

export interface BackendSession {
  accessToken: string;
  user: {
    id: string;
    email: string;
    name: string;
    role: UserRole;
  };
}

export interface BackendDecisionResponse {
  approval: BackendApprovalRecord;
  quorumReached: boolean;
  revalidated: boolean;
  workflowStatus: string | null;
}

async function requestJson<T>(
  path: string,
  options: RequestInit & { token?: string } = {},
): Promise<T> {
  const { token, ...rest } = options;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(rest.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${clientConfig.apiUrl}${API_PREFIX}${path}`, {
    ...rest,
    headers,
    cache: 'no-store',
  });

  const payload = (await res.json()) as ApiResponse<T>;
  if (!res.ok || payload.error || payload.data === null) {
    const message = payload.error?.message ?? `Request failed with HTTP ${res.status}`;
    throw new Error(message);
  }
  return payload.data;
}

export const approvalApi = {
  loginDemo(email: string, password: string): Promise<BackendSession> {
    return requestJson<BackendSession>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  list(token: string, status?: ApprovalStatus): Promise<BackendApprovalRecord[]> {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    return requestJson<BackendApprovalRecord[]>(`/approvals${query}`, { token });
  },

  decide(
    token: string,
    id: string,
    body: {
      decision: 'APPROVE' | 'REJECT';
      note?: string;
      expectedVersion: number;
      planHash: string;
      actionPayloadHash: string;
    },
  ): Promise<BackendDecisionResponse> {
    return requestJson<BackendDecisionResponse>(`/approvals/${encodeURIComponent(id)}/decision`, {
      method: 'POST',
      body: JSON.stringify(body),
      token,
    });
  },

  expireSweep(token: string): Promise<{ expiredCount: number; expiredIds: string[] }> {
    return requestJson<{ expiredCount: number; expiredIds: string[] }>('/approvals/expire-sweep', {
      method: 'POST',
      token,
    });
  },
};
