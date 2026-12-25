import {
  SafeToolRegistry,
  ToolExecutor,
  type ApprovalVerificationRequest,
  type ApprovalVerificationResult,
  type ToolExecutionResult,
} from '@aegis/tools';
import { ApprovalStatus } from '@aegis/shared';
import { db } from '../../db';
import { auditService } from '../../services/audit.service';
import type { AuthPrincipal } from '../../types/express';
import { policyService } from '../governance/policy.service';

const APPROVAL_TOOL_ALIASES: Record<string, string[]> = {
  executeRefund: ['executeRefund', 'payment.refund'],
  sendEmail: ['sendEmail', 'email.send'],
  updateCustomerDetails: ['updateCustomerDetails', 'customer.update'],
  updateOrderStatus: ['updateOrderStatus', 'order.update_status'],
};

function verifyBackendApproval(req: ApprovalVerificationRequest): ApprovalVerificationResult {
  if (!req.approvalId) {
    return {
      valid: false,
      reason: `Missing approvalId: sensitive tool "${req.toolName}" requires verified human approval.`,
    };
  }

  const approval = db.memory.approvals.get(req.approvalId);
  if (!approval) {
    return { valid: false, reason: `Approval "${req.approvalId}" was not found.` };
  }

  if (approval.status !== ApprovalStatus.APPROVED) {
    return {
      valid: false,
      reason: `Approval "${req.approvalId}" is "${approval.status}", not APPROVED.`,
    };
  }

  if (new Date(approval.expiresAt).getTime() < Date.now()) {
    return { valid: false, reason: `Approval "${req.approvalId}" has expired.` };
  }

  const acceptedNames = APPROVAL_TOOL_ALIASES[req.toolName] ?? [req.toolName];
  if (!acceptedNames.includes(approval.toolName)) {
    return {
      valid: false,
      reason: `Approval "${req.approvalId}" is bound to "${approval.toolName}", not "${req.toolName}".`,
    };
  }

  if (req.workflowId && approval.workflowId !== req.workflowId) {
    return {
      valid: false,
      reason: `Approval "${req.approvalId}" does not belong to workflow "${req.workflowId}".`,
    };
  }

  return { valid: true, approvalId: approval.id };
}

export const safeToolRegistry = new SafeToolRegistry();

export const toolExecutor = new ToolExecutor({
  registry: safeToolRegistry,
  approvalVerifier: verifyBackendApproval,
  onExecuted: (result: ToolExecutionResult) => {
    auditService.append({
      workflowId: result.metadata.workflowId ?? null,
      actorType: 'SYSTEM',
      actorId: result.metadata.actorId,
      action: result.ok
        ? 'tool.executed_mock'
        : result.status === 'BLOCKED'
          ? 'tool.execution_blocked'
          : 'tool.execution_failed',
      resourceType: 'tool',
      resourceId: result.metadata.toolName,
      details: {
        executionId: result.metadata.executionId,
        status: result.status,
        errorCode: result.error?.code ?? null,
        riskLevel: result.metadata.riskLevel,
        riskScore: result.metadata.riskScore,
        approvalVerified: result.metadata.approvalVerified,
        idempotencyKey: result.metadata.idempotencyKey ?? null,
        providerMode: result.metadata.providerMode,
        durationMs: result.metadata.durationMs,
      },
    });
  },
});

export class ToolRunnerService {
  public listRuntimeTools() {
    return safeToolRegistry.list();
  }

  public async execute(params: {
    toolName: string;
    arguments: Record<string, unknown>;
    actor: AuthPrincipal;
    workflowId?: string;
    stepId?: string;
    approvalId?: string;
    idempotencyKey?: string;
    requestId?: string;
  }) {
    // Centralized backend policy evaluation & audit logging (deny-by-default!)
    const policy = policyService.evaluateAndAudit({
      operation: params.toolName,
      actorRole: params.actor.role,
      actorId: params.actor.userId,
      args: params.arguments,
      workflowId: params.workflowId ?? null,
      resourceId: params.toolName,
    });

    if (!policy.allowed) {
      const now = new Date().toISOString();
      const isUnknown = policy.matchedRuleId === 'DENY_BY_DEFAULT_UNKNOWN_OPERATION';
      return {
        ok: false,
        status: 'BLOCKED' as const,
        data: null,
        error: {
          code: isUnknown ? ('TOOL_NOT_FOUND' as const) : ('PERMISSION_DENIED' as const),
          message:
            policy.triggeredRules[policy.triggeredRules.length - 1]?.reason ??
            'Denied by governance policy.',
          details: policy.triggeredRules,
        },
        metadata: {
          executionId: `tex_denied_${Date.now()}`,
          toolName: params.toolName,
          toolVersion: 'policy-blocked',
          category: 'ORDER' as const,
          actorId: params.actor.userId,
          actorRole: params.actor.role,
          workflowId: params.workflowId,
          stepId: params.stepId,
          approvalId: params.approvalId,
          idempotencyKey: params.idempotencyKey,
          providerMode: 'MOCK' as const,
          simulated: true as const,
          riskLevel: policy.riskLevel,
          riskScore: policy.deterministicScore,
          requiresApproval: policy.approvalRequired,
          approvalVerified: false,
          replayedFromIdempotency: false,
          durationMs: 0,
          startedAt: now,
          completedAt: now,
        },
      };
    }

    return toolExecutor.execute(params.toolName, params.arguments, {
      actorId: params.actor.userId,
      actorRole: params.actor.role,
      workflowId: params.workflowId,
      stepId: params.stepId,
      approvalId: params.approvalId,
      idempotencyKey: params.idempotencyKey,
      requestId: params.requestId,
    });
  }
}

export const toolRunnerService = new ToolRunnerService();
