import { appendAuditLog, prisma, type Prisma } from '@aegis/db';
import { CheckpointManager, computeCheckpointHash } from './checkpoint-manager';
import { OrchestratorError } from './errors';
import { assertWorkflowTransition, canWorkflowTransition } from './state-machine';

const NON_IDEMPOTENT_EXTERNAL_TOOLS = new Set([
  'executeRefund',
  'payment.refund',
  'payment.charge',
  'sendEmail',
  'email.send',
  'updateCustomerDetails',
  'customer.update',
  'slack.notify',
  'deleteRecord',
]);

export function isNonIdempotentExternalTool(toolName: string): boolean {
  return NON_IDEMPOTENT_EXTERNAL_TOOLS.has(toolName);
}

export type ReconciliationOutcome =
  | {
      status: 'CONFIRMED_EXECUTED';
      output: Record<string, unknown>;
      externalRefId?: string;
    }
  | {
      status: 'CONFIRMED_NOT_EXECUTED';
      reason?: string;
    }
  | {
      status: 'UNCERTAIN';
      reason: string;
    };

export type ExternalReconciler = (params: {
  workflowId: string;
  stepId: string;
  stepKey: string;
  toolName: string;
  idempotencyKey: string;
  externalRefId?: string | null;
}) => Promise<ReconciliationOutcome>;

export type StepRecoveryAction =
  | 'SKIP_COMPLETED'
  | 'SAFE_TO_RESUME'
  | 'RECONCILE_BEFORE_RETRY'
  | 'CONTROLLED_RETRY'
  | 'MANUAL_REVIEW_REQUIRED'
  | 'WAITING_FOR_APPROVAL';

export interface StepRecoveryDecision {
  stepId: string;
  stepKey: string;
  toolName: string;
  currentStatus: string;
  nonIdempotentExternal: boolean;
  hasUncertainAttempt: boolean;
  action: StepRecoveryAction;
  reason: string;
  idempotencyKey: string;
}

export interface WorkflowRecoveryPlan {
  workflowId: string;
  traceId: string;
  workflowStatus: string;
  workflowVersion: number;
  lastSafeCheckpointId: string | null;
  lastSafeCheckpointPhase: string | null;
  lastSafeCheckpointHash: string | null;
  completedStepIds: string[];
  pendingStepIds: string[];
  canAutoResume: boolean;
  requiresManualReview: boolean;
  steps: StepRecoveryDecision[];
}

export interface RecoveryExecutionResult {
  workflowId: string;
  statusAfterRecovery: string;
  reconciledCompletedStepIds: string[];
  resetForRetryStepIds: string[];
  manualReviewStepIds: string[];
  readyToResume: boolean;
  plan: WorkflowRecoveryPlan;
}

/**
 * Durable Recovery Manager.
 * - Detects interrupted/crashed/partial-failure workflows in PostgreSQL.
 * - Computes which steps are safe to skip, retry, reconcile, or escalate.
 * - NEVER repeats uncertain payment/email operations without external reconciliation.
 * - Records every recovery decision in the append-only SHA-256 AuditLog.
 */
export class RecoveryManager {
  private readonly checkpoints = new CheckpointManager();
  private readonly reconciler?: ExternalReconciler;

  constructor(options: { reconciler?: ExternalReconciler } = {}) {
    this.reconciler = options.reconciler;
  }

  /**
   * Detects workflows interrupted mid-run, stuck in FAILED/RECOVERING,
   * or holding steps with uncertain execution outcomes.
   */
  public async detectInterruptedWorkflows(options?: { staleAfterMs?: number }) {
    const staleAfterMs = options?.staleAfterMs ?? 60_000;
    const staleBefore = new Date(Date.now() - staleAfterMs);

    const candidates = await prisma.workflow.findMany({
      where: {
        OR: [
          { status: { in: ['FAILED', 'RECOVERING', 'PAUSED'] } },
          { status: 'RUNNING', updatedAt: { lt: staleBefore } },
          {
            steps: {
              some: {
                status: { in: ['RECONCILING', 'FAILED'] },
              },
            },
          },
        ],
      },
      include: {
        steps: { orderBy: { sequenceNo: 'asc' } },
        toolExecutions: { orderBy: { attemptNo: 'desc' } },
      },
      orderBy: { updatedAt: 'desc' },
    });

    return candidates.map((wf) => ({
      workflowId: wf.id,
      traceId: wf.traceId,
      title: wf.title,
      status: wf.status,
      workflowVersion: wf.version,
      requiresManualReview: wf.requiresManualReview,
      interruptedStepKeys: wf.steps
        .filter((s) => ['RUNNING', 'RECONCILING', 'FAILED'].includes(s.status))
        .map((s) => s.stepKey),
      updatedAt: wf.updatedAt.toISOString(),
    }));
  }

