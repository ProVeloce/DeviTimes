import { api, isNetworkRefreshActive } from '@/lib/api';
import {
  getPendingMutations,
  queueMutation,
  readCachedResponse,
  writeCachedResponse,
} from '@/lib/offline-sync';
import { useAuthStore } from '@/store/auth.store';
import type { Product, ProductVariant } from '@/types';

interface ProductWriteData {
  id?: string;
  serialNo?: string | null;
  code?: string;
  name?: string;
  description?: string;
  categoryId?: string | null;
  brand?: string;
  purchasePrice?: number;
  sellingPrice?: number;
  stockQuantity?: number;
  barcode?: string | null;
  gstPercent?: number;
  supplierId?: string | null;
  hasVariants?: boolean;
}

interface CachedInvoiceForStock {
  id: string;
  items?: Array<{ productId?: string | null; variantId?: string | null; quantity: number }>;
}

function matchesProductSearch(product: Product, term: string): boolean {
  if (
    [product.name, product.code, product.serialNo, product.barcode, product.brand].some((value) =>
      value?.toLocaleLowerCase().includes(term)
    )
  ) {
    return true;
  }
  return Boolean(
    product.variants?.some((v) =>
      [v.sku, v.barcode, v.color, v.size].some((value) =>
        value?.toLocaleLowerCase().includes(term)
      )
    )
  );
}

async function fetchAllProductsFromServer(): Promise<{ data: Product[]; total: number }> {
  const all: Product[] = [];
  let page = 1;
  const limit = 200;
  let total = 0;

  while (true) {
    const res = await api<{ data: Product[]; total?: number }>(
      `/products?page=${page}&limit=${limit}`
    );
    all.push(...res.data);
    total = res.total ?? all.length;
    if (res.data.length < limit || all.length >= total) break;
    page += 1;
  }

  const payload = { data: all, total };
  await Promise.all([
    writeCachedResponse('/products?limit=100', payload),
    writeCachedResponse('/products', payload),
  ]);
  return payload;
}

export async function searchProducts(search?: string, categoryId?: string) {
  const term = search?.trim().toLocaleLowerCase() ?? '';
  let result: { data: Product[] } | null = null;

  if (!isNetworkRefreshActive()) {
    result =
      (await readCachedResponse<{ data: Product[] }>('/products?limit=100').catch(() => null)) ??
      (await readCachedResponse<{ data: Product[] }>('/products').catch(() => null));
  }

  if (!result) {
    if (navigator.onLine && !term && !categoryId) {
      result = await fetchAllProductsFromServer();
    } else if (navigator.onLine) {
      try {
        result = await fetchAllProductsFromServer();
      } catch (error) {
        if (navigator.onLine && !(error instanceof TypeError)) throw error;
        result =
          (await readCachedResponse<{ data: Product[] }>('/products?limit=100')) ??
          (await readCachedResponse<{ data: Product[] }>('/products')) ?? { data: [] };
      }
    } else {
      result = { data: [] };
    }
  }

  if (term || categoryId) {
    result = {
      data: result.data.filter((product) => {
        const matchesSearch = !term || matchesProductSearch(product, term);
        return matchesSearch && (!categoryId || product.categoryId === categoryId);
      }),
    };
  }

  const products = new Map(result.data.map((product) => [product.id, product]));
  const currentUserId = useAuthStore.getState().user?.id;
  const pendingMutations = (await getPendingMutations()).filter((item) => item.userId === currentUserId);
  const cachedInvoices = pendingMutations.some((item) => item.path.endsWith('/cancel'))
    ? await readCachedResponse<{ data: CachedInvoiceForStock[] }>('/invoices?')
    : null;
  for (const mutation of pendingMutations) {
    if (mutation.path === '/products' && mutation.method === 'POST') {
      const body = mutation.body as ProductWriteData;
      if (!body.id || !body.code || !body.name) continue;
      const product: Product = {
        id: body.id,
        serialNo: body.serialNo,
        code: body.code,
        name: body.name,
        description: body.description,
        categoryId: body.categoryId || undefined,
        brand: body.brand,
        purchasePrice: body.purchasePrice ?? 0,
        sellingPrice: body.sellingPrice ?? 0,
        stockQuantity: body.stockQuantity ?? 0,
        barcode: body.barcode ?? undefined,
        gstPercent: body.gstPercent ?? 5,
        hasVariants: body.hasVariants ?? false,
        syncStatus: 'pending',
      };
      if (mutation.userId === null || product.hasVariants) continue;
      products.set(product.id, product);
    } else if (mutation.method === 'PUT' && mutation.path.startsWith('/products/')) {
      const id = mutation.path.slice('/products/'.length);
      const existing = products.get(id);
      if (existing) {
        const body = mutation.body as Partial<ProductWriteData>;
        products.set(id, {
          ...existing,
          ...body,
          categoryId: body.categoryId === null ? undefined : body.categoryId ?? existing.categoryId,
          barcode: body.barcode === null ? undefined : body.barcode ?? existing.barcode,
          syncStatus: 'pending',
        });
      }
    } else if (mutation.method === 'POST' && mutation.path === '/inventory/adjust') {
      const adjustment = mutation.body as { productId?: string; variantId?: string; quantity: number };
      if (adjustment.productId) {
        const existing = products.get(adjustment.productId);
        if (existing) products.set(existing.id, {
          ...existing,
          stockQuantity: existing.stockQuantity + adjustment.quantity,
          syncStatus: 'pending',
        });
      } else if (adjustment.variantId) {
        for (const [id, existing] of products) {
          const variants = existing.variants?.map((variant) =>
            variant.id === adjustment.variantId
              ? { ...variant, stockQuantity: variant.stockQuantity + adjustment.quantity }
              : variant
          );
          if (variants?.some((variant) => variant.id === adjustment.variantId)) {
            products.set(id, { ...existing, variants, syncStatus: 'pending' });
          }
        }
      }
    } else if (mutation.method === 'POST' && mutation.path === '/invoices') {
      const body = mutation.body as { items?: Array<{ productId?: string; variantId?: string; quantity: number }> };
      for (const item of body.items ?? []) {
        if (item.productId && !item.variantId) {
          const existing = products.get(item.productId);
          if (existing) products.set(existing.id, {
            ...existing,
            stockQuantity: existing.stockQuantity - item.quantity,
            syncStatus: 'pending',
          });
        } else if (item.variantId) {
          for (const [id, existing] of products) {
            const variants = existing.variants?.map((variant) =>
              variant.id === item.variantId
                ? { ...variant, stockQuantity: variant.stockQuantity - item.quantity }
                : variant
            );
            if (variants?.some((variant) => variant.id === item.variantId)) {
              products.set(id, { ...existing, variants, syncStatus: 'pending' });
            }
          }
        }
      }
    } else if (mutation.method === 'POST' && mutation.path.startsWith('/invoices/') && mutation.path.endsWith('/cancel')) {
      const invoiceId = mutation.path.slice('/invoices/'.length, -'/cancel'.length);
      const invoice = cachedInvoices?.data.find((entry) => entry.id === invoiceId);
      const body = mutation.body as { invoice?: CachedInvoiceForStock };
      for (const saleItem of body.invoice?.items ?? invoice?.items ?? []) {
        const quantity = saleItem.quantity ?? 0;
        if (saleItem.productId && !saleItem.variantId) {
          const existing = products.get(saleItem.productId);
          if (existing) products.set(existing.id, {
            ...existing,
            stockQuantity: existing.stockQuantity + quantity,
            syncStatus: 'pending',
          });
        } else if (saleItem.variantId) {
          for (const [id, existing] of products) {
            const variants = existing.variants?.map((variant) =>
              variant.id === saleItem.variantId
                ? { ...variant, stockQuantity: variant.stockQuantity + quantity }
                : variant
            );
            if (variants?.some((variant) => variant.id === saleItem.variantId)) {
              products.set(id, { ...existing, variants, syncStatus: 'pending' });
            }
          }
        }
      }
    } else if (mutation.method === 'DELETE' && mutation.path.startsWith('/products/')) {
      products.delete(mutation.path.slice('/products/'.length));
    }
  }

  return {
    ...result,
    data: [...products.values()].filter((product) => {
      const matchesSearch = !term || matchesProductSearch(product, term);
      return matchesSearch && (!categoryId || product.categoryId === categoryId);
    }),
  };
}

