import { appendAuditLog, idempotencyStore } from '@aegis/db';
import {
  isNonIdempotentExternalTool,
  PostgresWorkflowExecutionEngine,
  RecoveryManager,
} from '@aegis/orchestrator';
import { SafeToolRegistry } from '@aegis/tools';
import type { Job, Queue } from 'bullmq';
import { workerEnv } from '../config/env';
import {
  moveToDeadLetterQueue,
  QUEUE_NAMES,
  type DeadLetterJobPayload,
  type WorkflowJobPayload,
} from '../queues';

const toolRegistry = new SafeToolRegistry();

function extractExternalRef(out: Record<string, unknown>): string | undefined {
  if (typeof out.refundId === 'string') return out.refundId;
  if (typeof out.messageId === 'string') return out.messageId;
  return undefined;
}

/**
 * Execution engine remains the single source of truth in PostgreSQL.
 * BullMQ is strictly a resilient delivery/scheduling layer.
 * Sensitive external tools are additionally guarded by persistent PostgreSQL
 * IdempotencyRecord rows independent of BullMQ queue deduplication.
 */
export const executionEngine = new PostgresWorkflowExecutionEngine({
  stepRunner: async (req) => {
    const entry = toolRegistry.get(req.toolName);
    if (!entry) {
      return {
        output: { toolName: req.toolName, status: 'MOCK_OK', simulated: true },
      };
    }

    const parsedArgs = entry.tool.inputSchema.parse(req.args);
    const runTool = async () => {
      const out = await entry.tool.execute(parsedArgs, {
        actorId: workerEnv.workerId,
        actorRole: 'OPERATOR',
        workflowId: req.workflowId,
        stepId: req.stepId,
        approvalId: req.approvalId,
        idempotencyKey: req.idempotencyKey,
      });
      return { output: out, externalRefId: extractExternalRef(out) };
    };

    if (isNonIdempotentExternalTool(req.toolName)) {
      const guarded = await idempotencyStore.executeWithReconciliation({
        idempotencyKey: req.idempotencyKey,
        scope: 'worker.step',
        operationName: req.toolName,
        payload: parsedArgs,
        workerId: workerEnv.workerId,
        workflowId: req.workflowId,
        stepId: req.stepId,
        execute: runTool,
      });
      return {
        output: guarded.output,
        externalRefId: guarded.externalRefId ?? undefined,
      };
    }

    return runTool();
  },
  defaultTimeoutMs: workerEnv.jobTimeoutMs,
});

export const recoveryManager = new RecoveryManager();

async function runWithJobTimeout<T>(promise: Promise<T>, timeoutMs: number, jobId: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Worker job "${jobId}" timed out after ${timeoutMs}ms.`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function processWorkflowJob(job: Job<WorkflowJobPayload>) {
  const { action, workflowId, requestedBy, timeoutMs } = job.data;
  const effectiveTimeout = timeoutMs ?? workerEnv.jobTimeoutMs;

  if (action === 'workflow.recover') {
    return runWithJobTimeout(
      recoveryManager.recover(workflowId, requestedBy),
      effectiveTimeout,
      job.id ?? workflowId,
    );
  }

  return runWithJobTimeout(
    executionEngine.runWorkflow(workflowId, { timeoutMs: effectiveTimeout }),
    effectiveTimeout,
    job.id ?? workflowId,
  );
}

export async function handleFailedWorkflowJob(
  dlq: Queue<DeadLetterJobPayload>,
  job: Job<WorkflowJobPayload> | undefined,
  err: Error,
) {
  if (!job) return;
  const maxAttempts = job.opts.attempts ?? workerEnv.maxAttempts;
  const exhausted = job.attemptsMade >= maxAttempts;

  if (exhausted) {
    await moveToDeadLetterQueue(dlq, {
      originalQueue: QUEUE_NAMES.WORKFLOWS,
      originalJobId: String(job.id ?? job.data.idempotencyKey),
      payload: job.data,
      failureReason: err.message,
      attemptsMade: job.attemptsMade,
      failedAt: new Date().toISOString(),
    });

    await appendAuditLog({
      workflowId: job.data.workflowId,
      actorType: 'SYSTEM',
      actorLabel: workerEnv.workerId,
      action: 'worker.job_moved_to_dlq',
      resourceType: 'bullmq_job',
      resourceId: String(job.id ?? job.data.idempotencyKey),
      details: {
        action: job.data.action,
        attemptsMade: job.attemptsMade,
        failureReason: err.message,
      },
    });
  }
}
