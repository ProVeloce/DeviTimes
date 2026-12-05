import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import type { Database } from '../db/index.js';
import {
  branches,
  branchStocks,
  products,
  productVariants,
  users,
} from '../db/schema/index.js';
import { newId } from '../utils/id.js';
import { AppError } from '../utils/response.js';

export async function ensureDefaultBranch(db: Database): Promise<string> {
  const existing = await db.select().from(branches).orderBy(asc(branches.createdAt)).limit(1);
  if (existing[0]) {
    return existing[0].id;
  }

  const now = new Date();
  const id = newId();
  await db
    .insert(branches)
    .values({
      id,
      name: 'Main Branch',
      code: 'MAIN',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing({ target: branches.code });

  const [created] = await db
    .select()
    .from(branches)
    .where(eq(branches.code, 'MAIN'))
    .limit(1);
  const branchId = created?.id ?? id;

  await db
    .update(users)
    .set({ branchId, updatedAt: now })
    .where(isNull(users.branchId));

  return branchId;
}

export async function listBranches(db: Database) {
  const allBranches = await db
    .select()
    .from(branches)
    .orderBy(desc(branches.isActive), asc(branches.name));

  const userCounts = await db
    .select({
      branchId: users.branchId,
      count: sql<number>`count(*)::int`,
    })
    .from(users)
    .groupBy(users.branchId);

  const stockSums = await db
    .select({
      branchId: branchStocks.branchId,
      totalUnits: sql<number>`coalesce(sum(${branchStocks.stockQuantity}), 0)::int`,
      itemCount: sql<number>`count(*)::int`,
    })
    .from(branchStocks)
    .groupBy(branchStocks.branchId);

  const [{ totalCatalogUnits }] = await db
    .select({
      totalCatalogUnits: sql<number>`coalesce(sum(${products.stockQuantity}), 0)::int`,
    })
    .from(products)
    .where(eq(products.isActive, true));

  const userCountMap = new Map<string, number>();
  for (const row of userCounts) {
    if (row.branchId) userCountMap.set(row.branchId, Number(row.count) || 0);
  }

  const stockMap = new Map<string, { totalUnits: number; itemCount: number }>();
  let totalAllocatedUnits = 0;
  for (const row of stockSums) {
    const units = Number(row.totalUnits) || 0;
    totalAllocatedUnits += units;
    stockMap.set(row.branchId, {
      totalUnits: units,
      itemCount: Number(row.itemCount) || 0,
    });
  }

  const unallocatedUnits = Math.max(0, (Number(totalCatalogUnits) || 0) - totalAllocatedUnits);
  const mainBranchId =
    allBranches.find((b) => b.code === 'MAIN')?.id ?? allBranches[0]?.id ?? null;

  return allBranches.map((branch) => {
    const stock = stockMap.get(branch.id);
    const branchUnits =
      (stock?.totalUnits ?? 0) + (branch.id === mainBranchId ? unallocatedUnits : 0);
    return {
      ...branch,
      userCount: userCountMap.get(branch.id) ?? 0,
      totalUnits: branchUnits,
      allocatedItems: stock?.itemCount ?? 0,
    };
  });
}

export async function getBranchStockSummary(db: Database) {
  const allBranches = await listBranches(db);
  const activeProducts = await db
    .select()
    .from(products)
    .where(eq(products.isActive, true))
    .orderBy(asc(products.name));

  const allVariants = await db
    .select()
    .from(productVariants)
    .where(eq(productVariants.isActive, true));

  const allBranchStocks = await db.select().from(branchStocks);

  const mainBranchId =
    allBranches.find((b) => b.code === 'MAIN')?.id ?? allBranches[0]?.id ?? null;

  const variantsByProduct = new Map<string, typeof allVariants>();
  for (const v of allVariants) {
    const list = variantsByProduct.get(v.productId) ?? [];
    list.push(v);
    variantsByProduct.set(v.productId, list);
  }

  const stockLookup = new Map<string, Record<string, number>>();
  for (const row of allBranchStocks) {
    const key = `${row.productId}:${row.variantId ?? ''}`;
    const entry = stockLookup.get(key) ?? {};
    entry[row.branchId] = row.stockQuantity;
    stockLookup.set(key, entry);
  }

  const items: Array<{
    productId: string;
    variantId: string | null;
    code: string;
    name: string;
    totalStock: number;
    byBranch: Record<string, number>;
  }> = [];

  for (const p of activeProducts) {
    if (p.hasVariants) {
      for (const v of variantsByProduct.get(p.id) ?? []) {
        const key = `${p.id}:${v.id}`;
        const rawMap = { ...(stockLookup.get(key) ?? {}) };
        const allocated = Object.values(rawMap).reduce((sum, q) => sum + q, 0);
        if (mainBranchId && v.stockQuantity > allocated) {
          rawMap[mainBranchId] = (rawMap[mainBranchId] ?? 0) + (v.stockQuantity - allocated);
        }
        const attrs = [v.color, v.size].filter(Boolean).join(' / ');
        items.push({
          productId: p.id,
          variantId: v.id,
          code: v.sku,
          name: attrs ? `${p.name} (${attrs})` : p.name,
          totalStock: v.stockQuantity,
          byBranch: rawMap,
        });
      }
    } else {
      const key = `${p.id}:`;
      const rawMap = { ...(stockLookup.get(key) ?? {}) };
      const allocated = Object.values(rawMap).reduce((sum, q) => sum + q, 0);
      if (mainBranchId && p.stockQuantity > allocated) {
        rawMap[mainBranchId] = (rawMap[mainBranchId] ?? 0) + (p.stockQuantity - allocated);
      }
      items.push({
        productId: p.id,
        variantId: null,
        code: p.code,
        name: p.name,
        totalStock: p.stockQuantity,
        byBranch: rawMap,
      });
    }
  }

  const totalStock = items.reduce((sum, item) => sum + item.totalStock, 0);
  return {
    branches: allBranches,
    totalStock,
    items,
  };
}

export async function createBranch(
  db: Database,
  data: {
    name: string;
    code: string;
    address?: string;
    phone?: string;
    isActive?: boolean;
  }
) {
  const code = data.code.trim().toUpperCase();
  const [existing] = await db
    .select({ id: branches.id })
    .from(branches)
    .where(sql`upper(${branches.code}) = ${code}`)
    .limit(1);
  if (existing) throw new AppError('Branch code already exists', 409);

  const now = new Date();
  const id = newId();
  await db.insert(branches).values({
    id,
    name: data.name.trim(),
    code,
    address: data.address?.trim() || null,
    phone: data.phone?.trim() || null,
    isActive: data.isActive ?? true,
    createdAt: now,
    updatedAt: now,
  });

  const [created] = await db.select().from(branches).where(eq(branches.id, id)).limit(1);
  return { ...created, userCount: 0, totalUnits: 0, allocatedItems: 0 };
}

export async function updateBranch(
  db: Database,
  id: string,
  data: {
    name: string;
    code: string;
    address?: string;
    phone?: string;
    isActive: boolean;
  }
) {
  const [existing] = await db.select().from(branches).where(eq(branches.id, id)).limit(1);
  if (!existing) throw new AppError('Branch not found', 404);

  const code = data.code.trim().toUpperCase();
  const [duplicate] = await db
    .select({ id: branches.id })
    .from(branches)
    .where(and(sql`upper(${branches.code}) = ${code}`, ne(branches.id, id)))
    .limit(1);
  if (duplicate) throw new AppError('Branch code already exists', 409);

  if (existing.isActive && !data.isActive) {
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(branches)
      .where(eq(branches.isActive, true));
    if (count <= 1) {
      throw new AppError('The last active branch cannot be deactivated', 409);
    }
  }

  await db
    .update(branches)
    .set({
      name: data.name.trim(),
      code,
      address: data.address?.trim() || null,
      phone: data.phone?.trim() || null,
      isActive: data.isActive,
      updatedAt: new Date(),
    })
    .where(eq(branches.id, id));

  const [updated] = await db.select().from(branches).where(eq(branches.id, id)).limit(1);
  return updated;
}

export async function deleteBranch(db: Database, id: string) {
  const [existing] = await db.select().from(branches).where(eq(branches.id, id)).limit(1);
  if (!existing) throw new AppError('Branch not found', 404);

  const [{ totalCount }] = await db
    .select({ totalCount: sql<number>`count(*)::int` })
    .from(branches);
  if (totalCount <= 1) {
    throw new AppError('At least one branch is required and cannot be deleted', 409);
  }

  const [{ activeCount }] = await db
    .select({ activeCount: sql<number>`count(*)::int` })
    .from(branches)
    .where(eq(branches.isActive, true));
  if (existing.isActive && activeCount <= 1) {
    throw new AppError('The last active branch cannot be deleted', 409);
  }

  const [{ assignedUsers }] = await db
    .select({ assignedUsers: sql<number>`count(*)::int` })
    .from(users)
    .where(eq(users.branchId, id));
  if (assignedUsers > 0) {
    await db
      .update(branches)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(branches.id, id));
    return { id, deleted: false };
  }

  await db.delete(branches).where(eq(branches.id, id));
  return { id, deleted: true };
}
