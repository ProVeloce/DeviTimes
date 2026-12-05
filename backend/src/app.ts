import { timingSafeEqual } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { secureHeaders } from 'hono/secure-headers';
import type { AppEnv } from './types/env.js';
import { errorHandler } from './middleware/error.js';
import { createRateLimiter } from './middleware/rate-limit.js';
import { createDb } from './db/index.js';
import { ensureDefaultSettings } from './services/settings.service.js';
import { ensureDefaultBranch } from './services/branch.service.js';
import { fail, ok } from './utils/response.js';

import authRoutes from './routes/auth.routes.js';
import branchesRoutes from './routes/branches.routes.js';
import productsRoutes from './routes/products.routes.js';
import invoicesRoutes from './routes/invoices.routes.js';
import inventoryRoutes from './routes/inventory.routes.js';
import reportsRoutes from './routes/reports.routes.js';
import settingsRoutes from './routes/settings.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import categoriesRoutes from './routes/categories.routes.js';
import customersRoutes from './routes/customers.routes.js';
import setupRoutes from './routes/setup.routes.js';
import backupRoutes from './routes/backup.routes.js';

const app = new Hono<AppEnv>();

app.use('*', logger());
app.use(
  '*',
  secureHeaders({
    xFrameOptions: 'DENY',
    xContentTypeOptions: 'nosniff',
    referrerPolicy: 'strict-origin-when-cross-origin',
    strictTransportSecurity: 'max-age=63072000; includeSubDomains; preload',
    crossOriginResourcePolicy: 'same-origin',
    xPermittedCrossDomainPolicies: 'none',
  })
);

