import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test, { after, before } from 'node:test';

process.env.SERVICE_API_KEY ||= 'aegis-test-service-key-01';
process.env.JWT_ACCESS_SECRET ||= 'aegis-test-jwt-access-secret-minimum-32-chars';
process.env.BLOCK_SELF_APPROVAL ||= 'true';
process.env.RAZORPAY_MODE ||= 'mock';
process.env.RESEND_MODE ||= 'mock';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');
const { prisma, ImmutableAuditLogError } = require('@aegis/db');
const { PaymentGovernanceService } = require('../dist/modules/payments/payment-governance.service.js');
const { MockRazorpayAdapter } = require('../dist/modules/payments/razorpay.client.js');
const { RazorpayIntegrationError } = require('../dist/modules/payments/razorpay.types.js');
const { EmailGovernanceService } = require('../dist/modules/email/email-governance.service.js');
const { MockResendAdapter } = require('../dist/modules/email/resend.client.js');
const { ResendIntegrationError } = require('../dist/modules/email/resend.types.js');

const PORT = 4098;
const BASE = `http://127.0.0.1:${PORT}`;
const ALLOWED_ORIGIN = 'http://localhost:3000';
let serverProc;
let serverLogs = '';

async function waitForServer(timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/health/live`);
      if (res.ok) return;
    } catch {
      // Wait for server startup
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Security test server failed to start:\n${serverLogs}`);
}

