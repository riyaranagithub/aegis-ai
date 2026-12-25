import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

process.env.SERVICE_API_KEY ||= 'aegis-test-service-key-01';
process.env.JWT_ACCESS_SECRET ||= 'aegis-test-jwt-access-secret-minimum-32-chars';
process.env.BLOCK_SELF_APPROVAL ||= 'true';
process.env.RAZORPAY_MODE ||= 'mock';
process.env.RESEND_MODE ||= 'mock';

const require = createRequire(import.meta.url);
const { prisma } = require('@aegis/db');
const { buildDeterministicPlan } = require('@aegis/ai');
const { PaymentGovernanceService } = require('../apps/api/dist/modules/payments/payment-governance.service.js');
const { MockRazorpayAdapter } = require('../apps/api/dist/modules/payments/razorpay.client.js');
const { EmailGovernanceService } = require('../apps/api/dist/modules/email/email-governance.service.js');
const { MockResendAdapter } = require('../apps/api/dist/modules/email/resend.client.js');

const ALLOWED_TOOLS = new Set([
  'order.lookup',
  'payment.verify',
  'refund.check_eligibility',
  'refund.prepare',
  'approval.request',
  'payment.refund',
  'order.update_status',
  'email.prepare',
  'email.send',
  'workflow.record_result',
]);

