import {
  appendAuditLog,
  prisma,
  type CompensationStrategy,
  type Prisma,
  type WorkflowStatus,
} from '@aegis/db';
import { OrchestratorError } from './errors';
import { assertWorkflowTransition, canWorkflowTransition } from './state-machine';

export type CompensationKind =
  | 'DATABASE_ROLLBACK'
  | 'EXTERNAL_COMPENSATION'
  | 'IRREVERSIBLE_REMEDIATION';

export interface CompensationHandlerSpec {
  originalTool: string;
  compensationTool: string | null;
  strategy: CompensationStrategy;
  compensationKind: CompensationKind;
  trulyUndoesOriginal: boolean;
  requiresApproval: boolean;
  description: string;
}

export interface StepUndoAvailability {
  stepId: string;
  stepKey: string;
  sequenceNo: number;
  toolName: string;
  stepStatus: string;
  undoAvailable: boolean;
  compensationKind: CompensationKind;
  strategy: CompensationStrategy;
  compensationTool: string | null;
  trulyUndoesOriginal: boolean;
  requiresApproval: boolean;
  hasPreviousState: boolean;
  alreadyCompensated: boolean;
  reason: string;
}

export interface WorkflowUndoAvailability {
  workflowId: string;
  workflowStatus: string;
  canRollbackAny: boolean;
  allTrulyReversible: boolean;
  steps: StepUndoAvailability[];
}

export type CompensationExecutorFn = (params: {
  workflowId: string;
  stepId: string;
  stepKey: string;
  originalTool: string;
  compensationTool: string;
  previousState: Record<string, unknown>;
  originalOutput: Record<string, unknown>;
  reason: string;
  idempotencyKey: string;
}) => Promise<{ output: Record<string, unknown>; externalRefId?: string }>;

export interface CompensationRunResult {
  workflowId: string;
  finalWorkflowStatus: WorkflowStatus;
  compensatedStepIds: string[];
  skippedIrreversibleStepIds: string[];
  awaitingApprovalStepIds: string[];
  failedStepIds: string[];
  alreadyCompensatedStepIds: string[];
  honestyNotice: string;
}

const COMPENSATION_CATALOG: Record<string, CompensationHandlerSpec> = {
  updateOrderStatus: {
    originalTool: 'updateOrderStatus',
    compensationTool: 'updateOrderStatus',
    strategy: 'AUTO_REVERSE',
    compensationKind: 'DATABASE_ROLLBACK',
    trulyUndoesOriginal: true,
    requiresApproval: false,
    description: 'Restores the previous order status saved before the update.',
  },
  'order.update_status': {
    originalTool: 'order.update_status',
    compensationTool: 'order.update_status',
    strategy: 'AUTO_REVERSE',
    compensationKind: 'DATABASE_ROLLBACK',
    trulyUndoesOriginal: true,
    requiresApproval: false,
    description: 'Restores the previous order status saved before the update.',
  },
  updateCustomerDetails: {
    originalTool: 'updateCustomerDetails',
    compensationTool: 'updateCustomerDetails',
    strategy: 'AUTO_REVERSE',
    compensationKind: 'DATABASE_ROLLBACK',
    trulyUndoesOriginal: true,
    requiresApproval: true,
    description:
      'Restores the customer’s previous address/contact fields (approval required for sensitive PII).',
  },
  'customer.update': {
    originalTool: 'customer.update',
    compensationTool: 'customer.update',
    strategy: 'AUTO_REVERSE',
    compensationKind: 'DATABASE_ROLLBACK',
    trulyUndoesOriginal: true,
    requiresApproval: true,
    description: 'Restores previous customer profile values (approval required).',
  },
  'payment.charge': {
    originalTool: 'payment.charge',
    compensationTool: 'executeRefund',
    strategy: 'AUTO_REVERSE',
    compensationKind: 'EXTERNAL_COMPENSATION',
    trulyUndoesOriginal: false,
    requiresApproval: true,
    description:
      'Issues a new compensating refund transaction externally (does not erase original charge history).',
  },
  sendEmail: {
    originalTool: 'sendEmail',
    compensationTool: 'sendEmail',
    strategy: 'CORRECTION_NOTICE',
    compensationKind: 'EXTERNAL_COMPENSATION',
    trulyUndoesOriginal: false,
    requiresApproval: true,
    description:
      'Dispatches a follow-up correction email. Original email CANNOT be recalled or truly undone.',
  },
  'email.send': {
    originalTool: 'email.send',
    compensationTool: 'email.send',
    strategy: 'CORRECTION_NOTICE',
    compensationKind: 'EXTERNAL_COMPENSATION',
    trulyUndoesOriginal: false,
    requiresApproval: true,
    description:
      'Dispatches a follow-up correction email. Original email CANNOT be recalled or truly undone.',
  },
  executeRefund: {
    originalTool: 'executeRefund',
    compensationTool: null,
    strategy: 'MANUAL_TASK',
    compensationKind: 'IRREVERSIBLE_REMEDIATION',
    trulyUndoesOriginal: false,
    requiresApproval: false,
    description:
      'Settled bank refunds cannot be truly undone; creates manual ops remediation alert.',
  },
  'payment.refund': {
    originalTool: 'payment.refund',
    compensationTool: null,
    strategy: 'MANUAL_TASK',
    compensationKind: 'IRREVERSIBLE_REMEDIATION',
    trulyUndoesOriginal: false,
    requiresApproval: false,
    description:
      'Settled bank refunds cannot be truly undone; creates manual ops remediation alert.',
  },
  'slack.notify': {
    originalTool: 'slack.notify',
    compensationTool: null,
    strategy: 'MANUAL_TASK',
    compensationKind: 'IRREVERSIBLE_REMEDIATION',
    trulyUndoesOriginal: false,
    requiresApproval: false,
    description: 'Posted Slack messages cannot be silently undone; requires manual correction.',
  },
};

