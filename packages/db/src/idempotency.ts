import { createHash } from 'node:crypto';
import type { IdempotencyRecord, Prisma } from '@prisma/client';
import { prisma } from './client';

export class IdempotencyPayloadMismatchError extends Error {
  public readonly code = 'IDEMPOTENCY_PAYLOAD_MISMATCH';
  constructor(idempotencyKey: string) {
    super(
      `Idempotency key "${idempotencyKey}" was already used with a different request payload.`,
    );
    this.name = 'IdempotencyPayloadMismatchError';
  }
}

export class IdempotencyUncertainError extends Error {
  public readonly code = 'IDEMPOTENCY_OUTCOME_UNCERTAIN';
  constructor(idempotencyKey: string) {
    super(
      `Operation "${idempotencyKey}" is already IN_PROGRESS or crashed mid-flight. Reconcile external state before retrying.`,
    );
    this.name = 'IdempotencyUncertainError';
  }
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

export function computeRequestHash(payload: unknown): string {
  return `sha256:${createHash('sha256').update(stableStringify(payload)).digest('hex')}`;
}

export type ClaimResult =
  | { acquired: true; outcome: 'CLAIMED'; record: IdempotencyRecord }
  | { acquired: false; outcome: 'ALREADY_COMPLETED'; record: IdempotencyRecord }
  | { acquired: false; outcome: 'IN_PROGRESS_UNCERTAIN'; record: IdempotencyRecord }
  | { acquired: false; outcome: 'FAILED_PERMANENT'; record: IdempotencyRecord };

/**
 * Persistent PostgreSQL Idempotency Store.
 * Provides durable duplicate-execution prevention independent of BullMQ / Redis.
 * Never assumes BullMQ delivers jobs exactly once!
 */
export class PostgresIdempotencyStore {
  public async claimOrGet(params: {
    idempotencyKey: string;
    scope: string;
    operationName: string;
    payload: unknown;
    workerId: string;
    workflowId?: string | null;
    stepId?: string | null;
    lockTtlMs?: number;
    ttlMs?: number;
  }): Promise<ClaimResult> {
    const requestHash = computeRequestHash(params.payload);
    const now = new Date();
    const lockExpiresAt = new Date(now.getTime() + (params.lockTtlMs ?? 60_000));
    const expiresAt = new Date(now.getTime() + (params.ttlMs ?? 7 * 24 * 60 * 60 * 1000));

    try {
      const created = await prisma.idempotencyRecord.create({
        data: {
          idempotencyKey: params.idempotencyKey,
          scope: params.scope,
          workflowId: params.workflowId ?? null,
          stepId: params.stepId ?? null,
          operationName: params.operationName,
          requestHash,
          status: 'IN_PROGRESS',
          attemptCount: 1,
          lockedBy: params.workerId,
          lockedAt: now,
          lockExpiresAt,
          expiresAt,
        },
      });
      return { acquired: true, outcome: 'CLAIMED', record: created };
    } catch (err) {
      // Unique constraint violation (P2002) means key already exists in Postgres
      const code = (err as { code?: string })?.code;
      if (code !== 'P2002') throw err;
    }

    const existing = await prisma.idempotencyRecord.findUniqueOrThrow({
      where: { idempotencyKey: params.idempotencyKey },
    });

    if (existing.requestHash !== requestHash) {
      throw new IdempotencyPayloadMismatchError(params.idempotencyKey);
    }

    if (existing.status === 'COMPLETED' || existing.status === 'RECONCILED_COMPLETED') {
      return { acquired: false, outcome: 'ALREADY_COMPLETED', record: existing };
    }

    if (existing.status === 'FAILED_PERMANENT') {
      return { acquired: false, outcome: 'FAILED_PERMANENT', record: existing };
    }

    if (existing.status === 'IN_PROGRESS') {
      // Even if a prior worker crashed & lock expired, we treat external outcome
      // as UNCERTAIN until reconciled — NEVER blind-retry!
      return { acquired: false, outcome: 'IN_PROGRESS_UNCERTAIN', record: existing };
    }

    // FAILED_RETRYABLE -> atomically re-claim via conditional updateMany
    const reclaimed = await prisma.idempotencyRecord.updateMany({
      where: {
        id: existing.id,
        status: 'FAILED_RETRYABLE',
        attemptCount: existing.attemptCount,
      },
      data: {
        status: 'IN_PROGRESS',
        attemptCount: { increment: 1 },
        lockedBy: params.workerId,
        lockedAt: now,
        lockExpiresAt,
        lastError: null,
      },
    });

    if (reclaimed.count === 1) {
      const updated = await prisma.idempotencyRecord.findUniqueOrThrow({
        where: { id: existing.id },
      });
      return { acquired: true, outcome: 'CLAIMED', record: updated };
    }

    const current = await prisma.idempotencyRecord.findUniqueOrThrow({
      where: { id: existing.id },
    });
    return { acquired: false, outcome: 'IN_PROGRESS_UNCERTAIN', record: current };
  }

