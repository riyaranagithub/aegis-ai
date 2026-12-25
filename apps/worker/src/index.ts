import { Queue, Worker } from 'bullmq';
import { workerEnv } from './config/env';
import {
  handleFailedWorkflowJob,
  processWorkflowJob,
  recoveryManager,
} from './processors/workflow.processor';
import {
  createRedisConnection,
  QUEUE_NAMES,
  scheduleRecoverySweep,
  type DeadLetterJobPayload,
  type WorkflowJobPayload,
} from './queues';

async function main() {
  if (!workerEnv.redisUrl) {
    console.warn(
      '[aegis-worker] REDIS_URL is not configured. BullMQ workers are idle until REDIS_URL (e.g., Upstash Redis or Render Redis) is set in apps/worker/.env.',
    );
    return;
  }

  const connection = createRedisConnection(workerEnv.redisUrl);
  const dlq = new Queue<DeadLetterJobPayload>(QUEUE_NAMES.DEAD_LETTER, { connection });
  const maintenanceQueue = new Queue(QUEUE_NAMES.MAINTENANCE, { connection });

  const workflowWorker = new Worker<WorkflowJobPayload>(
    QUEUE_NAMES.WORKFLOWS,
    processWorkflowJob,
    {
      connection,
      concurrency: workerEnv.concurrency,
      lockDuration: workerEnv.jobTimeoutMs + 10_000,
    },
  );

  workflowWorker.on('failed', (job, err) => {
    void handleFailedWorkflowJob(dlq, job, err);
  });

  const maintenanceWorker = new Worker(
    QUEUE_NAMES.MAINTENANCE,
    async () => {
      const interrupted = await recoveryManager.detectInterruptedWorkflows({ staleAfterMs: 60_000 });
      console.log(`[aegis-worker] Recovery sweep detected ${interrupted.length} interrupted workflow(s).`);
      return { interruptedCount: interrupted.length };
    },
    { connection, concurrency: 1 },
  );

  await scheduleRecoverySweep(maintenanceQueue);

  console.log(
    `[aegis-worker] Started (${workerEnv.workerId}) concurrency=${workerEnv.concurrency} timeoutMs=${workerEnv.jobTimeoutMs} maxAttempts=${workerEnv.maxAttempts}`,
  );

  const shutdown = async (signal: string) => {
    console.log(`[aegis-worker] Received ${signal}. Closing workers gracefully...`);
    await Promise.all([
      workflowWorker.close(),
      maintenanceWorker.close(),
      maintenanceQueue.close(),
      dlq.close(),
    ]);
    await connection.quit();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void main();
