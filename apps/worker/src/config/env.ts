import dotenv from 'dotenv';

dotenv.config();

const parsePositiveInt = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export const workerEnv = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  redisUrl: process.env.REDIS_URL?.trim() || undefined,
  workerId: process.env.WORKER_ID?.trim() || `aegis-worker-${process.pid}`,
  concurrency: parsePositiveInt(process.env.WORKER_CONCURRENCY, 4),
  jobTimeoutMs: parsePositiveInt(process.env.JOB_TIMEOUT_MS, 30_000),
  maxAttempts: parsePositiveInt(process.env.JOB_MAX_ATTEMPTS, 3),
  backoffBaseMs: parsePositiveInt(process.env.JOB_BACKOFF_BASE_MS, 1_000),
  recoveryIntervalMs: parsePositiveInt(process.env.RECOVERY_SWEEP_INTERVAL_MS, 60_000),
} as const;
