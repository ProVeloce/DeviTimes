import { api, ApiError } from '@/lib/api';
import {
  getPendingMutations,
  queueMutation,
  readCachedResponse,
  removeMutation,
  syncPendingMutations,
  updateCachedInvoiceLists,
  writeCachedResponse,
} from '@/lib/offline-sync';
import { calcLineTotal } from '@/lib/pos-calculations';
import { searchProducts } from '@/services/products.service';
import { useAuthStore } from '@/store/auth.store';
import type { CreateInvoicePayload } from '@/lib/invoice-payload';
import { generateClientInvoiceNumber } from '@/lib/invoice-payload';
import type { Invoice, Product } from '@/types';

export function buildLocalInvoice(
  payload: CreateInvoicePayload,
  mutationId: string,
  createdAt = new Date().toISOString()
): Invoice {
  const requestId = payload.clientRequestId ?? crypto.randomUUID();
  const invoiceNumber = payload.invoiceNumber ?? generateClientInvoiceNumber(new Date(createdAt));
  const items = payload.items.map((item) => {
    const totals = calcLineTotal(item.quantity, item.unitPrice, item.discount, item.gstPercent);
    return { ...item, ...totals };
  });
  const subtotal = items.reduce((sum, item) => sum + item.lineSubtotal, 0);
  const gstAmount = items.reduce((sum, item) => sum + item.gstAmount, 0);
  const discount = Number(payload.discount) || 0;
  return {
    id: `offline-${mutationId}`,
    clientRequestId: requestId,
    invoiceNumber,
    subtotal,
    discount,
    gstAmount,
    grandTotal: Math.round((subtotal + gstAmount - discount) * 100) / 100,
    status: 'SYNC_PENDING',
    createdAt,
    customer: payload.customerName
      ? { name: payload.customerName, phone: payload.customerPhone }
      : null,
    payments: payload.payments,
    items,
  };
}

export async function createInvoice(
  payload: CreateInvoicePayload,
  options?: { catalogProducts?: Product[]; localInvoice?: Invoice }
) {
  const requestId = payload.clientRequestId ?? crypto.randomUUID();
  const createdAt =
    payload.createdAt ?? options?.localInvoice?.createdAt ?? new Date().toISOString();
  const invoiceNumber =
    payload.invoiceNumber ?? options?.localInvoice?.invoiceNumber ?? generateClientInvoiceNumber(new Date(createdAt));
  const requestPayload = { ...payload, clientRequestId: requestId, invoiceNumber, createdAt };

  // Validate against in-memory or local cached catalogue first so saving is instant
  let catalog: { data: Product[] } | null = options?.catalogProducts
    ? { data: options.catalogProducts }
    : await readCachedResponse<{ data: Product[] }>('/products');
  if (!catalog) {
    try {
      catalog = await searchProducts();
    } catch (catalogError) {
      if (catalogError instanceof TypeError) {
        throw new ApiError(
          'The offline product catalogue is unavailable. Reconnect and load products before creating a bill.',
          503
        );
      }
      throw catalogError;
    }
  }
  if (!catalog) {
    throw new ApiError('The product catalogue is unavailable.', 503);
  }

  for (const item of requestPayload.items) {
    if (!item.productId) continue;
    const product = catalog.data.find((entry) => entry.id === item.productId);
    const variant = item.variantId
      ? product?.variants?.find((entry) => entry.id === item.variantId)
      : undefined;
    const available = variant?.stockQuantity ?? product?.stockQuantity;
    if (available === undefined) {
      throw new ApiError(
        `Cannot verify stock for ${item.itemName}. Refresh the catalogue while online before selling it.`,
        409
      );
    }
    if (available < item.quantity) {
      throw new ApiError(
        `Insufficient stock for ${item.itemName}. Available: ${available}.`,
        409
      );
    }
  }

  // Save locally first (IndexedDB mutation queue + cached invoice list)
  const queued = await queueMutation('POST', '/invoices', requestPayload, { deferSync: true });
  const offlineInvoice: Invoice = options?.localInvoice
    ? { ...options.localInvoice, id: `offline-${queued.id}`, clientRequestId: requestId, createdAt }
    : buildLocalInvoice(requestPayload, queued.id, createdAt);

  const cached = await readCachedResponse<{ data: Invoice[]; total: number }>('/invoices?');
  const existing = cached?.data ?? [];
  await writeCachedResponse('/invoices?', {
    data: [offlineInvoice, ...existing],
    total: (cached?.total ?? existing.length) + 1,
  });

  // Sync to the database immediately in the background when online
  if (navigator.onLine) {
    void syncPendingMutations();
  }

  return offlineInvoice;
}

