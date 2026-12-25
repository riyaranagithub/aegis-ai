import { createRequire } from 'node:module';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

process.env.SERVICE_API_KEY ||= 'aegis-test-service-key-01';
process.env.JWT_ACCESS_SECRET ||= 'aegis-test-jwt-access-secret-minimum-32-chars';
process.env.BLOCK_SELF_APPROVAL ||= 'true';
process.env.RAZORPAY_MODE ||= 'mock';
process.env.RESEND_MODE ||= 'mock';

const require = createRequire(import.meta.url);
const { createApp } = require('../apps/api/dist/app.js');
const { assertWorkflowTransition, canWorkflowTransition } = require('@aegis/orchestrator');

const app = createApp();

async function getToken(email: string) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password: 'AegisDemo!2026' });
  expect(res.status).toBe(200);
  return res.body.data.accessToken as string;
}

describe('6. Approval & Rejection + 7. Approval Bypass Prevention (Supertest)', () => {
  it('blocks direct API calls to execute refund or send email without valid approval', async () => {
    const operatorToken = await getToken('operator@aegis-demo.local');
    const approverToken = await getToken('approver@aegis-demo.local');

    // OPERATOR cannot hit refund execute endpoint at all (403)
    const opRefund = await request(app)
      .post('/api/v1/payments/refunds/execute')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({
        approvalId: 'fake_apr',
        paymentId: 'pay_demo_1024',
        amountInr: 2000,
        reason: 'Bypass attempt',
        idempotencyKey: 'bypass_key_1',
      });
    expect(opRefund.status).toBe(403);

    // APPROVER with invalid/fake approvalId is rejected by PostgreSQL check (403)
    const fakeAprRefund = await request(app)
      .post('/api/v1/payments/refunds/execute')
      .set('Authorization', `Bearer ${approverToken}`)
      .send({
        approvalId: '00000000-0000-0000-0000-000000000099',
        paymentId: 'pay_demo_1024',
        amountInr: 2000,
        reason: 'Forged approval attempt',
        idempotencyKey: 'bypass_key_2',
      });
    expect(fakeAprRefund.status).toBe(403);

    // Direct email send without real approval is blocked (403)
    const fakeAprEmail = await request(app)
      .post('/api/v1/emails/send')
      .set('Authorization', `Bearer ${approverToken}`)
      .send({
        approvalId: '00000000-0000-0000-0000-000000000099',
        to: 'victim@example.com',
        subject: 'Bypass',
        textBody: 'Bypass attempt',
        idempotencyKey: 'bypass_email_1',
      });
    expect(fakeAprEmail.status).toBe(403);

    // Direct tool execute for executeRefund without approval is blocked (403)
    const toolBypass = await request(app)
      .post('/api/v1/tools/execute')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({
        toolName: 'executeRefund',
        arguments: { orderId: '1024', paymentId: 'pay_demo_1024', amount: 2000, reason: 'Bypass attempt' },
      });
    expect(toolBypass.status).toBe(403);
  });

  it('requires rejection note >= 8 chars on approval rejection endpoint', async () => {
    const approverToken = await getToken('approver@aegis-demo.local');
    const res = await request(app)
      .post('/api/v1/approvals/apr_nonexistent/decision')
      .set('Authorization', `Bearer ${approverToken}`)
      .send({ decision: 'REJECT', note: 'no' });
    expect(res.status).toBe(400);
  });
});

describe('8. Workflow State Transitions', () => {
  it('permits valid state machine transitions and rejects invalid ones', () => {
    expect(canWorkflowTransition('CREATED', 'PLANNING')).toBe(true);
    expect(canWorkflowTransition('PLANNING', 'READY')).toBe(true);
    expect(canWorkflowTransition('READY', 'RUNNING')).toBe(true);
    expect(canWorkflowTransition('RUNNING', 'WAITING_FOR_APPROVAL')).toBe(true);
    expect(canWorkflowTransition('WAITING_FOR_APPROVAL', 'RUNNING')).toBe(true);
    expect(canWorkflowTransition('RUNNING', 'COMPLETED')).toBe(true);
    expect(canWorkflowTransition('FAILED', 'RECOVERING')).toBe(true);

    // Invalid / terminal transitions MUST throw
    expect(() => assertWorkflowTransition('COMPLETED', 'RUNNING')).toThrow();
    expect(() => assertWorkflowTransition('CANCELLED', 'READY')).toThrow();
    expect(() => assertWorkflowTransition('CREATED', 'COMPLETED')).toThrow();
    expect(() => assertWorkflowTransition('REJECTED', 'RUNNING')).toThrow();
  });
});
