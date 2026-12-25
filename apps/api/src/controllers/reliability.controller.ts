import { prisma } from '@aegis/db';
import type { Request, Response } from 'express';
import { sendSuccess } from '../utils/http';

const parseLimit = (value: unknown, fallback = 50, max = 200): number => {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) return fallback;
  return Math.min(n, max);
};

export const reliabilityController = {
  async listIdempotencyRecords(req: Request, res: Response) {
    const limit = parseLimit(req.query.limit);
    const workflowId = typeof req.query.workflowId === 'string' ? req.query.workflowId : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;

    const validStatuses = new Set([
      'IN_PROGRESS',
      'COMPLETED',
      'RECONCILED_COMPLETED',
      'FAILED_RETRYABLE',
      'FAILED_PERMANENT',
    ]);

    const where = {
      ...(workflowId ? { workflowId } : {}),
      ...(status && validStatuses.has(status)
        ? {
            status: status as
              | 'IN_PROGRESS'
              | 'COMPLETED'
              | 'RECONCILED_COMPLETED'
              | 'FAILED_RETRYABLE'
              | 'FAILED_PERMANENT',
          }
        : {}),
    };

    const records = await prisma.idempotencyRecord.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        idempotencyKey: true,
        scope: true,
        workflowId: true,
        stepId: true,
        operationName: true,
        requestHash: true,
        status: true,
        attemptCount: true,
        lockedBy: true,
        lockExpiresAt: true,
        externalRefId: true,
        lastError: true,
        expiresAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    sendSuccess(res, records, 200, { total: records.length, limit });
  },

  async getStatus(_req: Request, res: Response) {
    const grouped = await prisma.idempotencyRecord.groupBy({
      by: ['status'],
      _count: { status: true },
    });

    const idempotencyCounts = Object.fromEntries(grouped.map((g) => [g.status, g._count.status]));

    sendSuccess(res, {
      sourceOfTruth: 'postgresql',
      queueBackend: 'bullmq-redis',
      redisConfigured: Boolean(process.env.REDIS_URL?.trim()),
      idempotencyCounts,
    });
  },
};