function extractPreviousState(step: {
  inputPayload: unknown;
  outputPayload: unknown;
}): Record<string, unknown> {
  const out = (step.outputPayload ?? {}) as Record<string, unknown>;
  const inp = (step.inputPayload ?? {}) as Record<string, unknown>;

  if (out.previousState && typeof out.previousState === 'object') {
    return out.previousState as Record<string, unknown>;
  }
  if (typeof out.previousStatus === 'string') {
    return { status: out.previousStatus, orderId: out.orderId ?? inp.orderId };
  }
  if (out.previousAddress && typeof out.previousAddress === 'object') {
    return { previousAddress: out.previousAddress, customerId: out.customerId ?? inp.customerId };
  }
  if (inp.previousState && typeof inp.previousState === 'object') {
    return inp.previousState as Record<string, unknown>;
  }
  return {};
}

export class CompensationEngine {
  private readonly handlers: Record<string, CompensationHandlerSpec>;
  private readonly executor: CompensationExecutorFn;

  constructor(options: {
    executor: CompensationExecutorFn;
    customHandlers?: Record<string, CompensationHandlerSpec>;
  }) {
    this.executor = options.executor;
    this.handlers = { ...COMPENSATION_CATALOG, ...(options.customHandlers ?? {}) };
  }

  public getHandlerSpec(toolName: string): CompensationHandlerSpec | undefined {
    return this.handlers[toolName];
  }

