import { Hono } from 'hono';
import app from './app.js';
import { errorHandler } from './middleware/error.js';
import { readRuntimeEnv } from './runtime-env.js';
import type { AppEnv } from './types/env.js';

const env = readRuntimeEnv();
const vercelApp = new Hono<AppEnv>();

vercelApp.all('*', async (c) => {
  return app.fetch(c.req.raw, env);
});

vercelApp.onError(errorHandler);

export default vercelApp;
