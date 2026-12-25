import { createHash } from 'node:crypto';
import { Queue, type JobsOptions } from 'bullmq';
import IORedis from 'ioredis';
import { workerEnv } from './config/env';

export const QUEUE_NAMES = {
  WORKFLOWS: 'aegis-workflows',
  MAINTENANCE: 'aegis-maintenance',
  DEAD_LETTER: 'aegis-dlq',
} as const;

export type WorkflowJobAction = 'workflow.run' | 'workflow.resume' | 'workflow.recover';

export interface WorkflowJobPayload {
  action: WorkflowJobAction;
  workflowId: string;
  idempotencyKey: string;
  requestedBy: string;
  timeoutMs?: number;
  scheduledAt: string;
}

export interface DeadLetterJobPayload {
  originalQueue: string;
  originalJobId: string;
  payload: unknown;
  failureReason: string;
  attemptsMade: number;
  failedAt: string;
}

/**
 * Produces a BullMQ-safe deterministic jobId (no colons allowed by BullMQ)
 * for queue-level deduplication.
 * NOTE: Queue deduplication is ONLY the first layer — persistent PostgreSQL
 * IdempotencyRecord rows are always enforced for sensitive operations!
 */
export function buildDeterministicJobId(scope: string, key: string): string {
  const digest = createHash('sha256').update(`${scope}:${key}`).digest('hex').slice(0, 24);
  return `${scope.replace(/[^a-zA-Z0-9_-]/g, '_')}_${digest}`;
}

/**
 * Exponential backoff with jitter for controlled retries.
 */
export function calculateBackoffMs(
  attempt: number,
  baseMs = workerEnv.backoffBaseMs,
  maxMs = 30_000,
): number {
  const raw = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  const jitter = Math.floor(Math.random() * Math.min(500, Math.floor(raw * 0.25)));
  return Math.min(maxMs, raw + jitter);
}

export function createRedisConnection(redisUrl: string): IORedis {
  return new IORedis(redisUrl, {
    maxRetriesPerRequest: null, // Required by BullMQ
    enableReadyCheck: false,
  });
}

export function buildDefaultJobOptions(overrides?: Partial<JobsOptions>): JobsOptions {
  return {
    attempts: workerEnv.maxAttempts,
    backoff: {
      type: 'exponential',
      delay: workerEnv.backoffBaseMs,
    },
    removeOnComplete: { count: 200 },
    removeOnFail: false, // Retain failed jobs for inspection / replay
    ...overrides,
  };
}

export async function enqueueWorkflowJob(
  queue: Queue<WorkflowJobPayload>,
  payload: WorkflowJobPayload,
  options?: { delayMs?: number },
) {
  const jobId = buildDeterministicJobId(payload.action, payload.idempotencyKey);
  return queue.add(
    payload.action,
    payload,
    buildDefaultJobOptions({
      jobId,
      ...(options?.delayMs && options.delayMs > 0 ? { delay: options.delayMs } : {}),
    }),
  );
}

export async function moveToDeadLetterQueue(
  dlq: Queue<DeadLetterJobPayload>,
  entry: DeadLetterJobPayload,
) {
  const jobId = buildDeterministicJobId('dlq', `${entry.originalQueue}:${entry.originalJobId}`);
  return dlq.add('dead-letter', entry, {
    jobId,
    removeOnComplete: false,
    removeOnFail: false,
  });
}

export async function scheduleRecoverySweep(maintenanceQueue: Queue) {
  await maintenanceQueue.upsertJobScheduler(
    'aegis-recovery-sweep',
    { every: workerEnv.recoveryIntervalMs },
    {
      name: 'recovery.sweep_interrupted',
      data: { scheduledBy: workerEnv.workerId },
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 100 } },
    },
  );
}

export async function getQueueStatusSnapshot(connection: IORedis) {
  const workflows = new Queue(QUEUE_NAMES.WORKFLOWS, { connection });
  const maintenance = new Queue(QUEUE_NAMES.MAINTENANCE, { connection });
  const dlq = new Queue(QUEUE_NAMES.DEAD_LETTER, { connection });

  const [wfCounts, maintCounts, dlqCounts] = await Promise.all([
    workflows.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed'),
    maintenance.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed'),
    dlq.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed'),
  ]);

  await Promise.all([workflows.close(), maintenance.close(), dlq.close()]);

  return {
    workflows: wfCounts,
    maintenance: maintCounts,
    deadLetter: dlqCounts,
    capturedAt: new Date().toISOString(),
  };
}