  /**
   * Builds a deterministic recovery plan strictly from PostgreSQL state
   * and the latest safe resumable checkpoint.
   */
  public async buildRecoveryPlan(workflowId: string): Promise<WorkflowRecoveryPlan> {
    const wf = await prisma.workflow.findUnique({
      where: { id: workflowId },
      include: {
        steps: { orderBy: { sequenceNo: 'asc' } },
        checkpoints: { orderBy: [{ createdAt: 'desc' }, { checkpointSeq: 'desc' }] },
        toolExecutions: { orderBy: { attemptNo: 'desc' } },
      },
    });

    if (!wf) {
      throw new OrchestratorError('WORKFLOW_NOT_FOUND', `Workflow "${workflowId}" not found.`, 404);
    }

    const lastSafe = await this.checkpoints.loadLastSafeCheckpoint(workflowId);
    const completedIds = new Set<string>(
      wf.steps.filter((s) => s.status === 'COMPLETED').map((s) => s.id),
    );
    const pendingIds = wf.steps.filter((s) => !completedIds.has(s.id)).map((s) => s.id);

    const stepDecisions: StepRecoveryDecision[] = wf.steps.map((step) => {
      const nonIdempotent = isNonIdempotentExternalTool(step.toolName) || step.requiresApproval;
      const stepExecs = wf.toolExecutions.filter((e) => e.stepId === step.id);
      const stepCps = wf.checkpoints.filter((c) => c.stepId === step.id);
      const hasIntentWithoutCompletion =
        stepCps.some((c) => c.phase === 'INTENT_RECORDED') && step.status !== 'COMPLETED';
      const hasUncertainExec = stepExecs.some(
        (e) => e.status === 'TIMEOUT_AMBIGUOUS' || e.status === 'STARTED',
      );
      const hasUncertainAttempt = hasUncertainExec || hasIntentWithoutCompletion;

      if (step.status === 'COMPLETED') {
        return {
          stepId: step.id,
          stepKey: step.stepKey,
          toolName: step.toolName,
          currentStatus: step.status,
          nonIdempotentExternal: nonIdempotent,
          hasUncertainAttempt: false,
          action: 'SKIP_COMPLETED',
          reason: 'Already completed and checkpointed; skipping to prevent duplicate execution.',
          idempotencyKey: step.idempotencyKey,
        };
      }

      if (step.status === 'AWAITING_APPROVAL') {
        return {
          stepId: step.id,
          stepKey: step.stepKey,
          toolName: step.toolName,
          currentStatus: step.status,
          nonIdempotentExternal: nonIdempotent,
          hasUncertainAttempt: false,
          action: 'WAITING_FOR_APPROVAL',
          reason: 'Awaiting valid human approval before execution.',
          idempotencyKey: step.idempotencyKey,
        };
      }

      // CRITICAL: Never blindly retry uncertain non-idempotent external operations!
      if (nonIdempotent && (hasUncertainAttempt || step.status === 'RECONCILING' || step.status === 'RUNNING')) {
        return {
          stepId: step.id,
          stepKey: step.stepKey,
          toolName: step.toolName,
          currentStatus: step.status,
          nonIdempotentExternal: true,
          hasUncertainAttempt: true,
          action: this.reconciler ? 'RECONCILE_BEFORE_RETRY' : 'MANUAL_REVIEW_REQUIRED',
          reason: this.reconciler
            ? 'Previous external outcome is uncertain. Reconcile using idempotencyKey/externalRefId before retrying.'
            : 'Previous external outcome is uncertain and no reconciler is configured. Manual review required.',
          idempotencyKey: step.idempotencyKey,
        };
      }

      if (step.status === 'FAILED' || step.status === 'RECONCILING' || step.status === 'RUNNING') {
        if (step.attemptCount < step.maxAttempts && !nonIdempotent) {
          return {
            stepId: step.id,
            stepKey: step.stepKey,
            toolName: step.toolName,
            currentStatus: step.status,
            nonIdempotentExternal: false,
            hasUncertainAttempt,
            action: 'CONTROLLED_RETRY',
            reason: `Safe idempotent step eligible for controlled retry (${step.attemptCount}/${step.maxAttempts}).`,
            idempotencyKey: step.idempotencyKey,
          };
        }
        return {
          stepId: step.id,
          stepKey: step.stepKey,
          toolName: step.toolName,
          currentStatus: step.status,
          nonIdempotentExternal: nonIdempotent,
          hasUncertainAttempt,
          action: 'MANUAL_REVIEW_REQUIRED',
          reason: nonIdempotent
            ? 'Non-idempotent step failed; manual verification required before re-executing.'
            : `Step exhausted retry budget (${step.attemptCount}/${step.maxAttempts}).`,
          idempotencyKey: step.idempotencyKey,
        };
      }

      return {
        stepId: step.id,
        stepKey: step.stepKey,
        toolName: step.toolName,
        currentStatus: step.status,
        nonIdempotentExternal: nonIdempotent,
        hasUncertainAttempt: false,
        action: 'SAFE_TO_RESUME',
        reason: 'Step has not executed yet and can resume after dependencies complete.',
        idempotencyKey: step.idempotencyKey,
      };
    });

    const requiresManualReview = stepDecisions.some((d) => d.action === 'MANUAL_REVIEW_REQUIRED');
    const canAutoResume =
      !requiresManualReview &&
      !stepDecisions.some((d) => d.action === 'RECONCILE_BEFORE_RETRY') &&
      !stepDecisions.some((d) => d.action === 'WAITING_FOR_APPROVAL');

    return {
      workflowId: wf.id,
      traceId: wf.traceId,
      workflowStatus: wf.status,
      workflowVersion: wf.version,
      lastSafeCheckpointId: lastSafe?.id ?? null,
      lastSafeCheckpointPhase: lastSafe?.phase ?? null,
      lastSafeCheckpointHash: lastSafe?.stateHash ?? null,
      completedStepIds: Array.from(completedIds),
      pendingStepIds: pendingIds,
      canAutoResume,
      requiresManualReview,
      steps: stepDecisions,
    };
  }

