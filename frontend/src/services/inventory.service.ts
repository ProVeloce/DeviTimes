import { api, ApiError } from '@/lib/api';
import { queueMutation, readCachedResponse, writeCachedResponse } from '@/lib/offline-sync';
import type { Customer, Product, ProductVariant } from '@/types';

export type StockAdjustType = 'ADJUSTMENT' | 'PURCHASE' | 'RETURN';

export interface StockAdjustPayload {
  clientRequestId?: string;
  productId?: string;
  variantId?: string;
  quantity: number;
  type: StockAdjustType;
  notes?: string;
  productMeta?: {
    productId: string;
    name: string;
    code: string;
    sku?: string;
    color?: string;
    size?: string;
    currentStock: number;
  };
}

export interface StockHistoryEntry {
  id: string;
  productId?: string | null;
  variantId?: string | null;
  type: string;
  quantity: number;
  previousQty: number;
  newQty: number;
  reference?: string;
  notes?: string;
  createdAt: string;
  product?: { name: string; code: string };
  variant?: { sku: string; color?: string; size?: string };
}

export interface StockHistoryDetail {
  adjustment: {
    id: string;
    type: string;
    quantity: number;
    previousQty: number;
    newQty: number;
    reference: string | null;
    notes: string | null;
    createdAt: string;
    adjustedBy: { id: string; name: string; email?: string; role?: string } | null;
  };
  product: (Product & { categoryName?: string | null }) | null;
  variant: ProductVariant | null;
  customer: Customer | null;
  purchase: {
    id: string;
    invoiceNumber: string;
    status: string;
    subtotal: number;
    discount: number;
    gstAmount: number;
    grandTotal: number;
    notes: string | null;
    createdAt: string;
    billedBy: { id: string; name: string } | null;
    items: Array<{
      id?: string;
      itemCode: string;
      itemName: string;
      quantity: number;
      unitPrice: number;
      discount: number;
      gstPercent: number;
      lineTotal: number;
    }>;
    payments: Array<{ mode: string; amount: number }>;
  } | null;
}

