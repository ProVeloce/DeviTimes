import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../types/env.js';
import { createDb } from '../db/index.js';
import { authMiddleware, adminOnly } from '../middleware/auth.js';
import { getSettings, updateSettings } from '../services/settings.service.js';
import { ok } from '../utils/response.js';

const updateSettingsSchema = z.object({
  shopName: z.string().trim().min(1).max(120).optional(),
  shopTagline: z.string().trim().max(200).optional(),
  address: z.string().trim().max(500).optional(),
  phone: z.string().trim().max(40).optional(),
  email: z.string().trim().email().max(254).or(z.literal('')).optional(),
  gstin: z.string().trim().max(30).optional(),
  logoUrl: z.string().trim().max(500_000).optional(),
  currency: z.string().trim().min(1).max(10).optional(),
  currencySymbol: z.string().trim().min(1).max(10).optional(),
  defaultGstPercent: z.coerce.number().min(0).max(100).optional(),
  invoicePrefix: z.string().trim().min(1).max(16).optional(),
  thermalPrinterName: z.string().trim().max(200).optional(),
  a4PrinterName: z.string().trim().max(200).optional(),
  lowStockThreshold: z.coerce.number().int().min(0).max(100_000).optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  invoiceFooter: z.string().trim().max(500).optional(),
  showLogoOnInvoice: z.boolean().optional(),
});

const settingsRoutes = new Hono<AppEnv>();

settingsRoutes.use('*', authMiddleware);

settingsRoutes.get('/', async (c) => {
  const db = createDb(c.env.DATABASE_URL);
  const data = await getSettings(db);
  return ok(c, data);
});

settingsRoutes.put('/', adminOnly, async (c) => {
  const body = updateSettingsSchema.parse(await c.req.json());
  const db = createDb(c.env.DATABASE_URL);
  const data = await updateSettings(db, body);
  return ok(c, data, 'Settings updated');
});

export default settingsRoutes;
