import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { prisma, verifyAuditChain } from '@aegis/db';
import {
  CheckpointManager,
  PostgresWorkflowExecutionEngine,
  RecoveryManager,
} from '../dist/index.js';

const createdWorkflowIds = [];

async function getSeedUsers() {
  const operator = await prisma.user.findUniqueOrThrow({
    where: { email: 'operator@aegis-demo.local' },
  });
  const approver = await prisma.user.findUniqueOrThrow({
    where: { email: 'approver@aegis-demo.local' },
  });
  return { operator, approver };
}

after(async () => {
  // Do NOT hard-delete workflows referenced by append-only hash-chained audit_logs.
  await prisma.$disconnect();
});

test('interrupted workflow saves rich checkpoints and resumes without repeating completed steps', async () => {
  const { operator, approver } = await getSeedUsers();
  const calls = { getOrderDetails: 0, executeRefund: 0, updateOrderStatus: 0 };

  const engine = new PostgresWorkflowExecutionEngine({
    stepRunner: async (req) => {
      calls[req.toolName] = (calls[req.toolName] ?? 0) + 1;
      if (req.toolName === 'getOrderDetails') {
        return { output: { orderId: 'ORD-9001', paymentId: 'pay_test_9001' } };
      }
      if (req.toolName === 'executeRefund') {
        return { output: { refundId: 'ref_test_9001', status: 'MOCK_REFUNDED' }, externalRefId: 'ref_test_9001' };
      }
      return { output: { orderId: 'ORD-9001', status: 'REFUNDED' } };
    },
  });

  const wf = await engine.createWorkflow({
    title: 'Recovery Test: Resume From Safe Checkpoint',
    userPrompt: 'Refund order #9001 safely',
    createdById: operator.id,
    steps: [
      {
        stepKey: 'step_1', sequenceNo: 1, dependsOnKeys: [],
        toolName: 'getOrderDetails', description: 'Lookup order',
        inputPayload: { orderId: '9001' }, reversibility: 'COMPENSATABLE',
        riskLevel: 'LOW', riskScore: 5, policyDecision: 'AUTO_ALLOW', requiresApproval: false,
      },
      {
        stepKey: 'step_2', sequenceNo: 2, dependsOnKeys: ['step_1'],
        toolName: 'executeRefund', description: 'Issue refund (non-idempotent)',
        inputPayload: { orderId: '9001', paymentId: '{{step_1.paymentId}}', amount: 1200 },
        reversibility: 'SEMI_REVERSIBLE', riskLevel: 'HIGH', riskScore: 76,
        policyDecision: 'REQUIRE_APPROVAL', requiresApproval: true,
      },
      {
        stepKey: 'step_3', sequenceNo: 3, dependsOnKeys: ['step_2'],
        toolName: 'updateOrderStatus', description: 'Update order status',
        inputPayload: { orderId: '9001', status: 'REFUNDED' },
        reversibility: 'COMPENSATABLE', riskLevel: 'MEDIUM', riskScore: 38,
        policyDecision: 'AUTO_ALLOW', requiresApproval: false,
      },
    ],
  });
  createdWorkflowIds.push(wf.id);

  // Run -> pauses at WAITING_FOR_APPROVAL after step_1
  const paused = await engine.runWorkflow(wf.id);
  assert.equal(paused.status, 'WAITING_FOR_APPROVAL');

  // Verify rich checkpoint metadata persisted for step_1
  const cpManager = new CheckpointManager();
  const safeCp = await cpManager.loadLastSafeCheckpoint(wf.id);
  assert.ok(safeCp);
  const ctx = safeCp.workflowContextSnapshot;
  assert.equal(ctx.completedStepIds.length, 1);
  assert.equal(ctx.pendingStepIds.length, 2);
  assert.equal(ctx.resultsByStepKey.step_1.paymentId, 'pay_test_9001');
  assert.equal(typeof ctx.workflowVersion, 'number');
  assert.equal(ctx.executionMetadata.lastCompletedStepKey, 'step_1');

  // Approve step_2 and simulate interruption via PAUSED
  await prisma.approval.update({
    where: { id: paused.approvals[0].id },
    data: { status: 'APPROVED', decidedById: approver.id, decidedAt: new Date() },
  });
  await engine.pauseWorkflow(wf.id, approver.id);

  const recovery = new RecoveryManager();
  const interrupted = await recovery.detectInterruptedWorkflows();
  assert.ok(interrupted.some((i) => i.workflowId === wf.id));

  // Resume from last safe checkpoint -> completes step_2 and step_3 ONLY (never repeats step_1!)
  const finished = await engine.runWorkflow(wf.id);
  assert.equal(finished.status, 'COMPLETED');
  assert.equal(calls.getOrderDetails, 1);
  assert.equal(calls.executeRefund, 1);
  assert.equal(calls.updateOrderStatus, 1);

  // Resuming again is blocked cleanly (terminal COMPLETED)
  await assert.rejects(() => engine.runWorkflow(wf.id));
  assert.equal(calls.executeRefund, 1);
});