  /**
   * Computes honest undo/compensation availability for every step in a workflow,
   * distinguishing true database rollbacks from external compensating transactions.
   */
  public async assessUndoAvailability(workflowId: string): Promise<WorkflowUndoAvailability> {
    const wf = await prisma.workflow.findUnique({
      where: { id: workflowId },
      include: {
        steps: { orderBy: { sequenceNo: 'desc' } },
        compensationLogs: true,
      },
    });
    if (!wf) {
      throw new OrchestratorError('WORKFLOW_NOT_FOUND', `Workflow "${workflowId}" not found.`, 404);
    }

    const steps: StepUndoAvailability[] = wf.steps.map((step) => {
      const spec = this.handlers[step.toolName];
      const existingComp = wf.compensationLogs.find((c) => c.originalStepId === step.id);
      const alreadyCompensated =
        existingComp?.status === 'COMPLETED' || existingComp?.status === 'SKIPPED_NON_REVERSIBLE';
      const previousState = extractPreviousState(step);
      const hasPreviousState = Object.keys(previousState).length > 0;

      if (step.status !== 'COMPLETED' && step.status !== 'COMPENSATED') {
        return {
          stepId: step.id,
          stepKey: step.stepKey,
          sequenceNo: step.sequenceNo,
          toolName: step.toolName,
          stepStatus: step.status,
          undoAvailable: false,
          compensationKind: spec?.compensationKind ?? 'IRREVERSIBLE_REMEDIATION',
          strategy: spec?.strategy ?? 'MANUAL_TASK',
          compensationTool: spec?.compensationTool ?? null,
          trulyUndoesOriginal: false,
          requiresApproval: spec?.requiresApproval ?? false,
          hasPreviousState,
          alreadyCompensated,
          reason: 'Step did not complete; no compensation needed.',
        };
      }

      if (!spec || spec.compensationKind === 'IRREVERSIBLE_REMEDIATION') {
        return {
          stepId: step.id,
          stepKey: step.stepKey,
          sequenceNo: step.sequenceNo,
          toolName: step.toolName,
          stepStatus: step.status,
          undoAvailable: false,
          compensationKind: 'IRREVERSIBLE_REMEDIATION',
          strategy: 'MANUAL_TASK',
          compensationTool: null,
          trulyUndoesOriginal: false,
          requiresApproval: false,
          hasPreviousState,
          alreadyCompensated,
          reason:
            spec?.description ??
            'No compensation handler registered; requires manual remediation.',
        };
      }

      return {
        stepId: step.id,
        stepKey: step.stepKey,
        sequenceNo: step.sequenceNo,
        toolName: step.toolName,
        stepStatus: step.status,
        undoAvailable: !alreadyCompensated && Boolean(spec.compensationTool),
        compensationKind: spec.compensationKind,
        strategy: spec.strategy,
        compensationTool: spec.compensationTool,
        trulyUndoesOriginal: spec.trulyUndoesOriginal,
        requiresApproval: spec.requiresApproval,
        hasPreviousState,
        alreadyCompensated,
        reason: alreadyCompensated
          ? 'Already compensated (duplicate compensation prevented).'
          : spec.description,
      };
    });

    const completedSteps = steps.filter(
      (s) => s.stepStatus === 'COMPLETED' || s.stepStatus === 'COMPENSATED',
    );
    return {
      workflowId: wf.id,
      workflowStatus: wf.status,
      canRollbackAny: steps.some((s) => s.undoAvailable),
      allTrulyReversible:
        completedSteps.length > 0 && completedSteps.every((s) => s.trulyUndoesOriginal),
      steps,
    };
  }