export async function listInvoices(params?: { page?: number; search?: string }) {
  const q = new URLSearchParams();
  if (params?.page) q.set('page', String(params.page));
  if (params?.search) q.set('search', params.search);

  let result: { data: Invoice[]; total: number };
  try {
    result = await api<{ data: Invoice[]; total: number }>(`/invoices?${q}`);
  } catch (error) {
    if (navigator.onLine && !(error instanceof TypeError)) throw error;
    const cached = await readCachedResponse<{ data: Invoice[]; total: number }>('/invoices?');
    if (!cached) return { data: [], total: 0 };
    const term = params?.search?.trim().toLowerCase() ?? '';
    const filtered = term
      ? cached.data.filter(
          (inv) =>
            inv.invoiceNumber.toLowerCase().includes(term) ||
            (inv.customer?.name ?? '').toLowerCase().includes(term) ||
            (inv.customer?.phone ?? '').toLowerCase().includes(term)
        )
      : cached.data;
    return { data: filtered, total: filtered.length };
  }

  if (!params?.page || params.page === 1) {
    const userId = useAuthStore.getState().user?.id;
    const pending = (await getPendingMutations()).filter(
      (m) => m.path === '/invoices' && m.userId === userId
    );
    if (pending.length > 0) {
      const existingClientIds = new Set(
        result.data.map((inv) => inv.clientRequestId).filter(Boolean)
      );
      const cached = await readCachedResponse<{ data: Invoice[]; total: number }>('/invoices?');
      const pendingLocalInvoices = (cached?.data ?? []).filter(
        (inv) =>
          inv.status === 'SYNC_PENDING' &&
          (!inv.clientRequestId || !existingClientIds.has(inv.clientRequestId))
      );
      const filteredPending = params?.search
        ? pendingLocalInvoices.filter((inv) =>
            inv.invoiceNumber.toLowerCase().includes(params.search!.trim().toLowerCase())
          )
        : pendingLocalInvoices;
      if (filteredPending.length > 0) {
        return {
          data: [...filteredPending, ...result.data],
          total: result.total + filteredPending.length,
        };
      }
    }
  }

  return result;
}

export async function getInvoice(id: string) {
  return api<Invoice>(`/invoices/${id}`);
}

export async function cancelInvoice(invoice: Invoice) {
  if (invoice.id.startsWith('offline-')) {
    const mutationId = invoice.id.slice('offline-'.length);
    const pending = (await getPendingMutations()).find(
      (mutation) =>
        mutation.id === mutationId &&
        mutation.path === '/invoices' &&
        mutation.userId === useAuthStore.getState().user?.id
    );
    if (!pending) throw new ApiError('This offline bill is no longer waiting to sync.', 404);
    await removeMutation(pending.id);
    await updateCachedInvoiceLists(invoice.id, { remove: true });
    return { pending: false, removedLocally: true };
  }

  const path = `/invoices/${encodeURIComponent(invoice.id)}/cancel`;
  try {
    await api(path, { method: 'POST' });
    await updateCachedInvoiceLists(invoice.id, { status: 'CANCELLED' });
    return { pending: false, removedLocally: false };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;

    await queueMutation('POST', path, { invoice: { id: invoice.id, items: invoice.items } });
    await updateCachedInvoiceLists(invoice.id, { status: 'CANCELLED' });
    return { pending: true, removedLocally: false };
  }
}

export function downloadInvoiceHtml(filename: string, html: string) {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function formatApiValidationError(details: unknown): string {
  if (!details || typeof details !== 'object') return 'Request failed';
  const fieldErrors = (details as { fieldErrors?: Record<string, string[]> }).fieldErrors;
  if (!fieldErrors) return 'Validation failed';
  const parts = Object.entries(fieldErrors).flatMap(([key, msgs]) =>
    (msgs ?? []).map((m) => `${key}: ${m}`)
  );
  return parts.length ? parts.join('; ') : 'Validation failed';
}
