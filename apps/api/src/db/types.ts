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
} from '@aegis/shared';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  passwordHash: string;
  isActive: boolean;
  createdAt: string;
}

export interface CheckpointRecord {
  seq: number;
  phase:
    'PRE_EXECUTION' | 'INTENT_RECORDED' | 'POST_EXECUTION' | 'RECONCILED' | 'POST_COMPENSATION';
  stateHash: string;
  snapshot: Record<string, unknown>;
  createdAt: string;
}

export interface PolicyEvaluationRecord {
  policyVersion: string;
  llmSuggestedRisk: RiskLevel | null;
  deterministicScore: number;
  finalRiskLevel: RiskLevel;
  decision: PolicyDecision;
  triggeredRules: Array<{ ruleId: string; severity: RiskLevel; reason: string }>;
}

export interface StepRecord {
  id: string;
  workflowId: string;
  stepKey: string;
  sequenceNo: number;
  dependsOnKeys: string[];
  toolName: string;
  description: string;
  inputPayload: Record<string, unknown>;
  status: StepStatus;
  reversibility: ReversibilityClass;
  riskLevel: RiskLevel;
  riskScore: number;
  requiresApproval: boolean;
  policyEvaluation: PolicyEvaluationRecord;
  idempotencyKey: string;
  attemptCount: number;
  maxAttempts: number;
  checkpoints: CheckpointRecord[];
  version: number;
}

export interface ExecutionLogRecord {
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

export interface WorkflowRecord {
  id: string;
  traceId: string;
  title: string;
  userPrompt: string;
  status: WorkflowStatus;
  riskLevel: RiskLevel;
  maxRiskScore: number;
  providerMode: ProviderMode;
  planHash: string;
  requiresManualReview: boolean;
  createdById: string;
  createdByName: string;
  version: number;
  steps: StepRecord[];
  logs: ExecutionLogRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalVoteRecord {
  voterId: string;
  voterName: string;
  voterRole: UserRole;
  decision: 'APPROVE' | 'REJECT';
  note: string | null;
  decidedAt: string;
}

export interface ApprovalRecord {
  id: string;
  workflowId: string;
  stepId: string;
  planHash: string;
  actionPayloadHash: string;
  status: ApprovalStatus;
  requiredApprovals: number;
  votes: ApprovalVoteRecord[];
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

export interface AuditEventRecord {
  id: string;
  workflowId: string | null;
  actorType: 'USER' | 'AGENT' | 'SYSTEM';
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  details: Record<string, unknown>;
  prevHash: string;
  eventHash: string;
  createdAt: string;
}
