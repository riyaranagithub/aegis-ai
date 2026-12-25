import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { prisma } from '@aegis/db';
import { CompensationEngine, PostgresWorkflowExecutionEngine } from '../dist/index.js';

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
  // Do NOT hard-delete workflows referenced by append-only hash-chained audit_logs
  // (PostgreSQL ON DELETE SET NULL mutates audit_logs.workflow_id).
  await prisma.$disconnect();
});

test('DB rollback restores previous order status, customer address requires approval, email sends correction notice, duplicates prevented', async () => {
  const { operator, approver } = await getSeedUsers();
  const compCalls = [];

  const execEngine = new PostgresWorkflowExecutionEngine({
    stepRunner: async (req) => {
      if (req.toolName === 'updateOrderStatus') {
        return { output: { orderId: 'ORD-5501', previousStatus: 'DELIVERED', newStatus: 'REFUNDED' } };
      }
      if (req.toolName === 'updateCustomerDetails') {
        return {
          output: {
            customerId: 'CUST-101',
            previousAddress: { city: 'Bengaluru', pin: '560001' },
            newAddress: { city: 'Pune', pin: '411001' },
          },
        };
      }
      return { output: { messageId: 'msg_sent_5501', status: 'MOCK_SENT' } };
    },
  });

  const wf = await execEngine.createWorkflow({
    title: 'Compensation Test: DB Rollback + External Correction',
    userPrompt: 'Update order, address, and email',
    createdById: operator.id,
    steps: [
      {
        stepKey: 'step_1', sequenceNo: 1, dependsOnKeys: [],
        toolName: 'updateOrderStatus', description: 'Update status',
        inputPayload: { orderId: 'ORD-5501', status: 'REFUNDED' },
        reversibility: 'COMPENSATABLE', riskLevel: 'MEDIUM', riskScore: 38,
        policyDecision: 'AUTO_ALLOW', requiresApproval: false,
      },
      {
        stepKey: 'step_2', sequenceNo: 2, dependsOnKeys: ['step_1'],
        toolName: 'updateCustomerDetails', description: 'Update customer address',
        inputPayload: { customerId: 'CUST-101', city: 'Pune' },
        reversibility: 'COMPENSATABLE', riskLevel: 'HIGH', riskScore: 68,
        policyDecision: 'REQUIRE_APPROVAL', requiresApproval: true,
      },
      {
        stepKey: 'step_3', sequenceNo: 3, dependsOnKeys: ['step_2'],
        toolName: 'sendEmail', description: 'Send customer email',
        inputPayload: { to: 'a@example.com' },
        reversibility: 'NON_REVERSIBLE', riskLevel: 'HIGH', riskScore: 65,
        policyDecision: 'REQUIRE_APPROVAL', requiresApproval: true,
      },
    ],
  });
  createdWorkflowIds.push(wf.id);

  // Mark all 3 steps as COMPLETED to simulate a workflow needing undo
  for (const [idx, s] of wf.steps.entries()) {
    const output =
      idx === 0
        ? { orderId: 'ORD-5501', previousStatus: 'DELIVERED', newStatus: 'REFUNDED' }
        : idx === 1
          ? { customerId: 'CUST-101', previousAddress: { city: 'Bengaluru', pin: '560001' } }
          : { messageId: 'msg_sent_5501', status: 'MOCK_SENT' };
    await prisma.workflowStep.update({
      where: { id: s.id },
      data: { status: 'COMPLETED', outputPayload: output, completedAt: new Date() },
    });
  }
  await prisma.workflow.update({ where: { id: wf.id }, data: { status: 'COMPLETED' } });
  // Move to FAILED so COMPENSATING transition is permitted cleanly
  await prisma.workflow.update({ where: { id: wf.id }, data: { status: 'FAILED' } });

  const compEngine = new CompensationEngine({
    executor: async (params) => {
      compCalls.push(params.originalTool);
      return { output: { restored: true, previousState: params.previousState } };
    },
  });

  // 1. Check honest undo availability
  const avail = await compEngine.assessUndoAvailability(wf.id);
  assert.equal(avail.allTrulyReversible, false);
  const emailAvail = avail.steps.find((s) => s.toolName === 'sendEmail');
  assert.equal(emailAvail.compensationKind, 'EXTERNAL_COMPENSATION');
  assert.equal(emailAvail.trulyUndoesOriginal, false);
  assert.equal(emailAvail.requiresApproval, true);
  const orderAvail = avail.steps.find((s) => s.toolName === 'updateOrderStatus');
  assert.equal(orderAvail.compensationKind, 'DATABASE_ROLLBACK');
  assert.equal(orderAvail.trulyUndoesOriginal, true);

  // 2. First run WITHOUT approvals: order rolls back immediately, address & email wait for approval!
  const run1 = await compEngine.compensateWorkflow({
    workflowId: wf.id,
    actorId: approver.id,
    reason: 'Partial failure undo test',
  });
  assert.equal(run1.compensatedStepIds.length, 1);
  assert.equal(run1.awaitingApprovalStepIds.length, 2);
  assert.equal(run1.finalWorkflowStatus, 'PARTIALLY_ROLLED_BACK');
  assert.deepEqual(compCalls, ['updateOrderStatus']);

  // 3. Second run WITH approvals: skips already-compensated order step, runs address restore + correction email!
  const run2 = await compEngine.compensateWorkflow({
    workflowId: wf.id,
    actorId: approver.id,
    reason: 'Approved high-impact compensations',
    approvedCompensationStepIds: [wf.steps[1].id, wf.steps[2].id],
  });
  assert.equal(run2.alreadyCompensatedStepIds.length, 1);
  assert.equal(run2.compensatedStepIds.length, 2);
  assert.equal(run2.finalWorkflowStatus, 'PARTIALLY_ROLLED_BACK'); // Email is NOT truly undone!
  assert.deepEqual(compCalls, ['updateOrderStatus', 'sendEmail', 'updateCustomerDetails']);
});