  public async markCompleted(params: {
    idempotencyKey: string;
    responsePayload: Record<string, unknown>;
    externalRefId?: string | null;
    reconciled?: boolean;
  }) {
    return prisma.idempotencyRecord.update({
      where: { idempotencyKey: params.idempotencyKey },
      data: {
        status: params.reconciled ? 'RECONCILED_COMPLETED' : 'COMPLETED',
        responsePayload: params.responsePayload as Prisma.InputJsonValue,
        externalRefId: params.externalRefId ?? null,
        lockedBy: null,
        lockedAt: null,
        lockExpiresAt: null,
        lastError: null,
      },
    });
  }

  public async markFailed(params: {
    idempotencyKey: string;
    errorMessage: string;
    retryable: boolean;
  }) {
    return prisma.idempotencyRecord.update({
      where: { idempotencyKey: params.idempotencyKey },
      data: {
        status: params.retryable ? 'FAILED_RETRYABLE' : 'FAILED_PERMANENT',
        lastError: params.errorMessage,
        lockedBy: null,
        lockedAt: null,
        lockExpiresAt: null,
      },
    });
  }

  /**
   * High-level crash-safe execution guard:
   * - If already COMPLETED in Postgres -> returns cached result (0 external calls).
   * - If IN_PROGRESS (worker crashed AFTER external call succeeded BEFORE DB save!)
   *   -> reconciles with external system first!
   *      * CONFIRMED_EXECUTED -> persists result & marks RECONCILED_COMPLETED (0 duplicate calls!).
   *      * CONFIRMED_NOT_EXECUTED -> marks FAILED_RETRYABLE and throws so retry runs cleanly.
   *      * UNCERTAIN -> throws IdempotencyUncertainError (manual review required!).
   */
  public async executeWithReconciliation<T extends Record<string, unknown>>(params: {
    idempotencyKey: string;
    scope: string;
    operationName: string;
    payload: unknown;
    workerId: string;
    workflowId?: string | null;
    stepId?: string | null;
    execute: () => Promise<{ output: T; externalRefId?: string }>;
    reconcile?: () => Promise<
      | { status: 'CONFIRMED_EXECUTED'; output: T; externalRefId?: string }
      | { status: 'CONFIRMED_NOT_EXECUTED' }
      | { status: 'UNCERTAIN'; reason: string }
    >;
  }): Promise<{ output: T; externalRefId?: string | null; source: 'EXECUTED' | 'CACHED' | 'RECONCILED' }> {
    const claim = await this.claimOrGet({
      idempotencyKey: params.idempotencyKey,
      scope: params.scope,
      operationName: params.operationName,
      payload: params.payload,
      workerId: params.workerId,
      workflowId: params.workflowId,
      stepId: params.stepId,
    });

    if (!claim.acquired) {
      if (claim.outcome === 'ALREADY_COMPLETED') {
        return {
          output: (claim.record.responsePayload ?? {}) as T,
          externalRefId: claim.record.externalRefId,
          source: 'CACHED',
        };
      }

      if (claim.outcome === 'IN_PROGRESS_UNCERTAIN' && params.reconcile) {
        const rec = await params.reconcile();
        if (rec.status === 'CONFIRMED_EXECUTED') {
          await this.markCompleted({
            idempotencyKey: params.idempotencyKey,
            responsePayload: rec.output,
            externalRefId: rec.externalRefId,
            reconciled: true,
          });
          return {
            output: rec.output,
            externalRefId: rec.externalRefId ?? null,
            source: 'RECONCILED',
          };
        }
        if (rec.status === 'CONFIRMED_NOT_EXECUTED') {
          await this.markFailed({
            idempotencyKey: params.idempotencyKey,
            errorMessage: 'Reconciled as not executed; safe to retry.',
            retryable: true,
          });
        } else {
          throw new IdempotencyUncertainError(params.idempotencyKey);
        }
      } else {
        throw new IdempotencyUncertainError(params.idempotencyKey);
      }

      // If confirmed NOT executed, claim cleanly and run once
      const retryClaim = await this.claimOrGet({
        idempotencyKey: params.idempotencyKey,
        scope: params.scope,
        operationName: params.operationName,
        payload: params.payload,
        workerId: params.workerId,
        workflowId: params.workflowId,
        stepId: params.stepId,
      });
      if (!retryClaim.acquired) {
        throw new IdempotencyUncertainError(params.idempotencyKey);
      }
    }

    const res = await params.execute();
    await this.markCompleted({
      idempotencyKey: params.idempotencyKey,
      responsePayload: res.output,
      externalRefId: res.externalRefId,
    });
    return { output: res.output, externalRefId: res.externalRefId ?? null, source: 'EXECUTED' };
  }
}

export const idempotencyStore = new PostgresIdempotencyStore();