export async function adjustStock(
  payload: StockAdjustPayload
): Promise<{ newQty: number; pending?: true; historyEntry?: StockHistoryEntry }> {
  const { productMeta, ...apiPayload } = payload;
  const requestPayload = {
    ...apiPayload,
    clientRequestId: apiPayload.clientRequestId ?? crypto.randomUUID(),
  };
  try {
    return await api<{ newQty: number }>('/inventory/adjust', {
      method: 'POST',
      body: JSON.stringify(requestPayload),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      const targetProductId = requestPayload.productId ?? productMeta?.productId;
      const cachedCatalog =
        (await readCachedResponse<{ data: Product[] }>('/products?limit=100')) ??
        (await readCachedResponse<{ data: Product[] }>('/products'));
      const matchedProduct = targetProductId
        ? cachedCatalog?.data.find((p) => p.id === targetProductId)
        : undefined;
      const matchedVariant =
        requestPayload.variantId && matchedProduct?.variants
          ? matchedProduct.variants.find((v) => v.id === requestPayload.variantId)
          : undefined;

      const previousQty =
        matchedVariant?.stockQuantity ??
        matchedProduct?.stockQuantity ??
        productMeta?.currentStock ??
        0;
      const newQty = previousQty + requestPayload.quantity;
      if (newQty < 0) {
        throw new ApiError(
          `Insufficient stock. Available: ${previousQty}.`,
          400
        );
      }

      const mutation = await queueMutation('POST', '/inventory/adjust', requestPayload);

      // Update cached product stock so Products/POS/Inventory reflect the new balance offline
      if (cachedCatalog?.data && targetProductId) {
        const updatedProducts = cachedCatalog.data.map((p) => {
          if (p.id !== targetProductId) return p;
          if (requestPayload.variantId && p.variants) {
            return {
              ...p,
              variants: p.variants.map((v) =>
                v.id === requestPayload.variantId ? { ...v, stockQuantity: newQty } : v
              ),
            };
          }
          return { ...p, stockQuantity: newQty };
        });
        await Promise.all([
          writeCachedResponse('/products?limit=100', { ...cachedCatalog, data: updatedProducts }),
          writeCachedResponse('/products', { ...cachedCatalog, data: updatedProducts }),
        ]);
      }

      const historyEntry: StockHistoryEntry = {
        id: `offline-${mutation.id}`,
        productId: targetProductId ?? null,
        variantId: requestPayload.variantId ?? null,
        type: requestPayload.type,
        quantity: requestPayload.quantity,
        previousQty,
        newQty,
        notes: requestPayload.notes,
        createdAt: mutation.createdAt,
        product:
          matchedProduct || productMeta
            ? {
                name: matchedProduct?.name ?? productMeta!.name,
                code: matchedProduct?.code ?? productMeta!.code,
              }
            : undefined,
        variant:
          matchedVariant || productMeta?.sku
            ? {
                sku: matchedVariant?.sku ?? productMeta?.sku ?? '',
                color: matchedVariant?.color ?? productMeta?.color,
                size: matchedVariant?.size ?? productMeta?.size,
              }
            : undefined,
      };

      for (const cachePath of ['/inventory/history?limit=50', '/inventory/history?']) {
        const cachedHistory = await readCachedResponse<{ data: StockHistoryEntry[]; total: number }>(
          cachePath
        );
        const existing = cachedHistory?.data ?? [];
        await writeCachedResponse(cachePath, {
          data: [historyEntry, ...existing],
          total: (cachedHistory?.total ?? existing.length) + 1,
        });
      }

      return { newQty, pending: true, historyEntry };
    }
    throw error;
  }
}

export async function listStockHistory(params?: { page?: number; limit?: number }) {
  const q = new URLSearchParams();
  if (params?.page) q.set('page', String(params.page));
  if (params?.limit) q.set('limit', String(params.limit));
  return api<{
    data: StockHistoryEntry[];
    total: number;
  }>(`/inventory/history?${q}`);
}

async function buildOfflineHistoryDetail(entry: StockHistoryEntry): Promise<StockHistoryDetail> {
  const cachedCatalog =
    (await readCachedResponse<{ data: Product[] }>('/products?limit=100')) ??
    (await readCachedResponse<{ data: Product[] }>('/products'));
  const product =
    (entry.productId
      ? cachedCatalog?.data.find((p) => p.id === entry.productId)
      : undefined) ??
    (entry.product?.code
      ? cachedCatalog?.data.find((p) => p.code === entry.product?.code)
      : undefined) ??
    null;
  const variant =
    (entry.variantId
      ? product?.variants?.find((v) => v.id === entry.variantId)
      : undefined) ??
    (entry.variant?.sku
      ? product?.variants?.find((v) => v.sku === entry.variant?.sku)
      : undefined) ??
    null;

  return {
    adjustment: {
      id: entry.id,
      type: entry.type,
      quantity: entry.quantity,
      previousQty: entry.previousQty,
      newQty: entry.newQty,
      reference: entry.reference ?? null,
      notes: entry.notes ?? null,
      createdAt: entry.createdAt,
      adjustedBy: null,
    },
    product: product ? { ...product, categoryName: product.category?.name ?? null } : null,
    variant,
    customer: null,
    purchase: null,
  };
}

export async function getStockHistoryDetail(entry: StockHistoryEntry): Promise<StockHistoryDetail> {
  if (entry.id.startsWith('offline-')) {
    return buildOfflineHistoryDetail(entry);
  }
  try {
    return await api<StockHistoryDetail>(`/inventory/history/${encodeURIComponent(entry.id)}`);
  } catch (error) {
    if (navigator.onLine && !(error instanceof TypeError)) throw error;
    return buildOfflineHistoryDetail(entry);
  }
}
