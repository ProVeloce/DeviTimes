import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import * as jose from 'jose';
import coreApp from '../src/app.js';
import { signMfaChallengeToken, signToken, verifyToken } from '../src/auth/jwt.js';
import { adminOnly } from '../src/middleware/auth.js';
import { salesReportToCsv } from '../src/services/report.service.js';
import type { AppEnv } from '../src/types/env.js';

const testEnv = {
  DATABASE_URL: 'postgresql://postgres:password@localhost:5432/postgres',
  JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
  SETUP_KEY: 'test-setup-key-123456',
};

test('all protected API endpoints reject unauthenticated requests with 401', async () => {
  const protectedEndpoints: Array<[string, string]> = [
    ['GET', '/api/auth/me'],
    ['GET', '/api/auth/users'],
    ['GET', '/api/customers/directory'],
    ['GET', '/api/inventory/history'],
    ['GET', '/api/reports/sales'],
    ['GET', '/api/settings'],
    ['GET', '/api/backup/google/status'],
    ['GET', '/api/invoices'],
    ['GET', '/api/dashboard/stats'],
  ];

  for (const [method, path] of protectedEndpoints) {
    const res = await coreApp.request(path, { method }, testEnv);
    assert.equal(res.status, 401, `${method} ${path} should require authentication`);
  }
});

test('JWT verification rejects forged alg:none, wrong secret, tampered payload, and wrong-purpose tokens', async () => {
  const validToken = await signToken(
    {
      userId: 'u1',
      email: 'admin@example.com',
      role: 'ADMIN',
      name: 'Admin',
      authVersion: 0,
    },
    testEnv.JWT_SECRET,
    '1h'
  );

  const verified = await verifyToken(validToken, testEnv.JWT_SECRET);
  assert.equal(verified.userId, 'u1');

  // Wrong secret
  await assert.rejects(
    () => verifyToken(validToken, 'wrong-secret-at-least-32-characters-long'),
    /signature/i
  );

  // Tampered payload
  const [header, , sig] = validToken.split('.');
  const tamperedPayload = Buffer.from(
    JSON.stringify({ userId: 'u1', email: 'admin@example.com', role: 'ADMIN', aud: 'access' })
  ).toString('base64url');
  await assert.rejects(() => verifyToken(`${header}.${tamperedPayload}.${sig}`, testEnv.JWT_SECRET));

  // alg: none attack
  const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  await assert.rejects(() => verifyToken(`${noneHeader}.${tamperedPayload}.`, testEnv.JWT_SECRET));

  // Purpose-bound MFA challenge token cannot be used as access token
  const mfaToken = await signMfaChallengeToken('u1', 'challenge-1', testEnv.JWT_SECRET);
  await assert.rejects(() => verifyToken(mfaToken, testEnv.JWT_SECRET));

  // HS384 token rejected due to HS256 pinning
  const hs384Token = await new jose.SignJWT({ userId: 'u1', role: 'ADMIN', purpose: 'access' })
    .setProtectedHeader({ alg: 'HS384' })
    .setAudience('access')
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(testEnv.JWT_SECRET));
  await assert.rejects(() => verifyToken(hs384Token, testEnv.JWT_SECRET));
});

test('adminOnly middleware blocks non-admin roles with 403 and allows ADMIN', async () => {
  const rbacApp = new Hono<AppEnv>();
  rbacApp.use('*', async (c, next) => {
    c.set('role', (c.req.header('x-test-role') as 'ADMIN' | 'CASHIER') ?? 'CASHIER');
    await next();
  });
  rbacApp.get('/admin', adminOnly, (c) => c.json({ ok: true }));

  const cashierRes = await rbacApp.request('/admin', { headers: { 'x-test-role': 'CASHIER' } });
  assert.equal(cashierRes.status, 403);

  const adminRes = await rbacApp.request('/admin', { headers: { 'x-test-role': 'ADMIN' } });
  assert.equal(adminRes.status, 200);
});

test('security headers and strict CORS policy block unauthorized origins', async () => {
  const res = await coreApp.request(
    '/api/health',
    { headers: { Origin: 'https://evil-attacker.example.com' } },
    testEnv
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.notEqual(res.headers.get('access-control-allow-origin'), 'https://evil-attacker.example.com');
});

test('oversized request payloads (>2MB) are rejected with 413', async () => {
  const largeBody = 'a'.repeat(2 * 1024 * 1024 + 100);
  const res = await coreApp.request(
    '/api/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.77' },
      body: largeBody,
    },
    testEnv
  );
  assert.equal(res.status, 413);
});

test('CSV export neutralizes formula injection payloads and escapes quotes', () => {
  const csv = salesReportToCsv([
    {
      invoiceNumber: 'DEVI20261205000000000001',
      createdAt: new Date('2026-12-05T10:00:00.000Z'),
      customer: { name: '=cmd|"/C calc"!A0' },
      subtotal: 1000,
      gstAmount: 50,
      discount: 0,
      grandTotal: 1050,
      payments: [{ mode: 'CASH' }],
    } as never,
  ]);

  assert.ok(csv.includes('"\'=cmd|""/C calc""!A0"'));
  assert.ok(!csv.includes('"=cmd'));
});
