import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

process.env.SERVICE_API_KEY ||= 'aegis-test-service-key-01';
process.env.JWT_ACCESS_SECRET ||= 'aegis-test-jwt-access-secret-minimum-32-chars';
process.env.RAZORPAY_MODE ||= 'mock';

const require = createRequire(import.meta.url);
const { prisma } = require('@aegis/db');
const { MockRazorpayAdapter, RazorpayTestAdapter } = require('../dist/modules/payments/razorpay.client.js');
const { PaymentGovernanceService } = require('../dist/modules/payments/payment-governance.service.js');
const { RazorpayIntegrationError } = require('../dist/modules/payments/razorpay.types.js');

const createdIdempotencyKeys = [];

after(async () => {
  if (createdIdempotencyKeys.length > 0) {
    await prisma.idempotencyRecord.deleteMany({
      where: { idempotencyKey: { in: createdIdempotencyKeys } },
    });
  }
  await prisma.$disconnect();
});

test('RazorpayTestAdapter strictly forbids live keys and non-test keys', () => {
  assert.throws(
    () =>
      new RazorpayTestAdapter({
        keyId: 'rzp_live_1234567890abcdef',
        keySecret: 'secret_live_dummy',
      }),
    (err) => err instanceof RazorpayIntegrationError && err.code === 'LIVE_KEY_FORBIDDEN',
  );

  assert.throws(
    () =>
      new RazorpayTestAdapter({
        keyId: 'invalid_key_prefix',
        keySecret: 'secret_dummy',
      }),
    (err) => err instanceof RazorpayIntegrationError && err.code === 'CONFIG_ERROR',
  );

  const valid = new RazorpayTestAdapter({
    keyId: 'rzp_test_1234567890abcdef',
    keySecret: 'secret_test_dummy',
  });
  assert.equal(valid.mode, 'RAZORPAY_TEST');
});

test('payment lookup, eligibility rules, and prepareRefund perform zero writes', async () => {
  const adapter = new MockRazorpayAdapter();
  const service = new PaymentGovernanceService(adapter);
  const user = await prisma.user.findUniqueOrThrow({ where: { email: 'approver@aegis-demo.local' } });
  const actor = { userId: user.id, email: user.email, role: user.role };

  const lookup = await service.lookupPayment({ paymentId: 'pay_demo_1024', actor });
  assert.equal(lookup.payment.amountInr, 2000);
  assert.equal(lookup.payment.providerMode, 'MOCK');
  assert.equal(lookup.payment.simulated, true);

  // Eligible full refund
  const ok = await service.checkRefundEligibility({
    paymentId: 'pay_demo_1024',
    amountInr: 2000,
    actor,
  });
  assert.equal(ok.eligible, true);
  assert.equal(ok.remainingRefundablePaise, 200_000);

  // Ineligible: exceeds remaining balance after partial refund (₹5,000 - ₹1,500 = ₹3,500 left)
  const over = await service.checkRefundEligibility({
    paymentId: 'pay_demo_partial',
    amountInr: 4000,
    actor,
  });
  assert.equal(over.eligible, false);
  assert.match(over.reasons.join(' '), /exceeds remaining refundable balance/i);

  // Ineligible: failed payment
  const failed = await service.checkRefundEligibility({
    paymentId: 'pay_demo_failed',
    amountInr: 100,
    actor,
  });
  assert.equal(failed.eligible, false);

  // prepareRefund returns draft + hash and executes ZERO refunds
  const prepared = await service.prepareRefund({
    paymentId: 'pay_demo_1024',
    amountInr: 2000,
    reason: 'Customer requested cancellation',
    actor,
  });
  assert.equal(prepared.requiresApproval, true);
  assert.match(prepared.actionPayloadHash, /^sha256:/);
  const afterPrepare = await adapter.fetchPayment('pay_demo_1024');
  assert.equal(afterPrepare.amountRefundedPaise, 0);
});

