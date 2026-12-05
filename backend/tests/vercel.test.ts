import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import coreApp, { shouldWarmDb } from '../src/app.js';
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
