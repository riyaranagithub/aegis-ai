import { randomUUID } from 'node:crypto';
import { ApprovalStatus, PolicyDecision, type UserRole } from '@aegis/shared';
import { env } from '../../config/env';
import type { ApprovalRecord, StepRecord, WorkflowRecord } from '../../db/types';
import { ConflictError, ForbiddenError } from '../../errors/app-error';
import { hashCanonicalJson } from '../../utils/crypto';
import { redactSecrets } from '../../utils/redact';
import { toolRegistry } from '../tools/tool.registry';

export function computeActionPayloadHash(params: {
  workflowId: string;
  stepId: string;
  toolName: string;
  inputPayload: Record<string, unknown>;
}): string {
  return hashCanonicalJson({
    workflowId: params.workflowId,
    stepId: params.stepId,
    toolName: params.toolName,
    inputPayload: params.inputPayload,
  });
}

export class ApprovalEngine {
  public createForStep(workflow: WorkflowRecord, step: StepRecord): ApprovalRecord {
    const tool = toolRegistry.get(step.toolName);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 4 * 60 * 60 * 1000).toISOString();
    const requiredApprovals =
      step.policyEvaluation.decision === PolicyDecision.REQUIRE_DUAL_APPROVAL ? 2 : 1;

    const actionPayloadHash = computeActionPayloadHash({
      workflowId: workflow.id,
      stepId: step.id,
      toolName: step.toolName,
      inputPayload: step.inputPayload,
    });

    return {
      id: `apr_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
      workflowId: workflow.id,
      stepId: step.id,
      planHash: workflow.planHash,
      actionPayloadHash,
      status: ApprovalStatus.PENDING,
      requiredApprovals,
      votes: [],
      reason: tool ? tool.summarizeForHuman(step.inputPayload) : step.description,
      riskLevel: step.riskLevel,
      riskScore: step.riskScore,
      toolName: step.toolName,
      triggeredRules: step.policyEvaluation.triggeredRules,
      payloadPreview: redactSecrets(step.inputPayload) as Record<string, unknown>,
      requestedById: workflow.createdById,
      requestedByName: workflow.createdByName,
      decidedById: null,
      decidedByName: null,
      decisionNote: null,
      revalidatedAt: null,
      expiresAt,
      decidedAt: null,
      version: 1,
      createdAt: now.toISOString(),
    };
  }

  public isExpired(approval: ApprovalRecord, nowMs = Date.now()): boolean {
    return new Date(approval.expiresAt).getTime() < nowMs;
  }

  public applyDecision(params: {
    approval: ApprovalRecord;
    workflow: WorkflowRecord | undefined;
    step: StepRecord | undefined;
    actorId: string;
    actorName: string;
    actorRole: UserRole;
    decision: 'APPROVE' | 'REJECT';
    expectedVersion?: number;
    planHash?: string;
    actionPayloadHash?: string;
    note?: string;
  }): { approval: ApprovalRecord; quorumReached: boolean } {
    const {
      approval,
      workflow,
      step,
      actorId,
      actorName,
      actorRole,
      decision,
      expectedVersion,
      planHash,
      actionPayloadHash,
      note,
    } = params;

    if (approval.status !== ApprovalStatus.PENDING) {
      throw new ConflictError(
        `Approval "${approval.id}" is already resolved with status "${approval.status}".`,
      );
    }

    if (this.isExpired(approval)) {
      approval.status = ApprovalStatus.EXPIRED;
      approval.version += 1;
      throw new ConflictError('Approval request has expired and cannot be decided.');
    }

    if (expectedVersion !== undefined && approval.version !== expectedVersion) {
      throw new ConflictError('Approval version mismatch (stale state). Refresh and retry.');
    }

    // Bind decision strictly to immutable planHash and actionPayloadHash
    if (planHash !== undefined && planHash !== approval.planHash) {
      throw new ConflictError(
        'Approval planHash mismatch: workflow plan appears outdated or modified.',
      );
    }
    if (workflow && workflow.planHash !== approval.planHash) {
      throw new ConflictError('Workflow planHash drifted after approval was created.');
    }

    if (actionPayloadHash !== undefined && actionPayloadHash !== approval.actionPayloadHash) {
      throw new ConflictError('Action payload hash mismatch: action parameters appear modified.');
    }
    if (step) {
      const currentPayloadHash = computeActionPayloadHash({
        workflowId: step.workflowId,
        stepId: step.id,
        toolName: step.toolName,
        inputPayload: step.inputPayload,
      });
      if (currentPayloadHash !== approval.actionPayloadHash) {
        throw new ConflictError(
          'Stored step payload was modified after approval request was issued. Re-plan required.',
        );
      }
    }

    // Separation of duties
    if (env.blockSelfApproval && approval.requestedById === actorId) {
      throw new ForbiddenError(
        'Separation of duties: you cannot approve or reject a workflow you requested.',
      );
    }

    // Prevent duplicate votes by the same approver
    if (approval.votes.some((v) => v.voterId === actorId)) {
      throw new ConflictError(
        'Duplicate approval blocked: you have already voted on this request.',
      );
    }

    const now = new Date().toISOString();
    approval.votes.push({
      voterId: actorId,
      voterName: actorName,
      voterRole: actorRole,
      decision,
      note: note ?? null,
      decidedAt: now,
    });
    approval.version += 1;

    // A single rejection immediately terminates the approval request
    if (decision === 'REJECT') {
      approval.status = ApprovalStatus.REJECTED;
      approval.decidedById = actorId;
      approval.decidedByName = actorName;
      approval.decisionNote = note ?? null;
      approval.decidedAt = now;
      return { approval, quorumReached: true };
    }

    // Check quorum for dual-approval CRITICAL operations
    const approveVotes = approval.votes.filter((v) => v.decision === 'APPROVE').length;
    if (approveVotes >= approval.requiredApprovals) {
      approval.status = ApprovalStatus.APPROVED;
      approval.decidedById = actorId;
      approval.decidedByName = actorName;
      approval.decisionNote = note ?? null;
      approval.decidedAt = now;
      return { approval, quorumReached: true };
    }

    // Still awaiting additional approver(s)
    return { approval, quorumReached: false };
  }

  /**
   * Revalidates all security preconditions immediately before resuming execution.
   * Never trusts cached frontend or prior state alone.
   */
  public revalidateBeforeExecution(params: {
    approval: ApprovalRecord;
    workflow: WorkflowRecord;
    step: StepRecord;
  }): { valid: boolean; reason?: string } {
    const { approval, workflow, step } = params;

    if (approval.status !== ApprovalStatus.APPROVED) {
      return { valid: false, reason: `Approval status is "${approval.status}", not APPROVED.` };
    }
    if (this.isExpired(approval)) {
      return { valid: false, reason: 'Approval expired before execution could resume.' };
    }
    if (workflow.planHash !== approval.planHash) {
      return { valid: false, reason: 'Workflow planHash changed after approval.' };
    }
    const currentPayloadHash = computeActionPayloadHash({
      workflowId: workflow.id,
      stepId: step.id,
      toolName: step.toolName,
      inputPayload: step.inputPayload,
    });
    if (currentPayloadHash !== approval.actionPayloadHash) {
      return { valid: false, reason: 'Step action payload hash changed after approval.' };
    }
    const tool = toolRegistry.get(step.toolName);
    if (!tool || !tool.enabled) {
      return {
        valid: false,
        reason: `Tool "${step.toolName}" is disabled or no longer registered.`,
      };
    }

    approval.revalidatedAt = new Date().toISOString();
    return { valid: true };
  }
}

export const approvalEngine = new ApprovalEngine();
