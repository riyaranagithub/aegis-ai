import { ApprovalStatus, LogLevel, LogSource, StepStatus, WorkflowStatus } from '@aegis/shared';
import { db } from '../db';
import type { ApprovalRecord } from '../db/types';
import { ConflictError, NotFoundError } from '../errors/app-error';
import { approvalEngine } from '../modules/approval/approval.engine';
import { workflowEngine } from '../modules/workflow/workflow.engine';
import type { AuthPrincipal } from '../types/express';
import { auditService } from './audit.service';

export class ApprovalService {
  /**
   * Scans pending approvals and transitions any past `expiresAt` to EXPIRED,
   * safely terminating their parent workflow if it is still awaiting approval.
   */
  public expireStaleApprovals(): { expiredCount: number; expiredIds: string[] } {
    const expiredIds: string[] = [];
    const now = new Date().toISOString();

    for (const approval of db.memory.approvals.values()) {
      if (approval.status !== ApprovalStatus.PENDING) continue;
      if (!approvalEngine.isExpired(approval)) continue;

      approval.status = ApprovalStatus.EXPIRED;
      approval.decidedAt = now;
      approval.version += 1;
      expiredIds.push(approval.id);

      const workflow = db.memory.workflows.get(approval.workflowId);
      if (workflow) {
        const step = workflow.steps.find((s) => s.id === approval.stepId);
        if (step && step.status === StepStatus.AWAITING_APPROVAL) {
          step.status = StepStatus.SKIPPED;
          step.version += 1;
        }
        if (workflow.status === WorkflowStatus.AWAITING_APPROVAL) {
          workflowEngine.transitionStatus(workflow, WorkflowStatus.EXPIRED);
        }
        workflow.logs.push({
          id: `log_${Date.now()}_${expiredIds.length}`,
          workflowId: workflow.id,
          stepId: step?.id ?? null,
          traceId: workflow.traceId,
          level: LogLevel.WARN,
          source: LogSource.GOVERNANCE,
          message: `Approval "${approval.id}" expired before sign-off. Workflow safely terminated as EXPIRED.`,
          createdAt: now,
        });
      }

      auditService.append({
        workflowId: approval.workflowId,
        actorType: 'SYSTEM',
        actorId: 'approval-expiry-sweeper',
        action: 'approval.expired',
        resourceType: 'approval',
        resourceId: approval.id,
        details: { toolName: approval.toolName, expiresAt: approval.expiresAt },
      });
    }

    return { expiredCount: expiredIds.length, expiredIds };
  }

