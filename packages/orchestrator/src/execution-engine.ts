import { createHash, randomUUID } from 'node:crypto';
import {
  appendAuditLog,
  prisma,
  type ErrorClass,
  type PolicyDecision,
  type Prisma,
  type ReversibilityClass,
  type RiskLevel,
  type StepStatus,
  type WorkflowStatus,
} from '@aegis/db';
import { CheckpointManager } from './checkpoint-manager';
import {
  DependencyNotSatisfiedError,
  DuplicateExecutionError,
  OrchestratorError,
  StepTimeoutError,
} from './errors';
import { assertWorkflowTransition, TERMINAL_WORKFLOW_STATES } from './state-machine';
import { resolveStepArguments } from './template-resolver';
import { withTimeout } from './timeout';

export interface EngineStepPlanInput {
  stepKey: string;
  sequenceNo: number;
  dependsOnKeys: string[];
  toolName: string;
  actionName?: string;
  description: string;
  inputPayload: Record<string, unknown>;
  reversibility: ReversibilityClass;
  riskLevel: RiskLevel;
  riskScore: number;
  policyDecision: PolicyDecision;
  requiresApproval: boolean;
  maxAttempts?: number;
}

export interface EngineCreateWorkflowInput {
  title: string;
  userPrompt: string;
  createdById: string;
  modelName?: string;
  planSummary?: string;
  parsedIntent?: Record<string, unknown>;
  idempotencyKey?: string;
  steps: EngineStepPlanInput[];
}

export interface StepRunnerRequest {
  workflowId: string;
  stepId: string;
  stepKey: string;
  toolName: string;
  args: Record<string, unknown>;
  idempotencyKey: string;
  attemptNo: number;
  approvalId?: string;
}

export interface StepRunnerResponse {
  output: Record<string, unknown>;
  externalRefId?: string;
}

export interface ReconcileResponse {
  status: 'COMPLETED' | 'NOT_EXECUTED' | 'UNKNOWN';
  output?: Record<string, unknown>;
  externalRefId?: string;
}

export interface WorkflowEngineOptions {
  stepRunner: (req: StepRunnerRequest) => Promise<StepRunnerResponse>;
  reconciler?: (req: {
    idempotencyKey: string;
    toolName: string;
    workflowId: string;
    stepId: string;
  }) => Promise<ReconcileResponse>;
  defaultTimeoutMs?: number;
  retryBackoffMs?: number;
  onStateChange?: (workflowId: string, eventType: string) => void | Promise<void>;
}

function hashObject(value: unknown): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
}

function classifyError(err: unknown): {
  errorClass: ErrorClass;
  code: string;
  message: string;
  retryable: boolean;
} {
  if (err instanceof StepTimeoutError) {
    return {
      errorClass: 'TIMEOUT_AMBIGUOUS',
      code: err.code,
      message: err.message,
      retryable: false, // Never blind-retry ambiguous timeouts!
    };
  }
  const message = err instanceof Error ? err.message : 'Unexpected step execution error.';
  if (/429|rate.?limit/i.test(message)) {
    return { errorClass: 'RATE_LIMITED', code: 'RATE_LIMITED', message, retryable: true };
  }
  if (/ECONNRESET|ETIMEDOUT|503|temporary|transient/i.test(message)) {
    return { errorClass: 'TRANSIENT', code: 'TRANSIENT_ERROR', message, retryable: true };
  }
  if (/policy|permission|approval|forbidden/i.test(message)) {
    return { errorClass: 'POLICY_VIOLATION', code: 'POLICY_VIOLATION', message, retryable: false };
  }
  return { errorClass: 'PERMANENT', code: 'STEP_EXECUTION_ERROR', message, retryable: false };
}

/**
 * PostgreSQL-backed Workflow Execution Engine.
 * Every workflow state change, step status, approval gate, checkpoint,
 * tool execution attempt, and audit entry is persisted directly in Postgres.
 */
export class PostgresWorkflowExecutionEngine {
  private readonly stepRunner: WorkflowEngineOptions['stepRunner'];
  private readonly reconciler?: WorkflowEngineOptions['reconciler'];
  private readonly defaultTimeoutMs: number;
  private readonly retryBackoffMs: number;
  private readonly checkpointManager = new CheckpointManager();
  private readonly onStateChange?: (workflowId: string, eventType: string) => void | Promise<void>;

