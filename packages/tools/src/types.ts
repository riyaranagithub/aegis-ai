import type { z } from 'zod';

export type ToolRole = 'ADMIN' | 'APPROVER' | 'OPERATOR' | 'AUDITOR' | 'VIEWER';
export type ToolRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type ToolReversibility = 'COMPENSATABLE' | 'SEMI_REVERSIBLE' | 'NON_REVERSIBLE';
export type ToolCategory = 'ORDER' | 'PAYMENT' | 'REFUND' | 'CUSTOMER' | 'EMAIL';

export type ToolErrorCode =
  | 'TOOL_NOT_FOUND'
  | 'TOOL_DISABLED'
  | 'VALIDATION_ERROR'
  | 'PERMISSION_DENIED'
  | 'APPROVAL_REQUIRED'
  | 'NOT_FOUND'
  | 'BUSINESS_ERROR'
  | 'INTERNAL_ERROR';

export interface ToolRiskAssessment {
  riskLevel: ToolRiskLevel;
  riskScore: number;
  requiresApproval: boolean;
  reasons: string[];
}

export interface ToolExecutionContext {
  actorId: string;
  actorRole: ToolRole;
  workflowId?: string;
  stepId?: string;
  approvalId?: string;
  idempotencyKey?: string;
  requestId?: string;
}

export interface ToolExecutionMetadata {
  executionId: string;
  toolName: string;
  toolVersion: string;
  category: ToolCategory;
  actorId: string;
  actorRole: ToolRole;
  workflowId?: string;
  stepId?: string;
  approvalId?: string;
  idempotencyKey?: string;
  providerMode: 'MOCK';
  simulated: true;
  riskLevel: ToolRiskLevel;
  riskScore: number;
  requiresApproval: boolean;
  approvalVerified: boolean;
  replayedFromIdempotency: boolean;
  durationMs: number;
  startedAt: string;
  completedAt: string;
}

export interface ToolExecutionResult<TOutput = Record<string, unknown>> {
  ok: boolean;
  status: 'SUCCEEDED' | 'FAILED' | 'BLOCKED';
  data: TOutput | null;
  error: {
    code: ToolErrorCode;
    message: string;
    details?: unknown;
  } | null;
  metadata: ToolExecutionMetadata;
}

export interface ApprovalVerificationRequest {
  approvalId?: string;
  toolName: string;
  workflowId?: string;
  stepId?: string;
  actorId: string;
  riskLevel: ToolRiskLevel;
}

export interface ApprovalVerificationResult {
  valid: boolean;
  reason?: string;
  approvalId?: string;
}

export type ApprovalVerifier = (
  req: ApprovalVerificationRequest,
) => Promise<ApprovalVerificationResult> | ApprovalVerificationResult;

export interface SafeToolDefinition<TInput = unknown, TOutput = Record<string, unknown>> {
  name: string;
  version: string;
  category: ToolCategory;
  description: string;
  reversibility: ToolReversibility;
  baseRiskScore: number;
  requiresApprovalByDefault: boolean;
  allowedRoles: ToolRole[];
  inputSchema: z.ZodType<TInput>;
  evaluateRisk: (input: TInput) => ToolRiskAssessment;
  execute: (input: TInput, ctx: ToolExecutionContext) => Promise<TOutput> | TOutput;
}

export interface PublicToolMetadata {
  name: string;
  version: string;
  category: ToolCategory;
  description: string;
  reversibility: ToolReversibility;
  baseRiskScore: number;
  requiresApprovalByDefault: boolean;
  allowedRoles: ToolRole[];
  enabled: boolean;
}
