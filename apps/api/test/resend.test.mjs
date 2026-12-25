import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import test, { after } from 'node:test';

process.env.SERVICE_API_KEY ||= 'aegis-test-service-key-01';
process.env.JWT_ACCESS_SECRET ||= 'aegis-test-jwt-access-secret-minimum-32-chars';
process.env.RESEND_MODE ||= 'mock';

const require = createRequire(import.meta.url);
const { prisma } = require('@aegis/db');
const { MockResendAdapter, ResendLiveAdapter } = require('../dist/modules/email/resend.client.js');
const { EmailGovernanceService } = require('../dist/modules/email/email-governance.service.js');
const { ResendIntegrationError } = require('../dist/modules/email/resend.types.js');

const createdIdempotencyKeys = [];

after(async () => {
  if (createdIdempotencyKeys.length > 0) {
    await prisma.idempotencyRecord.deleteMany({
      where: { idempotencyKey: { in: createdIdempotencyKeys } },
    });
  }
  await prisma.$disconnect();
});

test('ResendLiveAdapter requires non-empty API key', () => {
  assert.throws(
    () => new ResendLiveAdapter({ apiKey: '   ' }),
    (err) => err instanceof ResendIntegrationError && err.code === 'CONFIG_ERROR',
  );
  const adapter = new ResendLiveAdapter({ apiKey: 're_test_dummy_key' });
  assert.equal(adapter.mode, 'RESEND');
});

test('prepareEmail validates recipient, escapes HTML, generates preview, and sends ZERO emails', async () => {
  const adapter = new MockResendAdapter();
  const service = new EmailGovernanceService(adapter);
  const user = await prisma.user.findUniqueOrThrow({ where: { email: 'approver@aegis-demo.local' } });
  const actor = { userId: user.id, email: user.email, role: user.role };

  // Invalid recipient rejected
  await assert.rejects(
    () => service.prepareEmail({ to: 'not-an-email', actor }),
    (err) => err instanceof ResendIntegrationError && err.code === 'INVALID_RECIPIENT',
  );

  // Header injection attempt rejected
  await assert.rejects(
    () => service.prepareEmail({ to: 'victim@example.com\r\nBcc: evil@attacker.com', actor }),
    (err) => err instanceof ResendIntegrationError && err.code === 'INVALID_RECIPIENT',
  );

  const prepared = await service.prepareEmail({
    to: 'customer@example.com',
    template: 'refund_confirmation',
    variables: {
      orderId: 'ORD-1024',
      amountInr: 2000,
      refundId: 'rfnd_mock_123',
      customerName: '<script>alert(1)</script>',
    },
    actor,
  });

  assert.equal(prepared.requiresApproval, true);
  assert.equal(prepared.providerMode, 'MOCK');
  assert.equal(prepared.simulated, true);
  assert.match(prepared.preview.subject, /ORD-1024/);
  assert.match(prepared.preview.recipientMasked, /^c\*\*\*@example\.com$/);
  assert.equal(prepared.preview.htmlBody.includes('<script>'), false);
  assert.match(prepared.preview.htmlBody, /&lt;script&gt;/);
  assert.match(prepared.actionPayloadHash, /^sha256:/);
});

test('sendApprovedEmail enforces PostgreSQL approval, prevents duplicates, and tracks delivery status', async () => {
  const adapter = new MockResendAdapter();
  const service = new EmailGovernanceService(adapter);
  const requester = await prisma.user.findUniqueOrThrow({ where: { email: 'operator@aegis-demo.local' } });
  const user = await prisma.user.findUniqueOrThrow({ where: { email: 'approver@aegis-demo.local' } });
  const actor = { userId: user.id, email: user.email, role: user.role };

  // 1. Missing approvalId -> BLOCKED
  await assert.rejects(
    () =>
      service.sendApprovedEmail({
        approvalId: '',
        to: 'customer@example.com',
        subject: 'Unauthorized Email',
        textBody: 'Should never send',
        idempotencyKey: `test:email:noapp:${randomUUID()}`,
        actor,
      }),
    (err) => err instanceof ResendIntegrationError && err.code === 'APPROVAL_REQUIRED',
  );

  // Create workflow + step + APPROVED approval for sendEmail in Neon PostgreSQL
  const wf = await prisma.workflow.create({
    data: {
      traceId: `tr_em_${randomUUID().slice(0, 8)}`,
      title: 'Resend Email Verification Workflow',
      userPrompt: 'Send refund confirmation email for ORD-1024',
      status: 'WAITING_FOR_APPROVAL',
      riskLevel: 'HIGH',
      maxRiskScore: 70,
      planHash: `sha256:em_${randomUUID().slice(0, 12)}`,
      createdById: user.id,
      steps: {
        create: {
          stepKey: 'step_1',
          sequenceNo: 1,
          toolName: 'sendEmail',
          actionName: 'Send Confirmation Email',
          description: 'Send refund confirmation email via Resend',
          status: 'AWAITING_APPROVAL',
          riskLevel: 'HIGH',
          riskScore: 70,
          policyDecision: 'REQUIRE_APPROVAL',
          requiresApproval: true,
          idempotencyKey: `idem_em_step_${randomUUID().slice(0, 12)}`,
          inputPayload: { to: 'customer@example.com' },
        },
      },
    },
    include: { steps: true },
  });

  const approval = await prisma.approval.create({
    data: {
      workflowId: wf.id,
      stepId: wf.steps[0].id,
      actionName: 'Send Confirmation Email',
      toolName: 'sendEmail',
      planHash: wf.planHash,
      status: 'APPROVED',
      riskLevel: 'HIGH',
      riskScore: 70,
      humanSummary: 'Approve refund confirmation email to customer@example.com',
      originalPayload: { to: 'customer@example.com' },
      requestedById: requester.id,
      decidedById: user.id,
      decidedAt: new Date(),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });

  const idemKey = `test:email:send:${randomUUID()}`;
  createdIdempotencyKeys.push(idemKey);

  // 2. Valid approval -> sends once and records external delivery reference
  const sent = await service.sendApprovedEmail({
    approvalId: approval.id,
    workflowId: wf.id,
    stepId: wf.steps[0].id,
    to: 'customer@example.com',
    subject: 'Refund Confirmation for Order ORD-1024',
    textBody: 'Your refund of ₹2,000 has been processed.',
    idempotencyKey: idemKey,
    actor,
  });
  assert.equal(sent.idempotencySource, 'EXECUTED');
  assert.equal(sent.delivery.lastEvent, 'delivered');
  assert.match(sent.delivery.id, /^em_mock_/);

  // 3. Duplicate send with same idempotencyKey -> returns CACHED result, ZERO duplicate email!
  const dup = await service.sendApprovedEmail({
    approvalId: approval.id,
    workflowId: wf.id,
    stepId: wf.steps[0].id,
    to: 'customer@example.com',
    subject: 'Refund Confirmation for Order ORD-1024',
    textBody: 'Your refund of ₹2,000 has been processed.',
    idempotencyKey: idemKey,
    actor,
  });
  assert.equal(dup.idempotencySource, 'CACHED');
  assert.equal(dup.delivery.id, sent.delivery.id);

  // 4. Delivery status lookup works
  const status = await service.getDeliveryStatus({
    emailId: sent.delivery.id,
    workflowId: wf.id,
    actor,
  });
  assert.equal(status.id, sent.delivery.id);
  assert.equal(status.lastEvent, 'delivered');
});