  constructor(options: WorkflowEngineOptions) {
    this.stepRunner = options.stepRunner;
    this.reconciler = options.reconciler;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 15_000;
    this.retryBackoffMs = options.retryBackoffMs ?? 150;
    this.onStateChange = options.onStateChange;
  }

  private async notifyStateChange(workflowId: string, eventType: string) {
    if (!this.onStateChange) return;
    try {
      await this.onStateChange(workflowId, eventType);
    } catch {
      // Realtime notifications must never abort durable PostgreSQL workflow execution.
    }
  }

  /**
   * Persists a new workflow through CREATED -> PLANNING -> READY inside Postgres.
   */
  public async createWorkflow(input: EngineCreateWorkflowInput) {
    if (input.steps.length === 0) {
      throw new OrchestratorError(
        'EMPTY_PLAN',
        'Workflow plan must contain at least one step.',
        400,
      );
    }

    const traceId = `trc_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const orderedSteps = [...input.steps].sort((a, b) => a.sequenceNo - b.sequenceNo);
    const planHash = hashObject({ title: input.title, steps: orderedSteps });
    const maxRiskScore = Math.max(...orderedSteps.map((s) => s.riskScore), 0);
    const riskLevel: RiskLevel =
      maxRiskScore >= 85
        ? 'CRITICAL'
        : maxRiskScore >= 60
          ? 'HIGH'
          : maxRiskScore >= 35
            ? 'MEDIUM'
            : 'LOW';

    const created = await prisma.$transaction(
      async (tx) => {
        const wf = await tx.workflow.create({
          data: {
            traceId,
            title: input.title,
            userPrompt: input.userPrompt,
            parsedIntent: (input.parsedIntent ?? {}) as Prisma.InputJsonValue,
            planSummary: input.planSummary ?? null,
            planHash,
            modelName: input.modelName ?? 'aegis-planner',
            status: 'CREATED',
            riskLevel,
            maxRiskScore,
            providerMode: 'MOCK',
            idempotencyKey: input.idempotencyKey ?? null,
            createdById: input.createdById,
          },
        });

        // Explicit lifecycle progression: CREATED -> PLANNING -> READY
        assertWorkflowTransition('CREATED', 'PLANNING');
        await tx.workflow.update({
          where: { id: wf.id },
          data: { status: 'PLANNING', version: { increment: 1 } },
        });

        // Batch-create steps and checkpoints cleanly to minimize cloud DB round-trips
        for (const s of orderedSteps) {
          const stepIdemKey = `${wf.id}:${s.stepKey}`;
          const initialStepStatus = s.dependsOnKeys.length === 0 ? 'READY' : 'BLOCKED_BY_DEPENDENCY';
          await tx.workflowStep.create({
            data: {
              workflowId: wf.id,
              stepKey: s.stepKey,
              sequenceNo: s.sequenceNo,
              dependsOnKeys: s.dependsOnKeys,
              toolName: s.toolName,
              actionName: s.actionName ?? s.toolName,
              description: s.description,
              status: initialStepStatus,
              reversibility: s.reversibility,
              riskLevel: s.riskLevel,
              riskScore: s.riskScore,
              policyDecision: s.policyDecision,
              requiresApproval: s.requiresApproval,
              inputPayload: s.inputPayload as Prisma.InputJsonValue,
              idempotencyKey: stepIdemKey,
              maxAttempts: s.maxAttempts ?? 3,
              checkpoints: {
                create: {
                  workflowId: wf.id,
                  checkpointSeq: 1,
                  phase: 'PRE_EXECUTION',
                  stepStatusAtSnapshot: initialStepStatus,
                  attemptNo: 0,
                  idempotencyKey: stepIdemKey,
                  inputSnapshot: s.inputPayload as Prisma.InputJsonValue,
                  stateHash: hashObject({ stepKey: s.stepKey, input: s.inputPayload }),
                },
              },
            },
          });
        }

        assertWorkflowTransition('PLANNING', 'READY');
        return tx.workflow.update({
          where: { id: wf.id },
          data: { status: 'READY', version: { increment: 1 } },
          include: { steps: { orderBy: { sequenceNo: 'asc' } } },
        });
      },
      { maxWait: 10_000, timeout: 30_000 },
    );

    await appendAuditLog({
      workflowId: created.id,
      actorId: input.createdById,
      actorType: 'USER',
      actorLabel: input.createdById,
      action: 'workflow.user_request',
      resourceType: 'workflow',
      resourceId: created.id,
      traceId: created.traceId,
      details: {
        title: created.title,
        userPrompt: input.userPrompt,
      },
    });

    await appendAuditLog({
      workflowId: created.id,
      actorId: input.createdById,
      actorType: 'AGENT',
      actorLabel: input.modelName ?? 'aegis-planner',
      action: 'workflow.plan_generated',
      resourceType: 'workflow',
      resourceId: created.id,
      traceId: created.traceId,
      details: {
        stepCount: created.steps.length,
        riskLevel,
        maxRiskScore,
        planHash,
        planSummary: input.planSummary ?? null,
        selectedTools: created.steps.map((s) => ({
          stepKey: s.stepKey,
          sequenceNo: s.sequenceNo,
          toolName: s.toolName,
          riskLevel: s.riskLevel,
          riskScore: s.riskScore,
          policyDecision: s.policyDecision,
          requiresApproval: s.requiresApproval,
        })),
      },
    });

    await appendAuditLog({
      workflowId: created.id,
      actorId: input.createdById,
      actorType: 'SYSTEM',
      actorLabel: 'workflow-engine',
      action: 'workflow.created_ready',
      resourceType: 'workflow',
      resourceId: created.id,
      traceId: created.traceId,
      details: { stepCount: created.steps.length, riskLevel, maxRiskScore, planHash },
    });

    await this.notifyStateChange(created.id, 'workflow.created_ready');
    return created;
  }

  private async transitionWorkflow(
    workflowId: string,
    to: WorkflowStatus,
    extra?: Prisma.WorkflowUpdateInput,
  ) {
    const current = await prisma.workflow.findUnique({ where: { id: workflowId } });
    if (!current) {
      throw new OrchestratorError('WORKFLOW_NOT_FOUND', `Workflow "${workflowId}" not found.`, 404);
    }
    assertWorkflowTransition(current.status, to);

    const updated = await prisma.workflow.update({
      where: { id: workflowId },
      data: {
        status: to,
        version: { increment: 1 },
        ...extra,
      },
    });
    await this.notifyStateChange(workflowId, `workflow.${to.toLowerCase()}`);
    return updated;
  }

  /**
   * Executes or resumes a workflow strictly from PostgreSQL state.
   * Stops durably at WAITING_FOR_APPROVAL if a gated step lacks valid approval.
   */
  public async runWorkflow(workflowId: string, options?: { timeoutMs?: number }) {
    const timeoutMs = options?.timeoutMs ?? this.defaultTimeoutMs;
    const workflow = await prisma.workflow.findUnique({
      where: { id: workflowId },
      include: {
        steps: { orderBy: { sequenceNo: 'asc' } },
        approvals: true,
        checkpoints: { orderBy: { checkpointSeq: 'desc' } },
      },
    });

    if (!workflow) {
      throw new OrchestratorError('WORKFLOW_NOT_FOUND', `Workflow "${workflowId}" not found.`, 404);
    }
    if (TERMINAL_WORKFLOW_STATES.has(workflow.status)) {
      throw new OrchestratorError(
        'WORKFLOW_TERMINAL',
        `Workflow is already in terminal state "${workflow.status}".`,
        409,
      );
    }

    if (workflow.status !== 'RUNNING') {
      await this.transitionWorkflow(workflowId, 'RUNNING', {
        startedAt: workflow.startedAt ?? new Date(),
        failureReason: null,
      });
    }

    const outputsByStepKey = new Map<string, Record<string, unknown>>();
    const completedStepKeys = new Set<string>();

    // Hydrate completed outputs directly from Postgres (enables safe resume!)
    for (const step of workflow.steps) {
      if (step.status === 'COMPLETED') {
        completedStepKeys.add(step.stepKey);
        if (step.outputPayload && typeof step.outputPayload === 'object') {
          outputsByStepKey.set(step.stepKey, step.outputPayload as Record<string, unknown>);
        }
      }
    }

    for (const step of workflow.steps) {
      if (step.status === 'COMPLETED') continue;

      // Re-check live Postgres workflow status so pause/cancel interrupts cleanly between steps
      const liveWf = await prisma.workflow.findUnique({
        where: { id: workflowId },
        select: { status: true },
      });
      if (!liveWf || liveWf.status === 'PAUSED' || liveWf.status === 'CANCELLED') {
        return prisma.workflow.findUniqueOrThrow({
          where: { id: workflowId },
          include: {
            steps: { orderBy: { sequenceNo: 'asc' } },
            approvals: true,
            checkpoints: { orderBy: { createdAt: 'asc' } },
            toolExecutions: { orderBy: { attemptNo: 'asc' } },
          },
        });
      }

      // Hard dependency enforcement
      const missingDeps = step.dependsOnKeys.filter((dep) => !completedStepKeys.has(dep));
      if (missingDeps.length > 0) {
        throw new DependencyNotSatisfiedError(step.stepKey, missingDeps);
      }

      // Approval gate check (loaded fresh from Postgres!)
      let verifiedApprovalId: string | undefined;
      if (step.requiresApproval) {
        const approved = workflow.approvals.find(
          (a) =>
            a.stepId === step.id &&
            a.status === 'APPROVED' &&
            a.planHash === workflow.planHash &&
            a.expiresAt.getTime() > Date.now(),
        );

        if (!approved) {
          const existingPending = workflow.approvals.find(
            (a) =>
              a.stepId === step.id && a.status === 'PENDING' && a.expiresAt.getTime() > Date.now(),
          );

          let pendingApprovalId = existingPending?.id;
          if (!existingPending) {
            const createdApproval = await prisma.approval.create({
              data: {
                workflowId: workflow.id,
                stepId: step.id,
                actionName: step.actionName,
                toolName: step.toolName,
                planHash: workflow.planHash,
                status: 'PENDING',
                riskLevel: step.riskLevel,
                riskScore: step.riskScore,
                requiredApprovals: step.policyDecision === 'REQUIRE_DUAL_APPROVAL' ? 2 : 1,
                humanSummary: step.description,
                triggeredRules: (step.policyEvaluation ?? []) as Prisma.InputJsonValue,
                originalPayload: step.inputPayload as Prisma.InputJsonValue,
                requestedById: workflow.createdById,
                expiresAt: new Date(Date.now() + 4 * 60 * 60 * 1000),
              },
            });
            pendingApprovalId = createdApproval.id;

            await appendAuditLog({
              workflowId: workflow.id,
              actorType: 'SYSTEM',
              actorLabel: 'policy-engine',
              action: 'policy.evaluated',
              resourceType: 'workflow_step',
              resourceId: step.id,
              traceId: workflow.traceId,
              details: {
                stepKey: step.stepKey,
                toolName: step.toolName,
                riskLevel: step.riskLevel,
                riskScore: step.riskScore,
                policyDecision: step.policyDecision,
                requiresApproval: true,
              },
            });

            await appendAuditLog({
              workflowId: workflow.id,
              actorId: workflow.createdById,
              actorType: 'SYSTEM',
              actorLabel: 'approval-engine',
              action: 'approval.requested',
              resourceType: 'approval',
              resourceId: createdApproval.id,
              traceId: workflow.traceId,
              details: {
                stepKey: step.stepKey,
                toolName: step.toolName,
                riskLevel: step.riskLevel,
                riskScore: step.riskScore,
                requiredApprovals: createdApproval.requiredApprovals,
                reason: step.description,
              },
            });
          }

          await prisma.workflowStep.update({
            where: { id: step.id },
            data: { status: 'AWAITING_APPROVAL', version: { increment: 1 } },
          });
          await this.transitionWorkflow(workflowId, 'WAITING_FOR_APPROVAL');

          await appendAuditLog({
            workflowId: workflow.id,
            actorType: 'SYSTEM',
            actorLabel: 'workflow-engine',
            action: 'workflow.paused_waiting_for_approval',
            resourceType: 'workflow_step',
            resourceId: step.id,
            traceId: workflow.traceId,
            details: { stepKey: step.stepKey, toolName: step.toolName, approvalId: pendingApprovalId },
          });

          return prisma.workflow.findUniqueOrThrow({
            where: { id: workflowId },
            include: {
              steps: { orderBy: { sequenceNo: 'asc' } },
              approvals: true,
              checkpoints: { orderBy: { createdAt: 'asc' } },
              toolExecutions: { orderBy: { attemptNo: 'asc' } },
            },
          });
        }
        verifiedApprovalId = approved.id;
      }

      // Resolve {{step_N.field}} references strictly from earlier COMPLETED steps
      const resolvedArgs = resolveStepArguments(
        (step.inputPayload ?? {}) as Record<string, unknown>,
        outputsByStepKey,
      );

      await this.executeStepSafely({
        workflowId: workflow.id,
        traceId: workflow.traceId,
        allSteps: workflow.steps,
        workflowVersion: workflow.version,
        step,
        resolvedArgs,
        verifiedApprovalId,
        timeoutMs,
        outputsByStepKey,
        completedStepKeys,
      });

      const afterStep = await prisma.workflow.findUnique({
        where: { id: workflowId },
        select: { status: true },
      });
      if (afterStep?.status === 'FAILED') {
        break;
      }
    }

    const refreshed = await prisma.workflow.findUniqueOrThrow({
      where: { id: workflowId },
      include: { steps: { orderBy: { sequenceNo: 'asc' } } },
    });

    if (
      refreshed.status === 'RUNNING' &&
      refreshed.steps.every((s) => s.status === 'COMPLETED' || s.status === 'SKIPPED')
    ) {
      await this.transitionWorkflow(workflowId, 'COMPLETED', { completedAt: new Date() });
      await appendAuditLog({
        workflowId: workflow.id,
        actorType: 'SYSTEM',
        actorLabel: 'workflow-engine',
        action: 'workflow.completed',
        resourceType: 'workflow',
        resourceId: workflow.id,
        traceId: workflow.traceId,
        details: { completedSteps: refreshed.steps.length },
      });
    }

    return prisma.workflow.findUniqueOrThrow({
      where: { id: workflowId },
      include: {
        steps: { orderBy: { sequenceNo: 'asc' } },
        approvals: true,
        checkpoints: { orderBy: { createdAt: 'asc' } },
        toolExecutions: { orderBy: { attemptNo: 'asc' } },
      },
    });
  }

  private async executeStepSafely(params: {
    workflowId: string;
    traceId: string;
    allSteps: Array<{ id: string; stepKey: string }>;
    workflowVersion: number;
    step: {
      id: string;
      stepKey: string;
      toolName: string;
      idempotencyKey: string;
      riskLevel: RiskLevel;
      riskScore: number;
      policyDecision: PolicyDecision;
      requiresApproval: boolean;
      attemptCount: number;
      maxAttempts: number;
      status: StepStatus;
      version: number;
    };
    resolvedArgs: Record<string, unknown>;
    verifiedApprovalId?: string;
    timeoutMs: number;
    outputsByStepKey: Map<string, Record<string, unknown>>;
    completedStepKeys: Set<string>;
  }) {
    const { step, workflowId, traceId, resolvedArgs, verifiedApprovalId, timeoutMs } = params;
    const isSensitive = step.requiresApproval;
    // Sensitive operations allow ONLY ONE execution attempt to prevent duplicate side effects.
    const maxAttempts = isSensitive ? 1 : Math.max(1, step.maxAttempts);

    // Atomic conditional claim in PostgreSQL (optimistic concurrency guard)
    const claim = await prisma.workflowStep.updateMany({
      where: {
        id: step.id,
        version: step.version,
        status: {
          in: ['PENDING', 'READY', 'BLOCKED_BY_DEPENDENCY', 'RETRYING', 'AWAITING_APPROVAL'],
        },
      },
      data: {
        status: 'RUNNING',
        startedAt: new Date(),
        version: { increment: 1 },
      },
    });
    if (claim.count === 0) {
      throw new DuplicateExecutionError(step.stepKey);
    }

    const baseAttempt = step.attemptCount;
    for (let localTry = 1; localTry <= maxAttempts; localTry++) {
      const attemptNo = baseAttempt + localTry;
      const execIdemKey = isSensitive
        ? step.idempotencyKey // Deterministic single key for sensitive steps!
        : `${step.idempotencyKey}:attempt_${attemptNo}`;
      const attemptStartedAt = Date.now();

      // Persist ToolExecution row BEFORE calling external handler (unique idempotencyKey!)
      let toolExecId: string;
      try {
        const createdExec = await prisma.toolExecution.create({
          data: {
            workflowId,
            stepId: step.id,
            toolName: step.toolName,
            attemptNo,
            idempotencyKey: execIdemKey,
            status: 'STARTED',
            inputPayload: resolvedArgs as Prisma.InputJsonValue,
          },
        });
        toolExecId = createdExec.id;
      } catch {
        throw new DuplicateExecutionError(step.stepKey);
      }

      // Write-ahead INTENT_RECORDED checkpoint before side effect
      const maxCp = await prisma.checkpoint.aggregate({
        where: { stepId: step.id },
        _max: { checkpointSeq: true },
      });
      await prisma.checkpoint.create({
        data: {
          workflowId,
          stepId: step.id,
          checkpointSeq: (maxCp._max.checkpointSeq ?? 0) + 1,
          phase: 'INTENT_RECORDED',
          stepStatusAtSnapshot: 'RUNNING',
          attemptNo,
          idempotencyKey: execIdemKey,
          inputSnapshot: resolvedArgs as Prisma.InputJsonValue,
          stateHash: hashObject({ stepKey: step.stepKey, execIdemKey, attemptNo }),
        },
      });

      await prisma.workflowStep.update({
        where: { id: step.id },
        data: { attemptCount: attemptNo },
      });

      await appendAuditLog({
        workflowId,
        actorType: 'SYSTEM',
        actorLabel: 'policy-engine',
        action: 'policy.evaluated',
        resourceType: 'workflow_step',
        resourceId: step.id,
        traceId,
        details: {
          stepKey: step.stepKey,
          toolName: step.toolName,
          riskLevel: step.riskLevel,
          riskScore: step.riskScore,
          policyDecision: step.policyDecision,
          requiresApproval: step.requiresApproval,
          approvalVerified: Boolean(verifiedApprovalId),
        },
      });

      await appendAuditLog({
        workflowId,
        actorType: 'SYSTEM',
        actorLabel: 'workflow-engine',
        action: 'tool.execution_attempt',
        resourceType: 'tool_execution',
        resourceId: toolExecId,
        traceId,
        details: {
          stepKey: step.stepKey,
          toolName: step.toolName,
          attemptNo,
          idempotencyKey: execIdemKey,
          args: resolvedArgs,
        },
      });
      await this.notifyStateChange(workflowId, 'step.running');

      try {
        const response = await withTimeout(
          this.stepRunner({
            workflowId,
            stepId: step.id,
            stepKey: step.stepKey,
            toolName: step.toolName,
            args: resolvedArgs,
            idempotencyKey: execIdemKey,
            attemptNo,
            approvalId: verifiedApprovalId,
          }),
          timeoutMs,
          step.stepKey,
        );

        const durationMs = Date.now() - attemptStartedAt;
        const completedAt = new Date();

        await prisma.$transaction(
          async (tx) => {
            await tx.toolExecution.update({
              where: { id: toolExecId },
              data: {
                status: 'SUCCEEDED',
                outputPayload: response.output as Prisma.InputJsonValue,
                externalRefId: response.externalRefId ?? null,
                durationMs,
                completedAt,
              },
            });

            await tx.workflowStep.update({
              where: { id: step.id },
              data: {
                status: 'COMPLETED',
                outputPayload: response.output as Prisma.InputJsonValue,
                externalRefId: response.externalRefId ?? null,
                completedAt,
                version: { increment: 1 },
              },
            });
          },
          { maxWait: 10_000, timeout: 30_000 },
        );

        params.outputsByStepKey.set(step.stepKey, response.output);
        params.completedStepKeys.add(step.stepKey);

        const completedIds = params.allSteps
          .filter((s) => params.completedStepKeys.has(s.stepKey))
          .map((s) => s.id);
        const pendingIds = params.allSteps
          .filter((s) => !params.completedStepKeys.has(s.stepKey))
          .map((s) => s.id);
        const resultsByStepKey: Record<string, Record<string, unknown>> = {};
        for (const [k, v] of params.outputsByStepKey.entries()) {
          resultsByStepKey[k] = v;
        }

        await this.checkpointManager.saveStepCompletionCheckpoint({
          workflowId,
          stepId: step.id,
          stepKey: step.stepKey,
          attemptNo,
          idempotencyKey: execIdemKey,
          externalRefId: response.externalRefId ?? null,
          inputSnapshot: resolvedArgs,
          outputSnapshot: response.output,
          workflowVersion: params.workflowVersion,
          completedStepIds: completedIds,
          pendingStepIds: pendingIds,
          completedStepKeys: Array.from(params.completedStepKeys),
          resultsByStepKey,
          totalSteps: params.allSteps.length,
        });

        await appendAuditLog({
          workflowId,
          actorType: 'SYSTEM',
          actorLabel: 'workflow-engine',
          action: 'tool.execution_result',
          resourceType: 'tool_execution',
          resourceId: toolExecId,
          traceId,
          details: {
            stepKey: step.stepKey,
            toolName: step.toolName,
            attemptNo,
            durationMs,
            externalRefId: response.externalRefId ?? null,
            output: response.output,
          },
        });

        await appendAuditLog({
          workflowId,
          actorType: 'SYSTEM',
          actorLabel: 'checkpoint-manager',
          action: 'checkpoint.saved',
          resourceType: 'workflow_step',
          resourceId: step.id,
          traceId,
          details: {
            stepKey: step.stepKey,
            attemptNo,
            completedCount: completedIds.length,
            pendingCount: pendingIds.length,
            totalSteps: params.allSteps.length,
          },
        });

        await appendAuditLog({
          workflowId,
          actorType: 'SYSTEM',
          actorLabel: 'workflow-engine',
          action: 'step.completed',
          resourceType: 'workflow_step',
          resourceId: step.id,
          traceId,
          details: { stepKey: step.stepKey, toolName: step.toolName, attemptNo, durationMs },
        });
        await this.notifyStateChange(workflowId, 'step.completed');
        return;
      } catch (err) {
        const classified = classifyError(err);
        const durationMs = Date.now() - attemptStartedAt;
        const canRetry = !isSensitive && classified.retryable && localTry < maxAttempts;

        await prisma.toolExecution.update({
          where: { id: toolExecId },
          data: {
            status: classified.errorClass === 'TIMEOUT_AMBIGUOUS' ? 'TIMEOUT_AMBIGUOUS' : 'FAILED',
            errorClass: classified.errorClass,
            errorCode: classified.code,
            errorMessage: classified.message,
            durationMs,
            completedAt: new Date(),
          },
        });

        if (canRetry) {
          const backoffMs = this.retryBackoffMs * localTry;
          await prisma.workflowStep.update({
            where: { id: step.id },
            data: {
              status: 'RETRYING',
              errorClass: classified.errorClass,
              errorCode: classified.code,
              errorMessage: classified.message,
            },
          });
          await appendAuditLog({
            workflowId,
            actorType: 'SYSTEM',
            actorLabel: 'workflow-engine',
            action: 'step.retried',
            resourceType: 'workflow_step',
            resourceId: step.id,
            traceId,
            details: {
              stepKey: step.stepKey,
              toolName: step.toolName,
              attemptNo,
              nextAttemptNo: attemptNo + 1,
              errorClass: classified.errorClass,
              backoffMs,
            },
          });
          await this.notifyStateChange(workflowId, 'step.retried');
          await new Promise((r) => setTimeout(r, backoffMs));
          continue;
        }

        await prisma.workflowStep.update({
          where: { id: step.id },
          data: {
            status: classified.errorClass === 'TIMEOUT_AMBIGUOUS' ? 'RECONCILING' : 'FAILED',
            errorClass: classified.errorClass,
            errorCode: classified.code,
            errorMessage: classified.message,
            failedAt: new Date(),
            version: { increment: 1 },
          },
        });

        await this.transitionWorkflow(workflowId, 'FAILED', {
          failureReason: `${step.stepKey} (${step.toolName}): ${classified.message}`,
          requiresManualReview: isSensitive || classified.errorClass === 'TIMEOUT_AMBIGUOUS',
        });

        await appendAuditLog({
          workflowId,
          actorType: 'SYSTEM',
          actorLabel: 'workflow-engine',
          action: 'step.failed',
          resourceType: 'workflow_step',
          resourceId: step.id,
          traceId,
          details: {
            stepKey: step.stepKey,
            toolName: step.toolName,
            errorClass: classified.errorClass,
            errorCode: classified.code,
            message: classified.message,
            attemptNo,
          },
        });
        return;
      }
    }
  }

  public async pauseWorkflow(workflowId: string, actorId: string) {
    const updated = await this.transitionWorkflow(workflowId, 'PAUSED');
    await appendAuditLog({
      workflowId,
      actorId,
      actorType: 'USER',
      actorLabel: actorId,
      action: 'workflow.paused',
      resourceType: 'workflow',
      resourceId: workflowId,
      traceId: updated.traceId,
    });
    return updated;
  }

  public async cancelWorkflow(workflowId: string, actorId: string) {
    const updated = await this.transitionWorkflow(workflowId, 'CANCELLED', {
      completedAt: new Date(),
    });
    await prisma.workflowStep.updateMany({
      where: {
        workflowId,
        status: { in: ['PENDING', 'READY', 'BLOCKED_BY_DEPENDENCY', 'AWAITING_APPROVAL'] },
      },
      data: { status: 'SKIPPED' },
    });
    await appendAuditLog({
      workflowId,
      actorId,
      actorType: 'USER',
      actorLabel: actorId,
      action: 'workflow.cancelled',
      resourceType: 'workflow',
      resourceId: workflowId,
      traceId: updated.traceId,
    });
    return updated;
  }

  /**
   * Moves a FAILED workflow into RECOVERING, checks any ambiguous RECONCILING
   * steps against the reconciler before marking them COMPLETED or READY to resume.
   */
  public async recoverWorkflow(workflowId: string, actorId: string) {
    await this.transitionWorkflow(workflowId, 'RECOVERING');
    const wf = await prisma.workflow.findUniqueOrThrow({
      where: { id: workflowId },
      include: { steps: { orderBy: { sequenceNo: 'asc' } } },
    });

    for (const step of wf.steps) {
      if (step.status !== 'RECONCILING' && step.status !== 'FAILED') continue;

      if (step.status === 'RECONCILING' && this.reconciler) {
        const rec = await this.reconciler({
          idempotencyKey: step.idempotencyKey,
          toolName: step.toolName,
          workflowId: wf.id,
          stepId: step.id,
        });
        if (rec.status === 'COMPLETED') {
          await prisma.workflowStep.update({
            where: { id: step.id },
            data: {
              status: 'COMPLETED',
              outputPayload: (rec.output ?? {}) as Prisma.InputJsonValue,
              externalRefId: rec.externalRefId ?? null,
              completedAt: new Date(),
              version: { increment: 1 },
            },
          });
          continue;
        }
      }

      // Only non-sensitive steps can be auto-reset to READY; sensitive ambiguous steps require manual review.
      if (!step.requiresApproval || step.status === 'FAILED') {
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
      }
    }

    const ready = await this.transitionWorkflow(workflowId, 'READY', { failureReason: null });
    await appendAuditLog({
      workflowId,
      actorId,
      actorType: 'USER',
      actorLabel: actorId,
      action: 'workflow.recovered_ready',
      resourceType: 'workflow',
      resourceId: workflowId,
      traceId: ready.traceId,
    });

    return prisma.workflow.findUniqueOrThrow({
      where: { id: workflowId },
      include: {
        steps: { orderBy: { sequenceNo: 'asc' } },
        checkpoints: true,
        toolExecutions: true,
      },
    });
  }
}
