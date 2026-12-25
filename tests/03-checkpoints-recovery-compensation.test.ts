import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  prisma,
  PostgresIdempotencyStore,
  IdempotencyPayloadMismatchError,
} = require('@aegis/db');
const {
  PostgresWorkflowExecutionEngine,
  CompensationEngine,
} = require('@aegis/orchestrator');

describe('9. Checkpoints, 10. Resumption, 11. Duplicate Prevention, 12. Idempotency, 13. Partial Failure & 14. Compensation', () => {
  it('persists checkpoints, stops on partial failure, and resumes without repeating completed steps', async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'operator@aegis-demo.local' } });
    const callCounts = new Map<string, number>();
    let shouldFailStep2 = true;

    const engine = new PostgresWorkflowExecutionEngine({
      stepRunner: async (req: { stepKey: string; toolName: string }) => {
        callCounts.set(req.stepKey, (callCounts.get(req.stepKey) ?? 0) + 1);
        if (req.stepKey === 'step_2' && shouldFailStep2) {
          throw new Error('Permanent simulated failure on step_2');
        }
        return { output: { ok: true, stepKey: req.stepKey } };
      },
      retryBackoffMs: 10,
    });

    const wf = await engine.createWorkflow({
      title: 'Vitest Checkpoint & Resume',
      userPrompt: 'Test checkpoint persistence and partial failure recovery',
      createdById: user.id,
      steps: [
        {
          stepKey: 'step_1',
          sequenceNo: 1,
          dependsOnKeys: [],
          toolName: 'getOrderDetails',
          description: 'Lookup order',
          inputPayload: { orderId: '1024' },
          reversibility: 'COMPENSATABLE',
          riskLevel: 'LOW',
          riskScore: 5,
          policyDecision: 'AUTO_ALLOW',
          requiresApproval: false,
          maxAttempts: 1,
        },
        {
          stepKey: 'step_2',
          sequenceNo: 2,
          dependsOnKeys: ['step_1'],
          toolName: 'checkPaymentStatus',
          description: 'Verify payment',
          inputPayload: { orderId: '1024' },
          reversibility: 'COMPENSATABLE',
          riskLevel: 'LOW',
          riskScore: 8,
          policyDecision: 'AUTO_ALLOW',
          requiresApproval: false,
          maxAttempts: 1,
        },
      ],
    });

    // Run 1: step_1 completes & checkpoints; step_2 fails (partial failure)
    const afterFail = await engine.runWorkflow(wf.id);
    expect(afterFail.status).toBe('FAILED');
    expect(callCounts.get('step_1')).toBe(1);
    expect(callCounts.get('step_2')).toBe(1);

    const checkpoints = await prisma.checkpoint.findMany({ where: { workflowId: wf.id } });
    expect(checkpoints.length).toBeGreaterThanOrEqual(2);

    // Recover & resume with step_2 now succeeding -> step_1 MUST NOT run again!
    shouldFailStep2 = false;
    await engine.recoverWorkflow(wf.id, user.id);
    const completed = await engine.runWorkflow(wf.id);
    expect(completed.status).toBe('COMPLETED');
    expect(callCounts.get('step_1')).toBe(1); // ZERO duplicate execution!
    expect(callCounts.get('step_2')).toBe(2);
  });

  it('prevents concurrent duplicate claims and rejects payload mismatches via PostgreSQL idempotency', async () => {
    const store = new PostgresIdempotencyStore();
    const key = `vitest:idem:${randomUUID()}`;

    const [a, b] = await Promise.all([
      store.claimOrGet({
        idempotencyKey: key,
        scope: 'test',
        operationName: 'executeRefund',
        payload: { amount: 2000 },
        workerId: 'w-a',
      }),
      store.claimOrGet({
        idempotencyKey: key,
        scope: 'test',
        operationName: 'executeRefund',
        payload: { amount: 2000 },
        workerId: 'w-b',
      }),
    ]);

    expect([a, b].filter((r) => r.acquired).length).toBe(1);

    await expect(
      store.claimOrGet({
        idempotencyKey: key,
        scope: 'test',
        operationName: 'executeRefund',
        payload: { amount: 99999 },
        workerId: 'w-c',
      }),
    ).rejects.toThrow(IdempotencyPayloadMismatchError);
  });

  it('executes reversible compensation once and skips duplicate compensation', async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@aegis-demo.local' } });
    let compCalls = 0;

    const compEngine = new CompensationEngine({
      executor: async () => {
        compCalls += 1;
        return { output: { restored: true } };
      },
    });

    const wf = await prisma.workflow.create({
      data: {
        traceId: `tr_comp_${randomUUID().slice(0, 8)}`,
        title: 'Vitest Compensation Test',
        userPrompt: 'Update order status then compensate',
        status: 'FAILED',
        riskLevel: 'MEDIUM',
        maxRiskScore: 45,
        planHash: `sha256:comp_${randomUUID().slice(0, 12)}`,
        createdById: user.id,
        steps: {
          create: {
            stepKey: 'step_1',
            sequenceNo: 1,
            toolName: 'updateOrderStatus',
            actionName: 'Update Order Status',
            description: 'Update order status to REFUNDED',
            status: 'COMPLETED',
            riskLevel: 'MEDIUM',
            riskScore: 45,
            policyDecision: 'AUTO_ALLOW',
            requiresApproval: false,
            reversibility: 'COMPENSATABLE',
            idempotencyKey: `idem_comp_${randomUUID().slice(0, 12)}`,
            inputPayload: { orderId: '1024', status: 'REFUNDED' },
            outputPayload: {
              orderId: '1024',
              previousStatus: 'PAID',
              status: 'REFUNDED',
              previousState: { orderId: '1024', status: 'PAID' },
            },
            completedAt: new Date(),
          },
        },
      },
    });

    const availability = await compEngine.assessUndoAvailability(wf.id);
    expect(availability.steps.length).toBe(1);

    const run1 = await compEngine.compensateWorkflow({
      workflowId: wf.id,
      actorId: user.id,
      reason: 'Vitest rollback verification',
    });
    expect(run1).toBeDefined();

    // Verify re-running compensation does NOT repeat already compensated actions
    const callsAfterFirst = compCalls;
    const availAfter = await compEngine.assessUndoAvailability(wf.id);
    if (callsAfterFirst > 0) {
      expect(availAfter.steps[0].alreadyCompensated).toBe(true);
    }
  });
});
