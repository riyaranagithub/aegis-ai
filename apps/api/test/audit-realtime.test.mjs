import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import test, { after, before } from 'node:test';

const require = createRequire(import.meta.url);
const { redactAuditData } = require('@aegis/db');
const { io } = require('socket.io-client');

const PORT = 4099;
const BASE = `http://127.0.0.1:${PORT}`;
let serverProc;

async function waitForServer(timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/health/live`);
      if (res.ok) return;
    } catch {
      // Wait for boot
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`API test server did not start within ${timeoutMs}ms`);
}

async function login(email) {
  const res = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'AegisDemo!2026' }),
  });
  const body = await res.json();
  assert.equal(res.status, 200);
  return body.data.accessToken;
}

let serverLogs = '';

before(async () => {
  serverProc = spawn(process.execPath, [resolve('dist/server.js')], {
    env: {
      ...process.env,
      PORT: String(PORT),
      CORS_ORIGINS: 'http://localhost:3000',
      SERVICE_API_KEY: 'aegis-test-service-key-01',
      JWT_ACCESS_SECRET: 'aegis-test-jwt-access-secret-minimum-32-chars',
      JWT_REFRESH_SECRET: 'aegis-test-jwt-refresh-secret-minimum-32-chars',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout.on('data', (chunk) => {
    serverLogs += chunk.toString();
  });
  serverProc.stderr.on('data', (chunk) => {
    serverLogs += chunk.toString();
  });
  try {
    await waitForServer();
  } catch (err) {
    throw new Error(`${err.message}\nServer logs:\n${serverLogs}`);
  }
});

after(() => {
  if (serverProc && !serverProc.killed) {
    serverProc.kill('SIGTERM');
  }
});

test('redactAuditData strips passwords, API keys, JWTs, and payment credentials', () => {
  const fakePayload = {
    password: 'super-secret-password',
    apiKey: 'AIzaSyFakeKeyForTestingOnly1234567890',
    razorpay_signature: 'sig_abc123',
    cardNumber: '4111-1111-1111-1234',
    cvv: '999',
    nested: {
      note: 'Authorization Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.signature123 and key rzp_test_1234567890abcdef and card 4532 0151 1283 0366',
      safeField: 'order-1024',
      secretToken: 'tok_hidden',
    },
  };

  const redacted = redactAuditData(fakePayload);
  assert.equal(redacted.password, '[REDACTED]');
  assert.equal(redacted.apiKey, '[REDACTED]');
  assert.equal(redacted.razorpay_signature, '[REDACTED]');
  assert.equal(redacted.cardNumber, '[REDACTED]');
  assert.equal(redacted.cvv, '[REDACTED]');
  assert.equal(redacted.nested.secretToken, '[REDACTED]');
  assert.equal(redacted.nested.safeField, 'order-1024');
  assert.equal(redacted.nested.note.includes('rzp_test_'), false);
  assert.equal(redacted.nested.note.includes('eyJhbGci'), false);
  assert.equal(redacted.nested.note.includes('4532 0151'), false);
});

test('audit REST API enforces RBAC and exposes zero mutation endpoints', async () => {
  const operatorToken = await login('operator@aegis-demo.local');
  const auditorToken = await login('auditor@aegis-demo.local');

  // OPERATOR denied global audit logs
  const opRes = await fetch(`${BASE}/api/v1/audit`, {
    headers: { Authorization: `Bearer ${operatorToken}` },
  });
  assert.equal(opRes.status, 403);

  // Mutation attempts blocked (no PUT/PATCH/DELETE endpoints exist)
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    const mutRes = await fetch(`${BASE}/api/v1/audit/00000000-0000-0000-0000-000000000001`, {
      method,
      headers: {
        Authorization: `Bearer ${auditorToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'tampered' }),
    });
    assert.equal(mutRes.status, 404);
  }

  // AUDITOR allowed to read persisted PostgreSQL audit logs & live summary
  const audRes = await fetch(`${BASE}/api/v1/audit?limit=10`, {
    headers: { Authorization: `Bearer ${auditorToken}` },
  });
  assert.equal(audRes.status, 200);
  const audBody = await audRes.json();
  assert.equal(Array.isArray(audBody.data), true);

  // AUDITOR allowed to call SHA-256 chain verification endpoint
  const verifyRes = await fetch(`${BASE}/api/v1/audit/verify`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auditorToken}` },
  });
  assert.equal(verifyRes.status, 200);
  const verifyBody = await verifyRes.json();
  assert.equal(typeof verifyBody.data.valid, 'boolean');
  assert.equal(typeof verifyBody.data.checkedCount, 'number');
});

test('Socket.IO rejects unauthenticated clients, denies OPERATOR audit stream, and streams to AUDITOR', async () => {
  const operatorToken = await login('operator@aegis-demo.local');
  const auditorToken = await login('auditor@aegis-demo.local');

  // 1. Unauthenticated socket rejected
  await new Promise((resolvePromise, reject) => {
    const sock = io(BASE, { transports: ['websocket'], reconnection: false });
    sock.on('connect', () => {
      sock.disconnect();
      reject(new Error('Unauthenticated socket should have been rejected!'));
    });
    sock.on('connect_error', (err) => {
      assert.match(err.message, /Authentication required/i);
      sock.disconnect();
      resolvePromise();
    });
  });

  // 2. OPERATOR denied audit:stream
  await new Promise((resolvePromise, reject) => {
    const sock = io(BASE, {
      auth: { token: operatorToken },
      transports: ['websocket'],
      reconnection: false,
    });
    sock.on('connect', () => {
      sock.emit('subscribe:audit');
    });
    sock.on('access:denied', (payload) => {
      assert.equal(payload.channel, 'audit:stream');
      sock.disconnect();
      resolvePromise();
    });
    sock.on('connect_error', reject);
  });

  // 3. AUDITOR subscribes to audit:stream & monitoring and reflects in live-summary
  await new Promise((resolvePromise, reject) => {
    const sock = io(BASE, {
      auth: { token: auditorToken },
      transports: ['websocket'],
      reconnection: false,
    });
    const subscribed = new Set();
    sock.on('connect', () => {
      sock.emit('subscribe:audit');
      sock.emit('subscribe:monitoring');
    });
    sock.on('subscribed', async (payload) => {
      subscribed.add(payload.channel);
      if (subscribed.has('audit:stream') && subscribed.has('global:monitoring')) {
        const res = await fetch(`${BASE}/api/v1/monitoring/live-summary`, {
          headers: { Authorization: `Bearer ${auditorToken}` },
        });
        const body = await res.json();
        assert.equal(res.status, 200);
        assert.ok(body.data.connectedSocketClients >= 1);
        sock.disconnect();
        resolvePromise();
      }
    });
    sock.on('connect_error', reject);
  });
});