app.use('*', async (c, next) => {
  const origins = (c.env?.CORS_ORIGIN ?? 'http://localhost:5173,app://-').split(',');
  let requestHost: string | null = null;
  try {
    requestHost = new URL(c.req.url).host;
  } catch {
    requestHost = null;
  }
  return cors({
    origin: (origin) => {
      if (!origin) return origins[0] ?? '*';
      if (origins.includes(origin) || origins.includes('*')) return origin;
      if (origin.startsWith('app://') || origin.startsWith('file://')) return origin;
      try {
        if (requestHost && new URL(origin).host === requestHost) return origin;
      } catch {
        // Ignore malformed Origin header
      }
      return '';
    },
    allowHeaders: ['Content-Type', 'Authorization'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
  })(c, next);
});

app.use(
  '/api/*',
  bodyLimit({
    maxSize: 2 * 1024 * 1024,
    onError: (c) =>
      c.json({ success: false, message: 'Request payload is too large', data: null }, 413),
  })
);

app.use(
  '/api/*',
  createRateLimiter({
    keyPrefix: 'api-general',
    windowMs: 60 * 1000,
    maxRequests: 300,
    skip: (c) => c.req.path === '/api/health' || c.req.path === '/api/cron/keepalive',
  })
);

const authRateLimiter = createRateLimiter({
  keyPrefix: 'api-auth',
  windowMs: 15 * 60 * 1000,
  maxRequests: 15,
});
app.use('/api/auth/login', authRateLimiter);
app.use('/api/auth/google', authRateLimiter);
app.use('/api/auth/mfa/verify', authRateLimiter);

app.use(
  '/api/setup/initialize',
  createRateLimiter({
    keyPrefix: 'api-setup',
    windowMs: 15 * 60 * 1000,
    maxRequests: 5,
  })
);

const publicDbPaths = new Set([
  '/api/auth/login',
  '/api/auth/google',
  '/api/auth/mfa/verify',
  '/api/setup/initialize',
]);

app.use('*', async (c, next) => {
  if (shouldWarmDb(c.req.method, c.req.path)) {
    const hasBearer = c.req.header('Authorization')?.startsWith('Bearer ');
    if (publicDbPaths.has(c.req.path) || hasBearer) {
      await warmDb(c.env);
    }
  }
  return next();
});

app.onError(errorHandler);

// ─── Root & health (no /api prefix) ───────────────────────────────────────────
app.get('/', (c) =>
  c.json({
    success: true,
    message: 'Billing API Running Successfully',
    data: null,
  })
);

app.get('/health', (c) =>
  c.json({
    success: true,
    message: 'API Healthy',
    data: { status: 'running' },
  })
);

// ─── API route groups ─────────────────────────────────────────────────────────
app.get('/api/health', (c) =>
  ok(c, {
    status: 'running',
    service: 'Devi Times API',
    runtime: 'node',
  })
);

function isCronAuthorized(authorization: string | undefined, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`);
  const provided = Buffer.from(authorization ?? '');
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

app.get('/api/cron/keepalive', async (c) => {
  const cronSecret = c.env?.CRON_SECRET?.trim();
  if (cronSecret && !isCronAuthorized(c.req.header('authorization'), cronSecret)) {
    return fail(c, 'Unauthorized', 401);
  }

  const db = createDb(c.env.DATABASE_URL);
  await db.execute(sql`SELECT 1`);
  return ok(c, {
    status: 'active',
    timestamp: new Date().toISOString(),
  }, 'Database keep-alive succeeded');
});

app.route('/api/auth', authRoutes);
app.route('/api/branches', branchesRoutes);
app.route('/api/products', productsRoutes);
app.route('/api/invoices', invoicesRoutes);
app.route('/api/inventory', inventoryRoutes);
app.route('/api/reports', reportsRoutes);
app.route('/api/settings', settingsRoutes);
app.route('/api/dashboard', dashboardRoutes);
app.route('/api/categories', categoriesRoutes);
app.route('/api/customers', customersRoutes);
app.route('/api/setup', setupRoutes);
app.route('/api/backup', backupRoutes);

app.notFound((c) =>
  c.json({ success: false, message: 'Route not found', data: null }, 404)
);

export default app;

const databaseIndependentPaths = new Set([
  '/',
  '/health',
  '/api/health',
  '/api/cron/keepalive',
  '/api/auth/test',
  '/api/auth/google/config',
  '/api/auth/google/email-verification/config',
]);

export function shouldWarmDb(method: string, path: string): boolean {
  return method !== 'OPTIONS' && !databaseIndependentPaths.has(path);
}

let settingsReady: Promise<void> | null = null;

export async function warmDb(env: AppEnv['Bindings']) {
  if (!settingsReady) {
    const db = createDb(env.DATABASE_URL);
    settingsReady = db
      .execute(sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "username" text`)
      .then(() =>
        db.execute(
          sql`CREATE UNIQUE INDEX IF NOT EXISTS "users_username_unique" ON "users" ("username")`
        )
      )
      .then(() =>
        db.execute(
          sql`CREATE TABLE IF NOT EXISTS "branches" ("id" text PRIMARY KEY NOT NULL, "name" text NOT NULL, "code" text NOT NULL UNIQUE, "address" text, "phone" text, "is_active" boolean DEFAULT true NOT NULL, "created_at" timestamp with time zone DEFAULT now() NOT NULL, "updated_at" timestamp with time zone DEFAULT now() NOT NULL)`
        )
      )
      .then(() =>
        db.execute(
          sql`CREATE TABLE IF NOT EXISTS "branch_stocks" ("id" text PRIMARY KEY NOT NULL, "branch_id" text NOT NULL REFERENCES "branches"("id") ON DELETE CASCADE, "product_id" text NOT NULL REFERENCES "products"("id") ON DELETE CASCADE, "variant_id" text REFERENCES "product_variants"("id") ON DELETE CASCADE, "stock_quantity" integer DEFAULT 0 NOT NULL, "updated_at" timestamp with time zone DEFAULT now() NOT NULL)`
        )
      )
      .then(() =>
        db.execute(
          sql`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "branch_id" text REFERENCES "branches"("id") ON DELETE SET NULL`
        )
      )
      .then(() =>
        db.execute(
          sql`ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "branch_id" text REFERENCES "branches"("id") ON DELETE SET NULL`
        )
      )
      .then(() =>
        db.execute(
          sql`ALTER TABLE "stock_history" ADD COLUMN IF NOT EXISTS "branch_id" text REFERENCES "branches"("id") ON DELETE SET NULL`
        )
      )
      .then(() => ensureDefaultSettings(db))
      .then(() => ensureDefaultBranch(db))
      .then(() => undefined)
      .catch((error: unknown) => {
        settingsReady = null;
        throw error;
      });
  }
  await settingsReady;
}