test('compensation handler failure records FAILED log, step COMPENSATION_FAILED, manual review, and valid audit chain', async () => {
  const { operator, approver } = await getSeedUsers();

  const execEngine = new PostgresWorkflowExecutionEngine({
    stepRunner: async () => ({ output: { orderId: 'ORD-5599', previousStatus: 'PLACED' } }),
  });

  const wf = await execEngine.createWorkflow({
    title: 'Compensation Failure Test',
    userPrompt: 'Update order status then fail compensation',
    createdById: operator.id,
    steps: [
      {
        stepKey: 'step_1', sequenceNo: 1, dependsOnKeys: [],
        toolName: 'updateOrderStatus', description: 'Update status',
        inputPayload: { orderId: 'ORD-5599', status: 'REFUNDED' },
        reversibility: 'COMPENSATABLE', riskLevel: 'MEDIUM', riskScore: 38,
        policyDecision: 'AUTO_ALLOW', requiresApproval: false,
      },
    ],
  });
  createdWorkflowIds.push(wf.id);

  await prisma.workflowStep.update({
    where: { id: wf.steps[0].id },
    data: {
      status: 'COMPLETED',
      outputPayload: { orderId: 'ORD-5599', previousStatus: 'PLACED' },
      completedAt: new Date(),
    },
  });
  await prisma.workflow.update({ where: { id: wf.id }, data: { status: 'FAILED' } });

  const failingEngine = new CompensationEngine({
    executor: async () => {
      throw new Error('DB deadlock while restoring previous order status');
    },
  });

  const res = await failingEngine.compensateWorkflow({
    workflowId: wf.id,
    actorId: approver.id,
    reason: 'Trigger compensation failure test',
  });

  assert.equal(res.failedStepIds.length, 1);
  assert.equal(res.finalWorkflowStatus, 'COMPENSATION_FAILED');

  const compLog = await prisma.compensationLog.findFirstOrThrow({
    where: { originalStepId: wf.steps[0].id },
  });
  assert.equal(compLog.status, 'FAILED');
  assert.match(compLog.lastError ?? '', /deadlock/);

  const auditRows = await prisma.auditLog.findMany({
    where: { workflowId: wf.id },
    orderBy: { createdAt: 'asc' },
  });
  assert.ok(auditRows.some((r) => r.action === 'compensation.failed'));
  for (let i = 1; i < auditRows.length; i++) {
    assert.equal(auditRows[i].prevHash, auditRows[i - 1].eventHash);
  }
});
