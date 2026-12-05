import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types/env.js';
import { createDb } from '../db/index.js';
import { adminOnly, authMiddleware } from '../middleware/auth.js';
import * as branchService from '../services/branch.service.js';
import { ok } from '../utils/response.js';

const branchRoutes = new Hono<AppEnv>();

const createBranchSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z
    .string()
    .trim()
    .min(2)
    .max(30)
    .refine((v) => !/\s/.test(v), 'Branch code cannot contain spaces'),
  address: z.string().trim().max(400).optional(),
  phone: z.string().trim().max(40).optional(),
  isActive: z.boolean().optional(),
});

const updateBranchSchema = createBranchSchema.extend({
  isActive: z.boolean(),
});

branchRoutes.use('*', authMiddleware);

branchRoutes.get('/', async (c) => {
  const db = createDb(c.env.DATABASE_URL);
  const data = await branchService.listBranches(db);
  return ok(c, data);
});

branchRoutes.get('/stock-summary', adminOnly, async (c) => {
  const db = createDb(c.env.DATABASE_URL);
  const data = await branchService.getBranchStockSummary(db);
  return ok(c, data);
});

branchRoutes.post('/', adminOnly, async (c) => {
  const body = createBranchSchema.parse(await c.req.json());
  const db = createDb(c.env.DATABASE_URL);
  const branch = await branchService.createBranch(db, body);
  return ok(c, branch, 'Branch created', 201);
});

branchRoutes.put('/:id', adminOnly, async (c) => {
  const body = updateBranchSchema.parse(await c.req.json());
  const db = createDb(c.env.DATABASE_URL);
  const branch = await branchService.updateBranch(db, c.req.param('id'), body);
  return ok(c, branch, 'Branch updated');
});

branchRoutes.delete('/:id', adminOnly, async (c) => {
  const db = createDb(c.env.DATABASE_URL);
  const result = await branchService.deleteBranch(db, c.req.param('id'));
  return ok(
    c,
    result,
    result.deleted ? 'Branch deleted' : 'Branch deactivated because users are assigned'
  );
});

export default branchRoutes;
