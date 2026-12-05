import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import coreApp, { shouldWarmDb } from '../src/app.js';
import { createRateLimiter } from '../src/middleware/rate-limit.js';
import { generateInvoiceNumber } from '../src/services/invoice-number.service.js';

delete process.env.DATABASE_URL;
delete process.env.JWT_SECRET;
delete process.env.GOOGLE_DRIVE_CLIENT_ID;
delete process.env.GOOGLE_DRIVE_CLIENT_SECRET;
delete process.env.GOOGLE_LOGIN_ALLOWED_EMAIL;

const { default: app } = await import('../src/server.mjs');

test('database-independent requests do not block on a database warmup', () => {
  assert.equal(shouldWarmDb('GET', '/api/health'), false);
  assert.equal(shouldWarmDb('GET', '/api/auth/google/config'), false);
  assert.equal(shouldWarmDb('OPTIONS', '/api/auth/login'), false);
  assert.equal(shouldWarmDb('POST', '/api/auth/login'), true);
});

test('Vercel deploys the backend with the PostgreSQL client container', async () => {
  const config = JSON.parse(
    await readFile(new URL('../../vercel.json', import.meta.url), 'utf8')
  );
  const dockerfile = await readFile(new URL('../Dockerfile', import.meta.url), 'utf8');

  assert.equal(config.services.backend.runtime, 'container');
  assert.equal(config.services.backend.entrypoint, 'Dockerfile');
  assert.equal(config.rewrites[0].destination.service, 'backend');
  assert.ok(
    config.crons.some(
      (cron: { path: string; schedule: string }) =>
        cron.path === '/api/cron/keepalive' && cron.schedule === '0 6 * * *'
    )
  );
  assert.match(dockerfile, /postgresql-client-18/);
  assert.match(dockerfile, /PG_DUMP_PATH=\/usr\/lib\/postgresql\/18\/bin\/pg_dump/);
});

test('Google login config does not require the database or JWT secret', async () => {
  const response = await app.request('/api/auth/google/config');

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    success: true,
    message: 'Success',
    data: { configured: false, clientId: null },
  });
});

test('same-origin production requests receive matching CORS origin header', async () => {
  const response = await app.request('https://devitimes.vercel.app/api/health', {
    headers: { Origin: 'https://devitimes.vercel.app' },
  });

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://devitimes.vercel.app');
});

test('database keep-alive endpoint skips settings warmup and enforces CRON_SECRET when set', async () => {
  assert.equal(shouldWarmDb('GET', '/api/cron/keepalive'), false);

  const response = await coreApp.request('/api/cron/keepalive', undefined, {
    DATABASE_URL: '',
    JWT_SECRET: '',
    CRON_SECRET: 'test-cron-secret-1234',
  });

  assert.equal(response.status, 401);
});

test('generateInvoiceNumber uses DEVI{YYYYMMDDHHMMSSMillisecondMicrosecond} format', async () => {
  const invoiceNumber = await generateInvoiceNumber();

  assert.match(invoiceNumber, /^DEVI\d{20}$/);
});

test('security headers and rate limiter protect endpoints against abuse', async () => {
  const healthRes = await coreApp.request('/api/health');
  assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');
  assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');

  const { Hono } = await import('hono');
  const limitedApp = new Hono();
  limitedApp.use('*', createRateLimiter({ keyPrefix: 'test', windowMs: 60_000, maxRequests: 2 }) as never);
  limitedApp.get('/ping', (c) => c.json({ ok: true }));

  const headers = { 'x-forwarded-for': '203.0.113.10' };
  assert.equal((await limitedApp.request('/ping', { headers })).status, 200);
  assert.equal((await limitedApp.request('/ping', { headers })).status, 200);
  const blocked = await limitedApp.request('/ping', { headers });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers.get('retry-after'));
});