test('uncertain payment timeout reconciles CONFIRMED_EXECUTED without repeating payment', async () => {
  const { operator, approver } = await getSeedUsers();
  let paymentExecCalls = 0;
  let reconcilerCalls = 0;

  const engine = new PostgresWorkflowExecutionEngine({
    stepRunner: async (req) => {
      if (req.toolName === 'executeRefund') {
        paymentExecCalls += 1;
        await new Promise((r) => setTimeout(r, 400)); // triggers timeout
        return { output: { refundId: 'ref_timeout_1' } };
      }
      return { output: { orderId: 'ORD-9002', status: 'REFUNDED' } };
    },
    defaultTimeoutMs: 100,
  });

  const wf = await engine.createWorkflow({
    title: 'Recovery Test: Reconcile Confirmed Payment',
    userPrompt: 'Refund order #9002',
    createdById: operator.id,
    steps: [
      {
        stepKey: 'step_1', sequenceNo: 1, dependsOnKeys: [],
        toolName: 'executeRefund', description: 'Issue refund',
        inputPayload: { orderId: '9002', amount: 2000 },
        reversibility: 'SEMI_REVERSIBLE', riskLevel: 'HIGH', riskScore: 76,
        policyDecision: 'REQUIRE_APPROVAL', requiresApproval: true,
      },
      {
        stepKey: 'step_2', sequenceNo: 2, dependsOnKeys: ['step_1'],
        toolName: 'updateOrderStatus', description: 'Mark REFUNDED',
        inputPayload: { orderId: '9002', status: 'REFUNDED' },
        reversibility: 'COMPENSATABLE', riskLevel: 'MEDIUM', riskScore: 38,
        policyDecision: 'AUTO_ALLOW', requiresApproval: false,
      },
    ],
  });
  createdWorkflowIds.push(wf.id);

  // Pre-approve step_1
  await prisma.approval.create({
    data: {
      workflowId: wf.id,
      stepId: wf.steps[0].id,
      actionName: 'executeRefund',
      toolName: 'executeRefund',
      planHash: wf.planHash,
      status: 'APPROVED',
      riskLevel: 'HIGH',
      riskScore: 76,
      humanSummary: 'Pre-approved for reconciliation test',
      originalPayload: { orderId: '9002', amount: 2000 },
      requestedById: operator.id,
      decidedById: approver.id,
      decidedAt: new Date(),
      expiresAt: new Date(Date.now() + 3600_000),
    },
  });

  // Step 1 times out -> workflow FAILED, step_1 RECONCILING (NOT retried!)
  const timedOut = await engine.runWorkflow(wf.id, { timeoutMs: 80 });
  assert.equal(timedOut.status, 'FAILED');
  assert.equal(timedOut.steps[0].status, 'RECONCILING');
  assert.equal(paymentExecCalls, 1);

  // RecoveryManager queries external provider by idempotencyKey -> CONFIRMED_EXECUTED
  const recovery = new RecoveryManager({
    reconciler: async ({ idempotencyKey }) => {
      reconcilerCalls += 1;
      assert.equal(idempotencyKey, `${wf.id}:step_1`);
      return {
        status: 'CONFIRMED_EXECUTED',
        externalRefId: 'ref_confirmed_9002',
        output: { refundId: 'ref_confirmed_9002', status: 'MOCK_REFUNDED' },
      };
    },
  });

  const planBefore = await recovery.buildRecoveryPlan(wf.id);
  assert.equal(planBefore.steps[0].action, 'RECONCILE_BEFORE_RETRY');

  const recovered = await recovery.recover(wf.id, approver.id);
  assert.equal(reconcilerCalls, 1);
  assert.equal(recovered.reconciledCompletedStepIds.length, 1);
  assert.equal(recovered.statusAfterRecovery, 'READY');

  // Resume runs ONLY step_2 — executeRefund is NEVER repeated!
  const completed = await engine.runWorkflow(wf.id);
  assert.equal(completed.status, 'COMPLETED');
  assert.equal(paymentExecCalls, 1);
});

test('uncertain email outcome halts for manual review instead of auto-retrying', async () => {
  const { operator, approver } = await getSeedUsers();
  let emailCalls = 0;

  const engine = new PostgresWorkflowExecutionEngine({
    stepRunner: async () => {
      emailCalls += 1;
      await new Promise((r) => setTimeout(r, 400));
      return { output: { messageId: 'msg_1' } };
    },
  });

  const wf = await engine.createWorkflow({
    title: 'Recovery Test: Uncertain Email Manual Review',
    userPrompt: 'Send email',
    createdById: operator.id,
    steps: [
      {
        stepKey: 'step_1', sequenceNo: 1, dependsOnKeys: [],
        toolName: 'sendEmail', description: 'Send confirmation email',
        inputPayload: { to: 'a@example.com' },
        reversibility: 'NON_REVERSIBLE', riskLevel: 'HIGH', riskScore: 65,
        policyDecision: 'REQUIRE_APPROVAL', requiresApproval: true,
      },
    ],
  });
  createdWorkflowIds.push(wf.id);

  await prisma.approval.create({
    data: {
      workflowId: wf.id,
      stepId: wf.steps[0].id,
      actionName: 'sendEmail',
      toolName: 'sendEmail',
      planHash: wf.planHash,
      status: 'APPROVED',
      riskLevel: 'HIGH',
      riskScore: 65,
      humanSummary: 'Pre-approved email',
      originalPayload: { to: 'a@example.com' },
      requestedById: operator.id,
      decidedById: approver.id,
      decidedAt: new Date(),
      expiresAt: new Date(Date.now() + 3600_000),
    },
  });

  await engine.runWorkflow(wf.id, { timeoutMs: 80 });

  const recovery = new RecoveryManager({
    reconciler: async () => ({ status: 'UNCERTAIN', reason: 'Email provider lookup returned 503.' }),
  });

  const res = await recovery.recover(wf.id, approver.id);
  assert.equal(res.statusAfterRecovery, 'FAILED');
  assert.equal(res.manualReviewStepIds.length, 1);
  assert.equal(res.readyToResume, false);
  assert.equal(emailCalls, 1); // NEVER auto-retried!

  const auditCheck = await verifyAuditChain();
  assert.equal(auditCheck.valid, true);
});
