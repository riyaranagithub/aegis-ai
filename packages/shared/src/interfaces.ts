import type {
  ApprovalStatus,
  LogLevel,
  LogSource,
  PolicyDecision,
  ProviderMode,
  ReversibilityClass,
  RiskLevel,
  StepStatus,
  UserRole,
  WorkflowStatus,
} from './enums';

export interface ApiErrorPayload {
  code: string;
  message: string;
  details?: unknown;
}

export interface ApiMeta {
  requestId?: string;
  timestamp: string;
  page?: number;
  limit?: number;
  total?: number;
}

export interface ApiResponse<T> {
  data: T | null;
  meta: ApiMeta;
  error: ApiErrorPayload | null;
}

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  environment: string;
  uptimeSeconds: number;
  timestamp: string;
}

export interface UserSummary {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface WorkflowSummary {
  id: string;
  traceId: string;
  title: string;
  status: WorkflowStatus;
  riskLevel: RiskLevel;
  maxRiskScore: number;
  providerMode: ProviderMode;
  requiresManualReview: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowStepSummary {
  id: string;
  workflowId: string;
  stepKey: string;
  sequenceNo: number;
  dependsOnKeys: string[];
  toolName: string;
  description: string;
  status: StepStatus;
  reversibility: ReversibilityClass;
  riskLevel: RiskLevel;
  riskScore: number;
  requiresApproval: boolean;
  attemptCount: number;
  maxAttempts: number;
  version: number;
}

export interface PolicyEvaluationSummary {
  stepId: string;
  policyVersion: string;
  llmSuggestedRisk: RiskLevel | null;
  deterministicScore: number;
  finalRiskLevel: RiskLevel;
  decision: PolicyDecision;
  triggeredRules: Array<{
    ruleId: string;
    severity: RiskLevel;
    reason: string;
  }>;
}

export interface ApprovalSummary {
  id: string;
  workflowId: string;
  stepId: string | null;
  status: ApprovalStatus;
  planHash: string;
  reason: string;
  requiredApprovals: number;
  expiresAt: string;
  decidedAt: string | null;
  version: number;
}

export interface ExecutionLogEntry {
  id: string;
  workflowId: string;
  stepId: string | null;
  traceId: string;
  level: LogLevel;
  source: LogSource;
  message: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}