  /**
   * Executes a controlled reverse-order (LIFO) compensation sequence across all
   * completed steps in a partially completed or failed workflow.
   */
  public async compensateWorkflow(params: {
    workflowId: string;
    actorId: string;
    reason: string;
    approvedCompensationStepIds?: string[];
  }): Promise<CompensationRunResult> {
    const { workflowId, actorId, reason } = params;
    const preApproved = new Set(params.approvedCompensationStepIds ?? []);

    const wf = await prisma.workflow.findUnique({
      where: { id: workflowId },
      include: {
        steps: { orderBy: { sequenceNo: 'desc' } },
        compensationLogs: true,
        approvals: true,
      },
    });
    if (!wf) {
      throw new OrchestratorError('WORKFLOW_NOT_FOUND', `Workflow "${workflowId}" not found.`, 404);
    }

    // Enter COMPENSATING state when allowed
    if (wf.status !== 'COMPENSATING' && canWorkflowTransition(wf.status, 'COMPENSATING')) {
      assertWorkflowTransition(wf.status, 'COMPENSATING');
      await prisma.workflow.update({
        where: { id: wf.id },
        data: { status: 'COMPENSATING', version: { increment: 1 } },
      });
    }

    const compensatedStepIds: string[] = [];
    const skippedIrreversibleStepIds: string[] = [];
    const awaitingApprovalStepIds: string[] = [];
    const failedStepIds: string[] = [];
    const alreadyCompensatedStepIds: string[] = [];
    let anyExternalNonTrulyUndone = false;

    for (const step of wf.steps) {
      if (step.status !== 'COMPLETED' && step.status !== 'COMPENSATED') continue;

      const compIdemKey = `comp:${wf.id}:${step.id}`;
      const existing = wf.compensationLogs.find((c) => c.idempotencyKey === compIdemKey);

      // Duplicate compensation prevention!
      if (
        existing &&
        (existing.status === 'COMPLETED' || existing.status === 'SKIPPED_NON_REVERSIBLE')
      ) {
        alreadyCompensatedStepIds.push(step.id);
        continue;
      }

      const spec = this.handlers[step.toolName];
      const previousState = extractPreviousState(step);

      // Read-only steps need no rollback or compensation
      if (
        step.toolName === 'getOrderDetails' ||
        step.toolName === 'order.lookup' ||
        step.toolName === 'checkPaymentStatus' ||
        step.toolName === 'payment.verify' ||
        step.toolName === 'checkRefundEligibility' ||
        step.toolName === 'refund.check_eligibility' ||
        step.toolName === 'getCustomerDetails' ||
        step.toolName === 'prepareRefund' ||
        step.toolName === 'refund.prepare' ||
        step.toolName === 'prepareEmail' ||
        step.toolName === 'email.prepare' ||
        step.toolName === 'approval.request' ||
        step.toolName === 'workflow.record_result'
      ) {
        continue;
      }

      // Irreversible external operations — NEVER pretend they were truly undone!
      if (!spec || !spec.compensationTool || spec.compensationKind === 'IRREVERSIBLE_REMEDIATION') {
        anyExternalNonTrulyUndone = true;
        await prisma.compensationLog.upsert({
          where: { idempotencyKey: compIdemKey },
          update: { status: 'SKIPPED_NON_REVERSIBLE', executedAt: new Date() },
          create: {
            workflowId: wf.id,
            originalStepId: step.id,
            compensationTool: null,
            strategy: 'MANUAL_TASK',
            status: 'SKIPPED_NON_REVERSIBLE',
            reason:
              spec?.description ??
              'External operation cannot be automatically reversed; manual review required.',
            idempotencyKey: compIdemKey,
            inputPayload: { previousState } as Prisma.InputJsonValue,
            outputPayload: {
              trulyUndone: false,
              compensationKind: 'IRREVERSIBLE_REMEDIATION',
            } as Prisma.InputJsonValue,
            executedAt: new Date(),
          },
        });
        await prisma.workflowStep.update({
          where: { id: step.id },
          data: { status: 'SKIPPED_NON_REVERSIBLE', version: { increment: 1 } },
        });
        skippedIrreversibleStepIds.push(step.id);

        await appendAuditLog({
          workflowId: wf.id,
          actorId,
          actorType: 'SYSTEM',
          actorLabel: 'compensation-engine',
          action: 'compensation.skipped_irreversible',
          resourceType: 'workflow_step',
          resourceId: step.id,
          traceId: wf.traceId,
          details: {
            stepKey: step.stepKey,
            toolName: step.toolName,
            trulyUndone: false,
            compensationKind: 'IRREVERSIBLE_REMEDIATION',
          },
        });
        continue;
      }

      // Require approval for high-impact compensations (e.g., correction email, PII restore, refund reversal)
      const hasApproval =
        !spec.requiresApproval ||
        preApproved.has(step.id) ||
        wf.approvals.some(
          (a) =>
            a.stepId === step.id &&
            a.actionName === `compensate:${step.toolName}` &&
            a.status === 'APPROVED',
        );

      if (!hasApproval) {
        await prisma.compensationLog.upsert({
          where: { idempotencyKey: compIdemKey },
          update: { status: 'PENDING' },
          create: {
            workflowId: wf.id,
            originalStepId: step.id,
            compensationTool: spec.compensationTool,
            strategy: spec.strategy,
            status: 'PENDING',
            reason: `Approval required before executing compensation: ${spec.description}`,
            idempotencyKey: compIdemKey,
            inputPayload: {
              previousState,
              compensationKind: spec.compensationKind,
              trulyUndoesOriginal: spec.trulyUndoesOriginal,
            } as Prisma.InputJsonValue,
          },
        });
        awaitingApprovalStepIds.push(step.id);
        anyExternalNonTrulyUndone = true;

        await appendAuditLog({
          workflowId: wf.id,
          actorId,
          actorType: 'SYSTEM',
          actorLabel: 'compensation-engine',
          action: 'compensation.awaiting_approval',
          resourceType: 'workflow_step',
          resourceId: step.id,
          traceId: wf.traceId,
          details: {
            stepKey: step.stepKey,
            compensationTool: spec.compensationTool,
            compensationKind: spec.compensationKind,
          },
        });
        continue;
      }

      // Execute compensation handler & record result in CompensationLog
      await prisma.workflowStep.update({
        where: { id: step.id },
        data: { status: 'COMPENSATING', version: { increment: 1 } },
      });

      const compLog = await prisma.compensationLog.upsert({
        where: { idempotencyKey: compIdemKey },
        update: { status: 'EXECUTING', attemptCount: { increment: 1 } },
        create: {
          workflowId: wf.id,
          originalStepId: step.id,
          compensationTool: spec.compensationTool,
          strategy: spec.strategy,
          status: 'EXECUTING',
          reason,
          idempotencyKey: compIdemKey,
          inputPayload: {
            previousState,
            compensationKind: spec.compensationKind,
            trulyUndoesOriginal: spec.trulyUndoesOriginal,
          } as Prisma.InputJsonValue,
          attemptCount: 1,
        },
      });

      try {
        const res = await this.executor({
          workflowId: wf.id,
          stepId: step.id,
          stepKey: step.stepKey,
          originalTool: step.toolName,
          compensationTool: spec.compensationTool,
          previousState,
          originalOutput: (step.outputPayload ?? {}) as Record<string, unknown>,
          reason,
          idempotencyKey: compIdemKey,
        });

        if (!spec.trulyUndoesOriginal) {
          anyExternalNonTrulyUndone = true;
        }

        await prisma.compensationLog.update({
          where: { id: compLog.id },
          data: {
            status: 'COMPLETED',
            outputPayload: {
              ...res.output,
              compensationKind: spec.compensationKind,
              trulyUndone: spec.trulyUndoesOriginal,
            } as Prisma.InputJsonValue,
            externalRefId: res.externalRefId ?? null,
            lastError: null,
            executedAt: new Date(),
          },
        });

        await prisma.workflowStep.update({
          where: { id: step.id },
          data: { status: 'COMPENSATED', version: { increment: 1 } },
        });

        compensatedStepIds.push(step.id);

        await appendAuditLog({
          workflowId: wf.id,
          actorId,
          actorType: 'SYSTEM',
          actorLabel: 'compensation-engine',
          action:
            spec.compensationKind === 'DATABASE_ROLLBACK'
              ? 'compensation.db_rollback_completed'
              : 'compensation.external_transaction_completed',
          resourceType: 'workflow_step',
          resourceId: step.id,
          traceId: wf.traceId,
          details: {
            stepKey: step.stepKey,
            originalTool: step.toolName,
            compensationTool: spec.compensationTool,
            compensationKind: spec.compensationKind,
            trulyUndone: spec.trulyUndoesOriginal,
            externalRefId: res.externalRefId ?? null,
          },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Compensation handler failed.';

        await prisma.compensationLog.update({
          where: { id: compLog.id },
          data: { status: 'FAILED', lastError: message, executedAt: new Date() },
        });

        await prisma.workflowStep.update({
          where: { id: step.id },
          data: {
            status: 'COMPENSATION_FAILED',
            errorMessage: message,
            version: { increment: 1 },
          },
        });

        failedStepIds.push(step.id);

        await appendAuditLog({
          workflowId: wf.id,
          actorId,
          actorType: 'SYSTEM',
          actorLabel: 'compensation-engine',
          action: 'compensation.failed',
          resourceType: 'workflow_step',
          resourceId: step.id,
          traceId: wf.traceId,
          details: {
            stepKey: step.stepKey,
            compensationTool: spec.compensationTool,
            compensationKind: spec.compensationKind,
            error: message,
          },
        });
      }
    }

    let finalWorkflowStatus: WorkflowStatus = 'ROLLED_BACK';
    if (failedStepIds.length > 0) {
      finalWorkflowStatus = 'COMPENSATION_FAILED';
    } else if (
      skippedIrreversibleStepIds.length > 0 ||
      awaitingApprovalStepIds.length > 0 ||
      anyExternalNonTrulyUndone
    ) {
      finalWorkflowStatus = 'PARTIALLY_ROLLED_BACK';
    }

    await prisma.workflow.update({
      where: { id: wf.id },
      data: {
        status: finalWorkflowStatus,
        requiresManualReview:
          failedStepIds.length > 0 ||
          skippedIrreversibleStepIds.length > 0 ||
          awaitingApprovalStepIds.length > 0,
        completedAt: new Date(),
        version: { increment: 1 },
      },
    });

    const honestyNotice =
      finalWorkflowStatus === 'COMPENSATION_FAILED'
        ? 'One or more compensation handlers failed. Manual intervention required.'
        : finalWorkflowStatus === 'PARTIALLY_ROLLED_BACK'
          ? 'Irreversible or approval-gated external actions were NOT truly undone; follow-up remediation/approval is required.'
          : 'All reversible database updates were rolled back cleanly.';

    return {
      workflowId: wf.id,
      finalWorkflowStatus,
      compensatedStepIds,
      skippedIrreversibleStepIds,
      awaitingApprovalStepIds,
      failedStepIds,
      alreadyCompensatedStepIds,
      honestyNotice,
    };
  }
}