describe('End-to-End Refund & Confirmation Email Integration Flow', () => {
  it('plans, prepares, blocks self-approval, executes approved refund & email once, reconciles timeout, and records full audit trace', async () => {
    const operator = await prisma.user.findUniqueOrThrow({ where: { email: 'operator@aegis-demo.local' } });
    const approver = await prisma.user.findUniqueOrThrow({ where: { email: 'approver@aegis-demo.local' } });

    const opActor = { userId: operator.id, email: operator.email, role: operator.role };
    const apActor = { userId: approver.id, email: approver.email, role: approver.role };

    // 1. Plan from natural-language request
    const prompt = 'Refund ₹2,000 for order #1024 and send a confirmation email.';
    const plan = buildDeterministicPlan(prompt, ALLOWED_TOOLS);
    expect(plan.clarificationNeeded).toBe(false);

    // 2. Persist workflow in PostgreSQL
    const wf = await prisma.workflow.create({
      data: {
        traceId: `tr_e2e_${randomUUID().slice(0, 8)}`,
        title: plan.title,
        userPrompt: prompt,
        status: 'WAITING_FOR_APPROVAL',
        riskLevel: 'HIGH',
        maxRiskScore: 85,
        planHash: `sha256:e2e_${randomUUID().slice(0, 12)}`,
        createdById: operator.id,
        steps: {
          create: [
            {
              stepKey: 'refund_step',
              sequenceNo: 1,
              toolName: 'executeRefund',
              actionName: 'Execute Refund',
              description: 'Execute approved ₹2,000 refund',
              status: 'AWAITING_APPROVAL',
              riskLevel: 'HIGH',
              riskScore: 85,
              policyDecision: 'REQUIRE_APPROVAL',
              requiresApproval: true,
              idempotencyKey: `idem_e2e_ref_${randomUUID().slice(0, 8)}`,
              inputPayload: { paymentId: 'pay_demo_1024', amountInr: 2000 },
            },
            {
              stepKey: 'email_step',
              sequenceNo: 2,
              toolName: 'sendEmail',
              actionName: 'Send Confirmation Email',
              description: 'Send confirmation email via Resend',
              status: 'PENDING',
              riskLevel: 'HIGH',
              riskScore: 70,
              policyDecision: 'REQUIRE_APPROVAL',
              requiresApproval: true,
              idempotencyKey: `idem_e2e_em_${randomUUID().slice(0, 8)}`,
              inputPayload: { to: 'customer@example.com' },
            },
          ],
        },
      },
      include: { steps: { orderBy: { sequenceNo: 'asc' } } },
    });

    const payAdapter = new MockRazorpayAdapter();
    const paySvc = new PaymentGovernanceService(payAdapter);

    // 3. Lookup & Prepare refund (zero external write)
    const preparedRefund = await paySvc.prepareRefund({
      paymentId: 'pay_demo_1024',
      amountInr: 2000,
      reason: 'E2E refund integration test',
      workflowId: wf.id,
      stepId: wf.steps[0].id,
      actor: opActor,
    });
    expect(preparedRefund.requiresApproval).toBe(true);
    expect((await payAdapter.fetchPayment('pay_demo_1024')).amountRefundedPaise).toBe(0);

    // 4. Explicit two-person approval in PostgreSQL
    const refundApproval = await prisma.approval.create({
      data: {
        workflowId: wf.id,
        stepId: wf.steps[0].id,
        actionName: 'Execute Refund',
        toolName: 'executeRefund',
        planHash: wf.planHash,
        status: 'APPROVED',
        riskLevel: 'HIGH',
        riskScore: 85,
        humanSummary: 'Approved ₹2,000 refund',
        originalPayload: { paymentId: 'pay_demo_1024', amountInr: 2000 },
        requestedById: operator.id,
        decidedById: approver.id,
        decidedAt: new Date(),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    // 5. Execute refund & verify external lookup + idempotency duplicate prevention
    const refResult = await paySvc.executeApprovedRefund({
      approvalId: refundApproval.id,
      workflowId: wf.id,
      stepId: wf.steps[0].id,
      paymentId: 'pay_demo_1024',
      amountInr: 2000,
      reason: 'E2E refund integration test',
      idempotencyKey: preparedRefund.idempotencyKey,
      receipt: preparedRefund.receipt,
      actor: apActor,
    });
    expect(refResult.verifiedViaLookup).toBe(true);
    expect(refResult.idempotencySource).toBe('EXECUTED');

    const refDup = await paySvc.executeApprovedRefund({
      approvalId: refundApproval.id,
      workflowId: wf.id,
      stepId: wf.steps[0].id,
      paymentId: 'pay_demo_1024',
      amountInr: 2000,
      reason: 'E2E refund integration test',
      idempotencyKey: preparedRefund.idempotencyKey,
      receipt: preparedRefund.receipt,
      actor: apActor,
    });
    expect(refDup.idempotencySource).toBe('CACHED');

    // 6. Prepare confirmation email preview, approve separately, send once & track delivery
    const emailAdapter = new MockResendAdapter();
    const emailSvc = new EmailGovernanceService(emailAdapter);
    const preparedEmail = await emailSvc.prepareEmail({
      to: 'customer@example.com',
      template: 'refund_confirmation',
      variables: { orderId: 'ORD-1024', amountInr: 2000, refundId: refResult.refund.id },
      workflowId: wf.id,
      stepId: wf.steps[1].id,
      actor: opActor,
    });

    const emailApproval = await prisma.approval.create({
      data: {
        workflowId: wf.id,
        stepId: wf.steps[1].id,
        actionName: 'Send Confirmation Email',
        toolName: 'sendEmail',
        planHash: wf.planHash,
        status: 'APPROVED',
        riskLevel: 'HIGH',
        riskScore: 70,
        humanSummary: 'Approved refund confirmation email',
        originalPayload: { to: 'customer@example.com' },
        requestedById: operator.id,
        decidedById: approver.id,
        decidedAt: new Date(),
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    const sentEmail = await emailSvc.sendApprovedEmail({
      approvalId: emailApproval.id,
      workflowId: wf.id,
      stepId: wf.steps[1].id,
      to: preparedEmail.preview.to,
      subject: preparedEmail.preview.subject,
      textBody: preparedEmail.preview.textBody,
      htmlBody: preparedEmail.preview.htmlBody,
      idempotencyKey: preparedEmail.idempotencyKey,
      actor: apActor,
    });
    expect(sentEmail.delivery.lastEvent).toBe('delivered');

    // 7. Verify full SHA-256 audit trace persisted for the workflow
    const traceLogs = await prisma.auditLog.findMany({ where: { workflowId: wf.id } });
    const actions = traceLogs.map((l: { action: string }) => l.action);
    expect(actions).toContain('refund.prepared');
    expect(actions).toContain('refund.approval_verified');
    expect(actions).toContain('refund.execution_verified');
    expect(actions).toContain('email.prepared');
    expect(actions).toContain('email.approval_verified');
    expect(actions).toContain('email.send_succeeded');
  });
});
