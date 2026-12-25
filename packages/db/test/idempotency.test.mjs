import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test, { after } from 'node:test';
import {
  IdempotencyPayloadMismatchError,
  IdempotencyUncertainError,
  PostgresIdempotencyStore,
  prisma,
} from '../dist/index.js';

const testKeys = [];
const store = new PostgresIdempotencyStore();

after(async () => {
  if (testKeys.length > 0) {
    await prisma.idempotencyRecord.deleteMany({
      where: { idempotencyKey: { in: testKeys } },
    });
  }
  await prisma.$disconnect();
});

test('persistent idempotency prevents duplicate sensitive execution and rejects modified payload reuse', async () => {
  const key = `test:idem:${randomUUID()}`;
  testKeys.push(key);
  let externalCalls = 0;

  // First execution runs cleanly
  const first = await store.executeWithReconciliation({
    idempotencyKey: key,
    scope: 'workflow.step',
    operationName: 'executeRefund',
    payload: { orderId: 'ORD-1024', amount: 2000 },
    workerId: 'worker-1',
    execute: async () => {
      externalCalls += 1;
      return { output: { refundId: 'ref_1024', status: 'MOCK_REFUNDED' }, externalRefId: 'ref_1024' };
    },
  });
  assert.equal(first.source, 'EXECUTED');
  assert.equal(externalCalls, 1);

  // Duplicate delivery returns cached result without repeating external refund!
  const dup = await store.executeWithReconciliation({
    idempotencyKey: key,
    scope: 'workflow.step',
    operationName: 'executeRefund',
    payload: { orderId: 'ORD-1024', amount: 2000 },
    workerId: 'worker-2',
    execute: async () => {
      externalCalls += 1;
      return { output: { refundId: 'ref_SHOULD_NOT_RUN' } };
    },
  });
  assert.equal(dup.source, 'CACHED');
  assert.equal(dup.output.refundId, 'ref_1024');
  assert.equal(externalCalls, 1);

  // Same key with tampered/different payload throws IdempotencyPayloadMismatchError!
  await assert.rejects(
    () =>
      store.claimOrGet({
        idempotencyKey: key,
        scope: 'workflow.step',
        operationName: 'executeRefund',
        payload: { orderId: 'ORD-1024', amount: 99999 },
        workerId: 'worker-2',
      }),
    IdempotencyPayloadMismatchError,
  );
});

test('worker crash after external success reconciles without repeating payment', async () => {
  const key = `test:crash:${randomUUID()}`;
  testKeys.push(key);
  let externalPaymentCalls = 0;
  let reconcilerCalls = 0;

  // Simulate worker #1 claiming key, executing external payment, then CRASHING before markCompleted!
  const claim1 = await store.claimOrGet({
    idempotencyKey: key,
    scope: 'workflow.step',
    operationName: 'executeRefund',
    payload: { orderId: 'ORD-2048', amount: 3000 },
    workerId: 'worker-crashed',
  });
  assert.equal(claim1.acquired, true);
  externalPaymentCalls += 1; // Payment succeeded externally, worker died before saving to Postgres!

  // Worker #2 receives redelivered BullMQ job -> sees IN_PROGRESS_UNCERTAIN -> reconciles!
  const recovered = await store.executeWithReconciliation({
    idempotencyKey: key,
    scope: 'workflow.step',
    operationName: 'executeRefund',
    payload: { orderId: 'ORD-2048', amount: 3000 },
    workerId: 'worker-recovery',
    execute: async () => {
      externalPaymentCalls += 1;
      return { output: { refundId: 'ref_DOUBLE_CHARGE' } };
    },
    reconcile: async () => {
      reconcilerCalls += 1;
      return {
        status: 'CONFIRMED_EXECUTED',
        externalRefId: 'ref_external_2048',
        output: { refundId: 'ref_external_2048', status: 'SETTLED' },
      };
    },
  });

  assert.equal(recovered.source, 'RECONCILED');
  assert.equal(recovered.externalRefId, 'ref_external_2048');
  assert.equal(reconcilerCalls, 1);
  assert.equal(externalPaymentCalls, 1); // ZERO duplicate payment!

  const dbRow = await prisma.idempotencyRecord.findUniqueOrThrow({ where: { idempotencyKey: key } });
  assert.equal(dbRow.status, 'RECONCILED_COMPLETED');
});

test('concurrent workers racing on same idempotencyKey allow strictly ONE claim', async () => {
  const key = `test:race:${randomUUID()}`;
  testKeys.push(key);

  const [r1, r2] = await Promise.all([
    store.claimOrGet({
      idempotencyKey: key,
      scope: 'workflow.step',
      operationName: 'executeRefund',
      payload: { orderId: 'ORD-3000', amount: 500 },
      workerId: 'worker-A',
    }),
    store.claimOrGet({
      idempotencyKey: key,
      scope: 'workflow.step',
      operationName: 'executeRefund',
      payload: { orderId: 'ORD-3000', amount: 500 },
      workerId: 'worker-B',
    }),
  ]);

  const acquiredCount = [r1, r2].filter((r) => r.acquired).length;
  assert.equal(acquiredCount, 1);

  const blocked = [r1, r2].find((r) => !r.acquired);
  assert.equal(blocked.outcome, 'IN_PROGRESS_UNCERTAIN');

  // Without a reconciler, retrying an IN_PROGRESS_UNCERTAIN record throws instead of blind-retrying!
  await assert.rejects(
    () =>
      store.executeWithReconciliation({
        idempotencyKey: key,
        scope: 'workflow.step',
        operationName: 'executeRefund',
        payload: { orderId: 'ORD-3000', amount: 500 },
        workerId: 'worker-C',
        execute: async () => ({ output: { bad: true } }),
      }),
    IdempotencyUncertainError,
  );
});