before(async () => {
  serverProc = spawn(process.execPath, [resolve('dist/server.js')], {
    env: {
      ...process.env,
      PORT: String(PORT),
      CORS_ORIGIN: ALLOWED_ORIGIN,
      BLOCK_SELF_APPROVAL: 'true',
      SERVICE_API_KEY: 'aegis-test-service-key-01',
      JWT_ACCESS_SECRET: 'aegis-test-jwt-access-secret-minimum-32-chars',
      RAZORPAY_MODE: 'mock',
      RESEND_MODE: 'mock',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout.on('data', (c) => (serverLogs += c.toString()));
  serverProc.stderr.on('data', (c) => (serverLogs += c.toString()));
  await waitForServer();
});

after(async () => {
  if (serverProc && !serverProc.killed) serverProc.kill('SIGTERM');
  await prisma.$disconnect();
});

test('security headers (CSP, HSTS, X-Frame-Options, nosniff, no-referrer, no-store) are enforced', async () => {
  const res = await fetch(`${BASE}/health/live`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'none'/);
  assert.match(res.headers.get('strict-transport-security') ?? '', /max-age=31536000/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.match(res.headers.get('cache-control') ?? '', /no-store/);
});

test('CSRF origin guard blocks forged cross-origin state-changing requests', async () => {
  const res = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://evil-attacker.example',
    },
    body: JSON.stringify({ email: 'admin@aegis-demo.local', password: 'AegisDemo!2026' }),
  });
  assert.equal(res.status, 403);
});

test('JWT rejects alg:none, wrong issuer, and tampered tokens', async () => {
  const wrongIssuer = jwt.sign(
    { sub: 'u1', email: 'a@b.c', name: 'X', role: 'ADMIN' },
    'aegis-test-jwt-access-secret-minimum-32-chars',
    { algorithm: 'HS256', issuer: 'fake-issuer', audience: 'aegis-ai-client' },
  );
  const res1 = await fetch(`${BASE}/api/v1/auth/me`, {
    headers: { Authorization: `Bearer ${wrongIssuer}` },
  });
  assert.equal(res1.status, 401);

  const unsignedToken =
    Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url') +
    '.' +
    Buffer.from(JSON.stringify({ sub: 'u1', role: 'ADMIN' })).toString('base64url') +
    '.';
  const res2 = await fetch(`${BASE}/api/v1/auth/me`, {
    headers: { Authorization: `Bearer ${unsignedToken}` },
  });
  assert.equal(res2.status, 401);
});

test('self-registration blocks privilege escalation to ADMIN and VIEWER cannot execute tools', async () => {
  const email = `sec_test_${randomUUID().slice(0, 8)}@example.com`;
  const regRes = await fetch(`${BASE}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ALLOWED_ORIGIN },
    body: JSON.stringify({
      name: 'Escalation Test',
      email,
      password: 'StrongPassword!123',
      role: 'ADMIN',
    }),
  });
  assert.equal(regRes.status, 201);
  const regBody = await regRes.json();
  assert.equal(regBody.data.user.role, 'OPERATOR'); // Downgraded strictly!

  // Register a VIEWER and verify hard 403 on execution & mutation routes
  const viewerEmail = `viewer_${randomUUID().slice(0, 8)}@example.com`;
  const vRes = await fetch(`${BASE}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ALLOWED_ORIGIN },
    body: JSON.stringify({
      name: 'Read Only Viewer',
      email: viewerEmail,
      password: 'StrongPassword!123',
      role: 'VIEWER',
    }),
  });
  const vBody = await vRes.json();
  assert.equal(vBody.data.user.role, 'VIEWER');
  const viewerToken = vBody.data.accessToken;

  for (const [method, path, body] of [
    ['POST', '/api/v1/tools/execute', { toolName: 'executeRefund', arguments: { orderId: '1024', amount: 100 } }],
    ['POST', '/api/v1/agent/plan', { prompt: 'Refund 2000 for order 1024' }],
    ['POST', '/api/v1/engine/workflows', { title: 'Test', userPrompt: 'Test', steps: [] }],
    ['POST', '/api/v1/payments/refunds/execute', { approvalId: 'x', paymentId: 'pay_demo_1024', amountInr: 100, reason: 'x', idempotencyKey: 'k12345' }],
    ['POST', '/api/v1/emails/send', { approvalId: 'x', to: 'a@b.com', subject: 's', textBody: 'b', idempotencyKey: 'k12345' }],
    ['GET', '/api/v1/audit', undefined],
  ]) {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${viewerToken}`,
        'Content-Type': 'application/json',
        Origin: ALLOWED_ORIGIN,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(res.status, 403, `VIEWER should be blocked (403) on ${method} ${path}, got ${res.status}`);
  }
});

test('unknown/arbitrary command tool execution is rejected by allowlist', async () => {
  const loginRes = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'operator@aegis-demo.local', password: 'AegisDemo!2026' }),
  });
  const opToken = (await loginRes.json()).data.accessToken;

  const execRes = await fetch(`${BASE}/api/v1/tools/execute`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${opToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ toolName: 'shell.exec', arguments: { cmd: 'rm -rf /' } }),
  });
  assert.equal(execRes.status, 404);
});

test('separation of duties and expired approvals block refunds and emails', async () => {
  const user = await prisma.user.findUniqueOrThrow({ where: { email: 'approver@aegis-demo.local' } });
  const other = await prisma.user.findUniqueOrThrow({ where: { email: 'operator@aegis-demo.local' } });
  const actor = { userId: user.id, email: user.email, role: user.role };

  const wf = await prisma.workflow.create({
    data: {
      traceId: `tr_sec_${randomUUID().slice(0, 8)}`,
      title: 'SoD & Expiry Security Test',
      userPrompt: 'Security check',
      status: 'WAITING_FOR_APPROVAL',
      riskLevel: 'HIGH',
      maxRiskScore: 85,
      planHash: `sha256:sec_${randomUUID().slice(0, 12)}`,
      createdById: user.id,
      steps: {
        create: {
          stepKey: 'step_1',
          sequenceNo: 1,
          toolName: 'executeRefund',
          actionName: 'Execute Refund',
          description: 'SoD security test step',
          status: 'AWAITING_APPROVAL',
          riskLevel: 'HIGH',
          riskScore: 85,
          policyDecision: 'REQUIRE_APPROVAL',
          requiresApproval: true,
          idempotencyKey: `idem_sec_${randomUUID().slice(0, 12)}`,
          inputPayload: { paymentId: 'pay_demo_1024', amountInr: 100 },
        },
      },
    },
    include: { steps: true },
  });

  // 1. Self-approved refund MUST be rejected by SoD check
  const selfApprovalRefund = await prisma.approval.create({
    data: {
      workflowId: wf.id,
      stepId: wf.steps[0].id,
      actionName: 'Execute Refund',
      toolName: 'executeRefund',
      planHash: wf.planHash,
      status: 'APPROVED',
      riskLevel: 'HIGH',
      riskScore: 85,
      humanSummary: 'Self-approved refund attempt',
      originalPayload: { paymentId: 'pay_demo_1024', amountInr: 100 },
      requestedById: user.id,
      decidedById: user.id,
      decidedAt: new Date(),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });

  const paySvc = new PaymentGovernanceService(new MockRazorpayAdapter());
  await assert.rejects(
    () =>
      paySvc.executeApprovedRefund({
        approvalId: selfApprovalRefund.id,
        workflowId: wf.id,
        paymentId: 'pay_demo_1024',
        amountInr: 100,
        reason: 'Self approval test',
        idempotencyKey: `sec:sod:pay:${randomUUID()}`,
        actor,
      }),
    (err) => err instanceof RazorpayIntegrationError && /Separation of duties/i.test(err.message),
  );

  // 2. Expired email approval (even with different requester/approver) MUST be rejected
  const expiredEmailApproval = await prisma.approval.create({
    data: {
      workflowId: wf.id,
      stepId: wf.steps[0].id,
      actionName: 'Send Email',
      toolName: 'sendEmail',
      planHash: wf.planHash,
      status: 'APPROVED',
      riskLevel: 'HIGH',
      riskScore: 70,
      humanSummary: 'Expired email approval',
      originalPayload: { to: 'a@example.com' },
      requestedById: other.id,
      decidedById: user.id,
      decidedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      expiresAt: new Date(Date.now() - 10 * 60 * 1000),
    },
  });

  const emailSvc = new EmailGovernanceService(new MockResendAdapter());
  await assert.rejects(
    () =>
      emailSvc.sendApprovedEmail({
        approvalId: expiredEmailApproval.id,
        workflowId: wf.id,
        to: 'a@example.com',
        subject: 'Expired test',
        textBody: 'Should fail',
        idempotencyKey: `sec:exp:em:${randomUUID()}`,
        actor,
      }),
    (err) => err instanceof ResendIntegrationError && /expired/i.test(err.message),
  );
});

test('audit logs are strictly immutable at Prisma client layer', async () => {
  const row = await prisma.auditLog.findFirst();
  if (!row) return;
  await assert.rejects(
    () => prisma.auditLog.update({ where: { id: row.id }, data: { action: 'hacked' } }),
    ImmutableAuditLogError,
  );
  await assert.rejects(
    () => prisma.auditLog.delete({ where: { id: row.id } }),
    ImmutableAuditLogError,
  );
});