export async function getByBarcode(code: string) {
  const normalized = code.trim();
  const cachedProducts = await searchProducts();
  const cachedProduct = cachedProducts.data.find(
    (item) =>
      item.barcode === normalized ||
      item.code === normalized ||
      item.id === normalized ||
      item.variants?.some((variant) => variant.barcode === normalized || variant.sku === normalized)
  );
  if (cachedProduct) {
    const variant =
      cachedProduct.variants?.find(
        (item) => item.barcode === normalized || item.sku === normalized
      ) ?? null;
    return {
      type: variant ? ('variant' as const) : ('product' as const),
      product: cachedProduct,
      variant,
    };
  }

  return await api<{
    type: 'product' | 'variant';
    product: Product;
    variant: ProductVariant | null;
  }>(`/products/barcode/${encodeURIComponent(normalized)}`);
}

export async function createProduct(data: ProductWriteData & { code: string; name: string }) {
  const body = { ...data, id: data.id ?? crypto.randomUUID() };
  try {
    return await api<Product>('/products', { method: 'POST', body: JSON.stringify(body) });
  } catch (error) {
    if (error instanceof TypeError) {
      await queueMutation('POST', '/products', body);
      const tempProduct: Product = {
        id: body.id,
        code: body.code,
        name: body.name,
        purchasePrice: body.purchasePrice ?? 0,
        sellingPrice: body.sellingPrice ?? 0,
        stockQuantity: body.stockQuantity ?? 0,
        gstPercent: body.gstPercent ?? 5,
        hasVariants: body.hasVariants ?? false,
        syncStatus: 'pending',
      };
      return tempProduct;
    }
    throw error;
  }
}

export async function updateProduct(id: string, data: Partial<ProductWriteData>): Promise<Product | undefined> {
  try {
    return await api<Product>(`/products/${id}`, { method: 'PUT', body: JSON.stringify(data) });
  } catch (error) {
    if (error instanceof TypeError) {
      await queueMutation('PUT', `/products/${id}`, data);
      return undefined;
    }
    throw error;
  }
}

export async function deleteProduct(id: string) {
  try {
    return await api(`/products/${id}`, { method: 'DELETE' });
  } catch (error) {
    if (error instanceof TypeError) {
      await queueMutation('DELETE', `/products/${id}`);
      return undefined;
    }
    throw error;
  }
}
