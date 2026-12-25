import { ApprovalStatus, RiskLevel, UserRole, WorkflowStatus } from '@aegis/shared';
import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(8).max(128),
});

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().email().max(160),
  password: z.string().min(8).max(128),
  role: z.nativeEnum(UserRole).optional(),
});

export const idParamSchema = z.object({
  id: z.string().trim().min(2).max(80),
});

export const toolNameParamSchema = z.object({
  name: z.string().trim().min(2).max(80),
});

export const createWorkflowSchema = z.object({
  prompt: z.string().trim().min(5).max(2000),
});

export const listWorkflowsQuerySchema = z.object({
  status: z.nativeEnum(WorkflowStatus).optional(),
  riskLevel: z.nativeEnum(RiskLevel).optional(),
  search: z.string().trim().max(120).optional(),
});

export const listApprovalsQuerySchema = z.object({
  status: z.nativeEnum(ApprovalStatus).optional(),
});

export const approvalDecisionSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    note: z.string().trim().max(300).optional(),
    expectedVersion: z.number().int().positive().optional(),
    planHash: z.string().trim().min(10).max(128).optional(),
    actionPayloadHash: z.string().trim().min(10).max(128).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.decision === 'REJECT' && (!data.note || data.note.length < 8)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['note'],
        message: 'Rejection note must be at least 8 characters.',
      });
    }
  });

export const updateToolPolicySchema = z.object({
  enabled: z.boolean(),
});

export const executeToolSchema = z.object({
  toolName: z.string().trim().min(2).max(80),
  arguments: z.record(z.string(), z.unknown()).default({}),
  workflowId: z.string().trim().max(80).optional(),
  stepId: z.string().trim().max(80).optional(),
  approvalId: z.string().trim().max(80).optional(),
  idempotencyKey: z.string().trim().min(4).max(120).optional(),
});

export const evaluatePolicySchema = z.object({
  operation: z.string().trim().min(2).max(100),
  args: z.record(z.string(), z.unknown()).default({}),
  llmSuggestedRisk: z.nativeEnum(RiskLevel).nullable().optional(),
  workflowId: z.string().trim().max(80).optional(),
});

export const updatePolicyConfigSchema = z
  .object({
    criticalAmountThresholdInr: z.number().positive().max(10_000_000).optional(),
    refundApprovalThresholdInr: z.number().min(0).max(10_000_000).optional(),
    requireApprovalForMedium: z.boolean().optional(),
    requireApprovalForExternalComms: z.boolean().optional(),
    requireApprovalForSensitiveCustomerUpdates: z.boolean().optional(),
    blockSelfApproval: z.boolean().optional(),
  })
  .strict();

export const listAuditQuerySchema = z.object({
  workflowId: z.string().trim().optional(),
});
