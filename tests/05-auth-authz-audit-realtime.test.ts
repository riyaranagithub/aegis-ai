import { createServer, type Server as HttpServer } from 'node:http';
import { createRequire } from 'node:module';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.SERVICE_API_KEY ||= 'aegis-test-service-key-01';
process.env.JWT_ACCESS_SECRET ||= 'aegis-test-jwt-access-secret-minimum-32-chars';
process.env.CORS_ORIGIN ||= 'http://localhost:3000';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');
const { io } = require('socket.io-client');
const { createApp } = require('../apps/api/dist/app.js');
const { initSocketServer } = require('../apps/api/dist/realtime/socket-server.js');
const { redactAuditData, prisma, ImmutableAuditLogError } = require('@aegis/db');

const app = createApp();
let server: HttpServer;
let baseUrl = '';

beforeAll(async () => {
  server = createServer(app);
  initSocketServer(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function login(email: string, password = 'AegisDemo!2026') {
  return request(app).post('/api/v1/auth/login').send({ email, password });
}

describe('16. Authentication & 17. Authorization', () => {
  it('rejects bad passwords, wrong JWT issuer, and alg:none tokens', async () => {
    const badPw = await login('admin@aegis-demo.local', 'WrongPassword!999');
    expect(badPw.status).toBe(401);

    const wrongIss = jwt.sign(
      { sub: 'u1', email: 'a@b.c', name: 'X', role: 'ADMIN' },
      'aegis-test-jwt-access-secret-minimum-32-chars',
      { algorithm: 'HS256', issuer: 'evil', audience: 'aegis-ai-client' },
    );
    const r1 = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${wrongIss}`);
    expect(r1.status).toBe(401);

    const algNone =
      Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url') +
      '.' +
      Buffer.from(JSON.stringify({ sub: 'u1', role: 'ADMIN' })).toString('base64url') +
      '.';
    const r2 = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${algNone}`);
    expect(r2.status).toBe(401);
  });

  it('prevents privilege escalation on register and enforces VIEWER & OPERATOR RBAC', async () => {
    const esc = await request(app).post('/api/v1/auth/register').send({
      name: 'Esc Test',
      email: `esc_${Date.now()}@example.com`,
      password: 'StrongPassword!123',
      role: 'ADMIN',
    });
    expect(esc.status).toBe(201);
    expect(esc.body.data.user.role).toBe('OPERATOR');

    const viewerReg = await request(app).post('/api/v1/auth/register').send({
      name: 'Viewer Test',
      email: `viewer_${Date.now()}@example.com`,
      password: 'StrongPassword!123',
      role: 'VIEWER',
    });
    const viewerToken = viewerReg.body.data.accessToken as string;

    const blockedExec = await request(app)
      .post('/api/v1/tools/execute')
      .set('Authorization', `Bearer ${viewerToken}`)
      .send({ toolName: 'getOrderDetails', arguments: { orderId: '1024' } });
    expect(blockedExec.status).toBe(403);

    const blockedAudit = await request(app)
      .get('/api/v1/audit')
      .set('Authorization', `Bearer ${viewerToken}`);
    expect(blockedAudit.status).toBe(403);
  });
});

describe('18. Audit Logging & Security Redaction', () => {
  it('redacts secrets/cards/JWTs, blocks mutation routes, and enforces Prisma immutability', async () => {
    const sanitized = redactAuditData({
      password: 'secret',
      razorpay_signature: 'sig_xyz',
      note: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.abc and 4111 1111 1111 1234',
    });
    expect(sanitized.password).toBe('[REDACTED]');
    expect(sanitized.razorpay_signature).toBe('[REDACTED]');
    expect(sanitized.note).not.toContain('4111 1111');

    const auditorRes = await login('auditor@aegis-demo.local');
    const token = auditorRes.body.data.accessToken as string;

    const mut = await request(app)
      .delete('/api/v1/audit/00000000-0000-0000-0000-000000000001')
      .set('Authorization', `Bearer ${token}`);
    expect(mut.status).toBe(404);

    const row = await prisma.auditLog.findFirst();
    if (row) {
      await expect(
        prisma.auditLog.update({ where: { id: row.id }, data: { action: 'tampered' } }),
      ).rejects.toThrow(ImmutableAuditLogError);
    }
  });
});

describe('19. Real-Time Socket.IO Updates', () => {
  it('rejects unauthenticated sockets, denies OPERATOR audit stream, and connects AUDITOR', async () => {
    const opToken = (await login('operator@aegis-demo.local')).body.data.accessToken as string;
    const audToken = (await login('auditor@aegis-demo.local')).body.data.accessToken as string;

    await new Promise<void>((resolve, reject) => {
      const sock = io(baseUrl, { transports: ['websocket'], reconnection: false });
      sock.on('connect', () => {
        sock.disconnect();
        reject(new Error('Unauthenticated connection must be rejected'));
      });
      sock.on('connect_error', () => {
        sock.disconnect();
        resolve();
      });
    });

    await new Promise<void>((resolve, reject) => {
      const sock = io(baseUrl, { auth: { token: opToken }, transports: ['websocket'], reconnection: false });
      sock.on('connect', () => sock.emit('subscribe:audit'));
      sock.on('access:denied', (p: { channel: string }) => {
        expect(p.channel).toBe('audit:stream');
        sock.disconnect();
        resolve();
      });
      sock.on('connect_error', reject);
    });

    await new Promise<void>((resolve, reject) => {
      const sock = io(baseUrl, { auth: { token: audToken }, transports: ['websocket'], reconnection: false });
      sock.on('connect', () => sock.emit('subscribe:audit'));
      sock.on('subscribed', (p: { channel: string }) => {
        expect(p.channel).toBe('audit:stream');
        sock.disconnect();
        resolve();
      });
      sock.on('connect_error', reject);
    });
  });
});
