import type { Context, MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types/env.js';

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  skip?: (c: Context<AppEnv>) => boolean;
}

const MAX_TRACKED_KEYS = 10_000;

function getClientIp(c: Context<AppEnv>): string {
  const forwarded = c.req.header('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = c.req.header('x-real-ip')?.trim();
  if (realIp) return realIp;
  const cfIp = c.req.header('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  return 'unknown';
}

export function createRateLimiter(options: RateLimitOptions): MiddlewareHandler<AppEnv> {
  const buckets = new Map<string, RateLimitBucket>();

  return async (c, next) => {
    if (c.req.method === 'OPTIONS' || options.skip?.(c)) {
      return next();
    }

    const now = Date.now();
    if (buckets.size > MAX_TRACKED_KEYS) {
      for (const [key, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(key);
      }
      if (buckets.size > MAX_TRACKED_KEYS) {
        buckets.clear();
      }
    }

    const key = `${options.keyPrefix}:${getClientIp(c)}`;
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      const resetAt = now + options.windowMs;
      buckets.set(key, { count: 1, resetAt });
      c.header('X-RateLimit-Limit', String(options.maxRequests));
      c.header('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - 1)));
      return next();
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      c.header('Retry-After', String(retryAfterSeconds));
      c.header('X-RateLimit-Limit', String(options.maxRequests));
      c.header('X-RateLimit-Remaining', '0');
      return c.json(
        {
          success: false,
          message: 'Too many requests. Please wait before trying again.',
          data: null,
        },
        429
      );
    }

    existing.count += 1;
    c.header('X-RateLimit-Limit', String(options.maxRequests));
    c.header('X-RateLimit-Remaining', String(Math.max(0, options.maxRequests - existing.count)));
    return next();
  };
}