  public list(status?: ApprovalStatus): ApprovalRecord[] {
    this.expireStaleApprovals();
    return Array.from(db.memory.approvals.values())
      .filter((a) => (!status ? true : a.status === status))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public getById(id: string): ApprovalRecord {
    this.expireStaleApprovals();
    const approval = db.memory.approvals.get(id);
    if (!approval) {
      throw new NotFoundError(`Approval request "${id}" was not found.`);
    }
    return approval;
  }

  public decide(params: {
    id: string;
    actor: AuthPrincipal;
    decision: 'APPROVE' | 'REJECT';
    note?: string;
    expectedVersion?: number;
    planHash?: string;
    actionPayloadHash?: string;
  }) {
    this.expireStaleApprovals();

    const approval = db.memory.approvals.get(params.id);
    if (!approval) {
      throw new NotFoundError(`Approval request "${params.id}" was not found.`);
    }

    const workflow = db.memory.workflows.get(approval.workflowId);
    const step = workflow?.steps.find((s) => s.id === approval.stepId);

    const { approval: updated, quorumReached } = approvalEngine.applyDecision({
      approval,
      workflow,
      step,
      actorId: params.actor.userId,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      decision: params.decision,
      expectedVersion: params.expectedVersion,
      planHash: params.planHash,
      actionPayloadHash: params.actionPayloadHash,
      note: params.note,
    });

    const now = new Date().toISOString();
    let workflowStatusAfter = workflow?.status ?? null;
    let revalidated = false;

    if (workflow && step) {
      if (params.decision === 'REJECT') {
        // Safely terminate workflow and skip remaining blocked/gated steps
        step.status = StepStatus.SKIPPED;
        step.version += 1;
        for (const s of workflow.steps) {
          if (
            s.sequenceNo > step.sequenceNo &&
            (s.status === StepStatus.BLOCKED_BY_DEPENDENCY ||
              s.status === StepStatus.AWAITING_APPROVAL ||
              s.status === StepStatus.PENDING)
          ) {
            s.status = StepStatus.SKIPPED;
            s.version += 1;
          }
        }
        // Cancel any other pending sibling approvals on this rejected workflow
        for (const sibling of db.memory.approvals.values()) {
          if (
            sibling.workflowId === workflow.id &&
            sibling.id !== updated.id &&
            sibling.status === ApprovalStatus.PENDING
          ) {
            sibling.status = ApprovalStatus.CANCELLED;
            sibling.decisionNote = `Cancelled because approval "${updated.id}" was rejected.`;
            sibling.decidedAt = now;
            sibling.version += 1;
          }
        }
        if (workflow.status === WorkflowStatus.AWAITING_APPROVAL) {
          workflowEngine.transitionStatus(workflow, WorkflowStatus.REJECTED);
        }
        workflow.logs.push({
          id: `log_${Date.now()}`,
          workflowId: workflow.id,
          stepId: step.id,
          traceId: workflow.traceId,
          level: LogLevel.WARN,
          source: LogSource.GOVERNANCE,
          message: `Approval rejected by ${params.actor.name}. Workflow terminated safely before external side effect.`,
          createdAt: now,
        });
        workflowStatusAfter = workflow.status;
      } else if (!quorumReached) {
        workflow.logs.push({
          id: `log_${Date.now()}`,
          workflowId: workflow.id,
          stepId: step.id,
          traceId: workflow.traceId,
          level: LogLevel.INFO,
          source: LogSource.GOVERNANCE,
          message: `Approval vote ${updated.votes.length}/${updated.requiredApprovals} recorded by ${params.actor.name}. Workflow remains paused until quorum is met.`,
          createdAt: now,
        });
        workflow.updatedAt = now;
        workflow.version += 1;
        workflowStatusAfter = workflow.status;
      } else {
        // Quorum met -> immediately revalidate all security conditions before resuming!
        const check = approvalEngine.revalidateBeforeExecution({
          approval: updated,
          workflow,
          step,
        });
        if (!check.valid) {
          throw new ConflictError(`Pre-execution revalidation failed: ${check.reason}`);
        }
        revalidated = true;

        step.status = StepStatus.READY;
        step.version += 1;
        step.checkpoints.push({
          seq: step.checkpoints.length + 1,
          phase: 'PRE_EXECUTION',
          stateHash: updated.actionPayloadHash,
          snapshot: {
            approvalId: updated.id,
            revalidatedAt: updated.revalidatedAt,
            approvedBy: updated.votes.map((v) => v.voterName),
            status: 'RESUMABLE_APPROVED',
          },
          createdAt: now,
        });

        // Resume workflow to EXECUTING only if no other pending approval gates remain on this workflow
        const remainingPending = Array.from(db.memory.approvals.values()).some(
          (a) => a.workflowId === workflow.id && a.status === ApprovalStatus.PENDING,
        );

        if (!remainingPending && workflow.status === WorkflowStatus.AWAITING_APPROVAL) {
          workflowEngine.transitionStatus(workflow, WorkflowStatus.EXECUTING);
        }

        workflow.logs.push({
          id: `log_${Date.now()}`,
          workflowId: workflow.id,
          stepId: step.id,
          traceId: workflow.traceId,
          level: LogLevel.INFO,
          source: LogSource.GOVERNANCE,
          message: remainingPending
            ? `Approval quorum met and revalidated for ${step.toolName} (step READY). Workflow remains AWAITING_APPROVAL for remaining gated step(s).`
            : `Approval quorum met and revalidated. Workflow resumed to EXECUTING.`,
          createdAt: now,
        });
        workflow.updatedAt = now;
        workflow.version += 1;
        workflowStatusAfter = workflow.status;
      }
    }

    auditService.append({
      workflowId: updated.workflowId,
      actorType: 'USER',
      actorId: params.actor.userId,
      action:
        params.decision === 'REJECT'
          ? 'approval.rejected_workflow_terminated'
          : quorumReached
            ? 'approval.approved_revalidated'
            : 'approval.vote_recorded',
      resourceType: 'approval',
      resourceId: updated.id,
      details: {
        decision: params.decision,
        approverName: params.actor.name,
        approverRole: params.actor.role,
        toolName: updated.toolName,
        planHash: updated.planHash,
        actionPayloadHash: updated.actionPayloadHash,
        votesCast: updated.votes.length,
        requiredApprovals: updated.requiredApprovals,
        revalidated,
        workflowStatusAfter,
        note: params.note ?? null,
      },
    });

    return {
      approval: updated,
      quorumReached,
      revalidated,
      workflowStatus: workflowStatusAfter,
    };
  }
}

export const approvalService = new ApprovalService();