test('executeApprovedRefund enforces PostgreSQL approval, verifies lookup, and prevents duplicates', async () => {
  const adapter = new MockRazorpayAdapter();
  const service = new PaymentGovernanceService(adapter);

  const requester = await prisma.user.findUniqueOrThrow({ where: { email: 'operator@aegis-demo.local' } });
  const user = await prisma.user.findUniqueOrThrow({ where: { email: 'approver@aegis-demo.local' } });
  const actor = { userId: user.id, email: user.email, role: user.role };

  // 1. Missing approvalId -> BLOCKED
  await assert.rejects(
    () =>
      service.executeApprovedRefund({
        approvalId: '',
        paymentId: 'pay_demo_1024',
        amountInr: 2000,
        reason: 'Missing approval test',
        idempotencyKey: `test:noapp:${randomUUID()}`,
        actor,
      }),
    (err) => err instanceof RazorpayIntegrationError && err.code === 'APPROVAL_REQUIRED',
  );

  // Create real workflow + step + APPROVED approval in Neon PostgreSQL (never hard-delete -> preserves audit hash chain!)
  const wf = await prisma.workflow.create({
    data: {
      traceId: `tr_rzp_${randomUUID().slice(0, 8)}`,
      title: 'Razorpay Test Refund Verification',
      userPrompt: 'Refund ₹2,000 for pay_demo_1024',
      status: 'WAITING_FOR_APPROVAL',
      riskLevel: 'HIGH',
      maxRiskScore: 85,
      planHash: `sha256:rzp_${randomUUID().slice(0, 12)}`,
      createdById: user.id,
      steps: {
        create: {
          stepKey: 'step_1',
          sequenceNo: 1,
          toolName: 'executeRefund',
          actionName: 'Execute Refund',
          description: 'Refund ₹2,000 via Razorpay Test/Mock adapter',
          status: 'AWAITING_APPROVAL',
          riskLevel: 'HIGH',
          riskScore: 85,
          policyDecision: 'REQUIRE_APPROVAL',
          requiresApproval: true,
          idempotencyKey: `idem_step_${randomUUID().slice(0, 12)}`,
          inputPayload: { paymentId: 'pay_demo_1024', amountInr: 2000 },
        },
      },
    },
    include: { steps: true },
  });

  const approval = await prisma.approval.create({
    data: {
      workflowId: wf.id,
      stepId: wf.steps[0].id,
      actionName: 'Execute Refund',
      toolName: 'executeRefund',
      planHash: wf.planHash,
      status: 'APPROVED',
      riskLevel: 'HIGH',
      riskScore: 85,
      humanSummary: 'Approve ₹2,000 refund for pay_demo_1024',
      originalPayload: { paymentId: 'pay_demo_1024', amountInr: 2000 },
      requestedById: requester.id,
      decidedById: user.id,
      decidedAt: new Date(),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });

  const idemKey = `test:rzp:refund:${randomUUID()}`;
  createdIdempotencyKeys.push(idemKey);

  // 2. Valid approval -> executes refund, verifies via lookup
  const executed = await service.executeApprovedRefund({
    approvalId: approval.id,
    workflowId: wf.id,
    stepId: wf.steps[0].id,
    paymentId: 'pay_demo_1024',
    amountInr: 2000,
    reason: 'Approved customer refund',
    idempotencyKey: idemKey,
    actor,
  });
  assert.equal(executed.idempotencySource, 'EXECUTED');
  assert.equal(executed.verifiedViaLookup, true);
  assert.equal(executed.refund.amountPaise, 200_000);

  // 3. Duplicate call with same idempotencyKey -> returns CACHED result, ZERO double refund!
  const dup = await service.executeApprovedRefund({
    approvalId: approval.id,
    workflowId: wf.id,
    stepId: wf.steps[0].id,
    paymentId: 'pay_demo_1024',
    amountInr: 2000,
    reason: 'Approved customer refund',
    idempotencyKey: idemKey,
    actor,
  });
  assert.equal(dup.idempotencySource, 'CACHED');
  assert.equal(dup.refund.id, executed.refund.id);

  const finalPayment = await adapter.fetchPayment('pay_demo_1024');
  assert.equal(finalPayment.amountRefundedPaise, 200_000);
});

test('reconcileRefund recovers uncertain timeout outcome without duplicate charge', async () => {
  const adapter = new MockRazorpayAdapter();
  const service = new PaymentGovernanceService(adapter);
  const user = await prisma.user.findUniqueOrThrow({ where: { email: 'approver@aegis-demo.local' } });
  const actor = { userId: user.id, email: user.email, role: user.role };

  const idemKey = `test:rzp:uncertain:${randomUUID()}`;
  createdIdempotencyKeys.push(idemKey);

  // Simulate: Razorpay executed refund server-side, then connection timed out before our DB saved response
  await prisma.idempotencyRecord.create({
    data: {
      idempotencyKey: idemKey,
      scope: 'payment.refund',
      operationName: 'executeRefund',
      requestHash: 'sha256:dummy',
      status: 'IN_PROGRESS',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });

  const externalRefund = await adapter.createRefund({
    paymentId: 'pay_demo_1024',
    amountPaise: 50_000,
    receipt: 'rcpt_uncertain_01',
    idempotencyKey: idemKey,
    reason: 'Simulated timeout after success',
  });

  // Reconcile via read-only lookup
  const rec = await service.reconcileRefund({
    paymentId: 'pay_demo_1024',
    idempotencyKey: idemKey,
    receipt: 'rcpt_uncertain_01',
    actor,
  });
  assert.equal(rec.outcome, 'CONFIRMED_EXECUTED');
  assert.equal(rec.refund.id, externalRefund.id);

  const dbRow = await prisma.idempotencyRecord.findUniqueOrThrow({ where: { idempotencyKey: idemKey } });
  assert.equal(dbRow.status, 'RECONCILED_COMPLETED');
  assert.equal(dbRow.externalRefId, externalRefund.id);
});