  /**
   * Executes recovery actions: reconciles uncertain external outcomes via idempotencyKey
   * or externalRefId, prepares safe retries, flags unresolved uncertainties for manual review,
   * and records every action in PostgreSQL AuditLog.
   */
  public async recover(workflowId: string, actorId: string): Promise<RecoveryExecutionResult> {
    const wf = await prisma.workflow.findUnique({
      where: { id: workflowId },
      include: { steps: { orderBy: { sequenceNo: 'asc' } } },
    });
    if (!wf) {
      throw new OrchestratorError('WORKFLOW_NOT_FOUND', `Workflow "${workflowId}" not found.`, 404);
    }

    if (wf.status !== 'RECOVERING' && canWorkflowTransition(wf.status, 'RECOVERING')) {
      assertWorkflowTransition(wf.status, 'RECOVERING');
      await prisma.workflow.update({
        where: { id: wf.id },
        data: { status: 'RECOVERING', version: { increment: 1 } },
      });
    }

    const plan = await this.buildRecoveryPlan(workflowId);
    const reconciledCompletedStepIds: string[] = [];
    const resetForRetryStepIds: string[] = [];
    const manualReviewStepIds: string[] = [];

    for (const decision of plan.steps) {
      const step = wf.steps.find((s) => s.id === decision.stepId);
      if (!step) continue;

      if (decision.action === 'RECONCILE_BEFORE_RETRY' && this.reconciler) {
        const outcome = await this.reconciler({
          workflowId: wf.id,
          stepId: step.id,
          stepKey: step.stepKey,
          toolName: step.toolName,
          idempotencyKey: step.idempotencyKey,
          externalRefId: step.externalRefId,
        });

        if (outcome.status === 'CONFIRMED_EXECUTED') {
          const now = new Date();
          await prisma.workflowStep.update({
            where: { id: step.id },
            data: {
              status: 'COMPLETED',
              outputPayload: outcome.output as Prisma.InputJsonValue,
              externalRefId: outcome.externalRefId ?? step.externalRefId,
              errorClass: null,
              errorCode: null,
              errorMessage: null,
              completedAt: now,
              version: { increment: 1 },
            },
          });

          const completedIdsNow = wf.steps
            .filter((s) => s.status === 'COMPLETED' || s.id === step.id || reconciledCompletedStepIds.includes(s.id))
            .map((s) => s.id);
          const pendingIdsNow = wf.steps
            .filter((s) => !completedIdsNow.includes(s.id))
            .map((s) => s.id);

          await this.checkpoints.saveStepCompletionCheckpoint({
            workflowId: wf.id,
            stepId: step.id,
            stepKey: step.stepKey,
            attemptNo: step.attemptCount,
            idempotencyKey: step.idempotencyKey,
            externalRefId: outcome.externalRefId ?? step.externalRefId,
            inputSnapshot: (step.inputPayload ?? {}) as Record<string, unknown>,
            outputSnapshot: outcome.output,
            workflowVersion: wf.version + 1,
            completedStepIds: completedIdsNow,
            pendingStepIds: pendingIdsNow,
            completedStepKeys: wf.steps
              .filter((s) => completedIdsNow.includes(s.id))
              .map((s) => s.stepKey),
            resultsByStepKey: { [step.stepKey]: outcome.output },
            totalSteps: wf.steps.length,
            phase: 'RECONCILED',
            stepStatus: 'COMPLETED',
          });

          await prisma.toolExecution.updateMany({
            where: { stepId: step.id, status: { in: ['STARTED', 'TIMEOUT_AMBIGUOUS'] } },
            data: {
              status: 'RECONCILED',
              outputPayload: outcome.output as Prisma.InputJsonValue,
              externalRefId: outcome.externalRefId ?? null,
              completedAt: now,
            },
          });

          reconciledCompletedStepIds.push(step.id);

          await appendAuditLog({
            workflowId: wf.id,
            actorId,
            actorType: 'SYSTEM',
            actorLabel: 'recovery-manager',
            action: 'recovery.reconciled_confirmed_executed',
            resourceType: 'workflow_step',
            resourceId: step.id,
            traceId: wf.traceId,
            details: {
              stepKey: step.stepKey,
              toolName: step.toolName,
              idempotencyKey: step.idempotencyKey,
              externalRefId: outcome.externalRefId ?? null,
              duplicatePrevented: true,
            },
          });
        } else if (outcome.status === 'CONFIRMED_NOT_EXECUTED') {
          await prisma.workflowStep.update({
            where: { id: step.id },
            data: {
              status: 'READY',
              errorClass: null,
              errorCode: null,
              errorMessage: null,
              version: { increment: 1 },
            },
          });
          resetForRetryStepIds.push(step.id);

          await appendAuditLog({
            workflowId: wf.id,
            actorId,
            actorType: 'SYSTEM',
            actorLabel: 'recovery-manager',
            action: 'recovery.reconciled_not_executed_reset',
            resourceType: 'workflow_step',
            resourceId: step.id,
            traceId: wf.traceId,
            details: {
              stepKey: step.stepKey,
              idempotencyKey: step.idempotencyKey,
              reason: outcome.reason ?? 'External system confirmed operation did not occur.',
            },
          });
        } else {
          manualReviewStepIds.push(step.id);
          await appendAuditLog({
            workflowId: wf.id,
            actorId,
            actorType: 'SYSTEM',
            actorLabel: 'recovery-manager',
            action: 'recovery.manual_review_required',
            resourceType: 'workflow_step',
            resourceId: step.id,
            traceId: wf.traceId,
            details: {
              stepKey: step.stepKey,
              idempotencyKey: step.idempotencyKey,
              reason: outcome.reason,
              autoRetryBlocked: true,
            },
          });
        }
        continue;
      }

      if (decision.action === 'CONTROLLED_RETRY') {
        await prisma.workflowStep.update({
          where: { id: step.id },
          data: {
            status: 'RETRYING',
            errorClass: null,
            errorCode: null,
            errorMessage: null,
            version: { increment: 1 },
          },
        });
        resetForRetryStepIds.push(step.id);

        await appendAuditLog({
          workflowId: wf.id,
          actorId,
          actorType: 'USER',
          actorLabel: actorId,
          action: 'recovery.controlled_retry_prepared',
          resourceType: 'workflow_step',
          resourceId: step.id,
          traceId: wf.traceId,
          details: { stepKey: step.stepKey, toolName: step.toolName },
        });
        continue;
      }

      if (decision.action === 'MANUAL_REVIEW_REQUIRED') {
        manualReviewStepIds.push(step.id);
        await appendAuditLog({
          workflowId: wf.id,
          actorId,
          actorType: 'SYSTEM',
          actorLabel: 'recovery-manager',
          action: 'recovery.manual_review_required',
          resourceType: 'workflow_step',
          resourceId: step.id,
          traceId: wf.traceId,
          details: { stepKey: step.stepKey, reason: decision.reason },
        });
      }
    }

    const updatedWf = await prisma.workflow.findUniqueOrThrow({
      where: { id: workflowId },
      include: { steps: { orderBy: { sequenceNo: 'asc' } } },
    });

    let statusAfterRecovery = updatedWf.status;
    const allCompleted = updatedWf.steps.every(
      (s) => s.status === 'COMPLETED' || s.status === 'SKIPPED',
    );

    if (manualReviewStepIds.length > 0) {
      statusAfterRecovery = 'FAILED';
      await prisma.workflow.update({
        where: { id: workflowId },
        data: {
          status: 'FAILED',
          requiresManualReview: true,
          failureReason: 'Uncertain external outcome — manual reconciliation required before retry.',
          version: { increment: 1 },
        },
      });
    } else if (allCompleted) {
      statusAfterRecovery = 'COMPLETED';
      await prisma.workflow.update({
        where: { id: workflowId },
        data: {
          status: 'COMPLETED',
          requiresManualReview: false,
          failureReason: null,
          completedAt: new Date(),
          version: { increment: 1 },
        },
      });
    } else {
      statusAfterRecovery = 'READY';
      await prisma.workflow.update({
        where: { id: workflowId },
        data: {
          status: 'READY',
          requiresManualReview: false,
          failureReason: null,
          version: { increment: 1 },
        },
      });
    }

    const refreshedPlan = await this.buildRecoveryPlan(workflowId);
    const readyToResume = manualReviewStepIds.length === 0 && !allCompleted;

    // Record a recovery-summary marker hash in audit log
    await appendAuditLog({
      workflowId,
      actorId,
      actorType: 'USER',
      actorLabel: actorId,
      action: 'recovery.cycle_completed',
      resourceType: 'workflow',
      resourceId: workflowId,
      traceId: updatedWf.traceId,
      details: {
        statusAfterRecovery,
        reconciledCount: reconciledCompletedStepIds.length,
        resetForRetryCount: resetForRetryStepIds.length,
        manualReviewCount: manualReviewStepIds.length,
        recoveryDigest: computeCheckpointHash({
          workflowId,
          statusAfterRecovery,
          reconciledCompletedStepIds,
          manualReviewStepIds,
        }),
      },
    });

    return {
      workflowId,
      statusAfterRecovery,
      reconciledCompletedStepIds,
      resetForRetryStepIds,
      manualReviewStepIds,
      readyToResume,
      plan: refreshedPlan,
    };
  }
}
