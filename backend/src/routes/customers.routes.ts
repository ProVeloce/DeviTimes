import { Hono } from 'hono';
import { z } from 'zod';
import { desc, eq, ilike, or, sql } from 'drizzle-orm';
import type { AppEnv } from '../types/env.js';
import { createDb } from '../db/index.js';
import { customers, invoiceItems, invoices, payments, users } from '../db/schema/index.js';
import { adminOnly, authMiddleware } from '../middleware/auth.js';
import { newId } from '../utils/id.js';
import { fail, ok } from '../utils/response.js';

const customerRoutes = new Hono<AppEnv>();

customerRoutes.use('*', authMiddleware);

const customerSchema = z.object({
  name: z.string().min(1),
  phone: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  address: z.string().optional(),
  gstin: z.string().optional(),
});

customerRoutes.get('/', async (c) => {
  const search = c.req.query('search')?.trim();
  const db = createDb(c.env.DATABASE_URL);
  const rows = search
    ? await db
        .select()
        .from(customers)
        .where(
          or(
            ilike(customers.name, `%${search}%`),
            ilike(customers.phone, `%${search}%`),
            ilike(customers.email, `%${search}%`)
          )
        )
        .orderBy(desc(customers.updatedAt))
        .limit(50)
    : await db.select().from(customers).orderBy(desc(customers.updatedAt)).limit(200);
  return ok(c, rows);
});

customerRoutes.get('/directory', adminOnly, async (c) => {
  const db = createDb(c.env.DATABASE_URL);
  const allCustomers = await db
    .select()
    .from(customers)
    .orderBy(desc(customers.updatedAt));

  const invoiceStats = await db
    .select({
      customerId: invoices.customerId,
      orderCount: sql<number>`count(*)::int`,
      totalSpent: sql<number>`coalesce(sum(${invoices.grandTotal}), 0)::float8`,
      lastPurchaseAt: sql<Date | null>`max(${invoices.createdAt})`,
    })
    .from(invoices)
    .where(eq(invoices.status, 'COMPLETED'))
    .groupBy(invoices.customerId);

  const statsMap = new Map<
    string,
    { orderCount: number; totalSpent: number; lastPurchaseAt: string | null }
  >();
  for (const row of invoiceStats) {
    if (!row.customerId) continue;
    statsMap.set(row.customerId, {
      orderCount: Number(row.orderCount) || 0,
      totalSpent: Math.round((Number(row.totalSpent) || 0) * 100) / 100,
      lastPurchaseAt: row.lastPurchaseAt ? new Date(row.lastPurchaseAt).toISOString() : null,
    });
  }

  const directory = allCustomers.map((customer) => {
    const stats = statsMap.get(customer.id);
    return {
      ...customer,
      orderCount: stats?.orderCount ?? 0,
      totalSpent: stats?.totalSpent ?? 0,
      lastPurchaseAt: stats?.lastPurchaseAt ?? null,
    };
  });

  return ok(c, directory);
});

customerRoutes.get('/:id/purchases', adminOnly, async (c) => {
  const id = c.req.param('id');
  const db = createDb(c.env.DATABASE_URL);
  const [customer] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
  if (!customer) {
    return fail(c, 'Customer not found', 404);
  }

  const customerInvoices = await db
    .select()
    .from(invoices)
    .where(eq(invoices.customerId, id))
    .orderBy(desc(invoices.createdAt));

  const purchases = await Promise.all(
    customerInvoices.map(async (inv) => {
      const [items, paymentRows, [billedBy]] = await Promise.all([
        db.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, inv.id)),
        db.select().from(payments).where(eq(payments.invoiceId, inv.id)),
        db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(eq(users.id, inv.userId))
          .limit(1),
      ]);
      return {
        ...inv,
        customer,
        user: billedBy ?? null,
        items,
        payments: paymentRows,
      };
    })
  );

  return ok(c, { customer, purchases });
});

customerRoutes.post('/', async (c) => {
  const body = customerSchema.parse(await c.req.json());
  const db = createDb(c.env.DATABASE_URL);
  const now = new Date();
  const id = newId();
  await db.insert(customers).values({
    id,
    name: body.name.trim(),
    phone: body.phone?.trim() || undefined,
    email: body.email?.trim() || undefined,
    address: body.address?.trim() || undefined,
    gstin: body.gstin?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  });
  const [row] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
  return ok(c, row, 'Customer created', 201);
});

customerRoutes.put('/:id', adminOnly, async (c) => {
  const id = c.req.param('id');
  const body = customerSchema.parse(await c.req.json());
  const db = createDb(c.env.DATABASE_URL);
  const [existing] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
  if (!existing) {
    return fail(c, 'Customer not found', 404);
  }
  await db
    .update(customers)
    .set({
      name: body.name.trim(),
      phone: body.phone?.trim() || null,
      email: body.email?.trim() || null,
      address: body.address?.trim() || null,
      gstin: body.gstin?.trim() || null,
      updatedAt: new Date(),
    })
    .where(eq(customers.id, id));
  const [updated] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
  return ok(c, updated, 'Customer updated');
});

export default customerRoutes;
