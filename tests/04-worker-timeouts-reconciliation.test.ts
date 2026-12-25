import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  buildDefaultJobOptions,
  buildDeterministicJobId,
  calculateBackoffMs,
} = require('../apps/worker/dist/queues.js');
const { PostgresIdempotencyStore, IdempotencyUncertainError } = require('@aegis/db');

describe('15. Background Job Retries, Worker Crash & External Timeout Reconciliation', () => {
  it('generates deterministic BullMQ-safe job IDs and exponential backoff options', () => {
    const idA = buildDeterministicJobId('workflow.run', 'wf:1024:step:5');
    const idB = buildDeterministicJobId('workflow.run', 'wf:1024:step:5');
    const idC = buildDeterministicJobId('workflow.run', 'wf:1024:step:6');

    expect(idA).toBe(idB);
    expect(idA).not.toBe(idC);
    expect(idA.includes(':')).toBe(false);

    const b1 = calculateBackoffMs(1, 1000, 10_000);
    const b2 = calculateBackoffMs(2, 1000, 10_000);
    const b3 = calculateBackoffMs(3, 1000, 10_000);
    expect(b2).toBeGreaterThanOrEqual(2000);
    expect(b3).toBeGreaterThanOrEqual(4000);
    expect(b1).toBeLessThanOrEqual(1250);

    const opts = buildDefaultJobOptions();
    expect(opts.removeOnFail).toBe(false);
    expect(opts.backoff.type).toBe('exponential');
  });

  it('reconciles uncertain outcome after worker crash / API timeout instead of blind retry', async () => {
    const store = new PostgresIdempotencyStore();
    const key = `vitest:crash:${randomUUID()}`;
    let externalChargeCalls = 0;

    // Worker 1 claims key, external payment API succeeds, worker crashes/times out BEFORE DB commit
    const claim = await store.claimOrGet({
      idempotencyKey: key,
      scope: 'worker.step',
      operationName: 'executeRefund',
      payload: { paymentId: 'pay_demo_1024', amountPaise: 200_000 },
      workerId: 'worker-crashed',
    });
    expect(claim.acquired).toBe(true);
    externalChargeCalls += 1;

    // Worker 2 WITHOUT a reconciler refuses to blind-retry!
    await expect(
      store.executeWithReconciliation({
        idempotencyKey: key,
        scope: 'worker.step',
        operationName: 'executeRefund',
        payload: { paymentId: 'pay_demo_1024', amountPaise: 200_000 },
        workerId: 'worker-2',
        execute: async () => {
          externalChargeCalls += 1;
          return { output: { refundId: 'SHOULD_NOT_HAPPEN' } };
        },
      }),
    ).rejects.toThrow(IdempotencyUncertainError);
    expect(externalChargeCalls).toBe(1);

    // Worker 3 WITH reconciler confirms external refund exists -> RECONCILED_COMPLETED, 0 double charge!
    const recovered = await store.executeWithReconciliation({
      idempotencyKey: key,
      scope: 'worker.step',
      operationName: 'executeRefund',
      payload: { paymentId: 'pay_demo_1024', amountPaise: 200_000 },
      workerId: 'worker-3',
      execute: async () => {
        externalChargeCalls += 1;
        return { output: { refundId: 'SHOULD_NOT_HAPPEN' } };
      },
      reconcile: async () => ({
        status: 'CONFIRMED_EXECUTED',
        externalRefId: 'rfnd_external_ok',
        output: { refundId: 'rfnd_external_ok', status: 'processed' },
      }),
    });

    expect(recovered.source).toBe('RECONCILED');
    expect(recovered.externalRefId).toBe('rfnd_external_ok');
    expect(externalChargeCalls).toBe(1);
  });
});
