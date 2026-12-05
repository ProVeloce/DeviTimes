import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { getMe } from '@/services/auth.service';
import { listCategories } from '@/services/categories.service';
import { listCustomerDirectory, searchCustomers } from '@/services/customers.service';
import { listStockHistory } from '@/services/inventory.service';
import { listInvoices } from '@/services/invoices.service';
import { searchProducts } from '@/services/products.service';
import { listUsers } from '@/services/users.service';

const QUERY_CACHE_PREFIX = 'devi-query-cache:';

interface PersistedQueryEntry {
  queryKey: QueryKey;
  data: unknown;
  dataUpdatedAt: number;
}

function cacheStorageKey(userId: string): string {
  return `${QUERY_CACHE_PREFIX}${userId}`;
}

function isSerializableData(data: unknown): boolean {
  if (data === undefined) return false;
  if (typeof Blob !== 'undefined' && data instanceof Blob) return false;
  return true;
}

/**
 * Synchronously hydrates React Query from localStorage so cached data renders
 * immediately on load before background revalidation completes.
 */
export function hydrateQueryCache(queryClient: QueryClient, userId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(cacheStorageKey(userId));
    if (!raw) return;
    const entries = JSON.parse(raw) as PersistedQueryEntry[];
    if (!Array.isArray(entries)) return;

    for (const entry of entries) {
      if (!Array.isArray(entry?.queryKey) || entry.data === undefined) continue;
      queryClient.setQueryData(entry.queryKey, entry.data, {
        updatedAt: typeof entry.dataUpdatedAt === 'number' ? entry.dataUpdatedAt : Date.now(),
      });
    }
  } catch (error) {
    console.warn('[query-cache] failed to hydrate cached queries', error);
  }
}

export function persistQueryCache(queryClient: QueryClient, userId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const entries: PersistedQueryEntry[] = [];
    for (const query of queryClient.getQueryCache().getAll()) {
      if (query.state.status !== 'success' || !isSerializableData(query.state.data)) continue;
      entries.push({
        queryKey: query.queryKey,
        data: query.state.data,
        dataUpdatedAt: query.state.dataUpdatedAt,
      });
    }
    window.localStorage.setItem(cacheStorageKey(userId), JSON.stringify(entries));
  } catch (error) {
    console.warn('[query-cache] failed to persist queries to localStorage', error);
  }
}

export function subscribeQueryCachePersistence(
  queryClient: QueryClient,
  getUserId: () => string | undefined
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const schedulePersist = () => {
    const userId = getUserId();
    if (!userId) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const currentUserId = getUserId();
      if (currentUserId) persistQueryCache(queryClient, currentUserId);
    }, 300);
  };

  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' || event.type === 'added' || event.type === 'removed') {
      schedulePersist();
    }
  });

  return () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
  };
}

let preloadInFlight: Promise<void> | null = null;

/**
 * Preloads core datasets into both IndexedDB and React Query/localStorage
 * whenever the browser is online so all views work smoothly offline.
 */
export function preloadAllAppData(
  queryClient: QueryClient,
  role?: 'ADMIN' | 'CASHIER'
): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return Promise.resolve();
  }
  if (preloadInFlight) return preloadInFlight;

  const tasks: Array<Promise<unknown>> = [
    queryClient.prefetchQuery({
      queryKey: ['settings'],
      queryFn: () => api('/settings'),
      staleTime: 30_000,
    }),
    queryClient.prefetchQuery({
      queryKey: ['categories'],
      queryFn: listCategories,
      staleTime: 30_000,
    }),
    queryClient.prefetchQuery({
      queryKey: ['pos-products', '', ''],
      queryFn: () => searchProducts(),
      staleTime: 30_000,
    }),
    queryClient.prefetchQuery({
      queryKey: ['products', '', ''],
      queryFn: () => searchProducts(),
      staleTime: 30_000,
    }),
    queryClient.prefetchQuery({
      queryKey: ['invoices', ''],
      queryFn: () => listInvoices(),
      staleTime: 30_000,
    }),
    queryClient.prefetchQuery({
      queryKey: ['dashboard'],
      queryFn: () => api('/dashboard/stats'),
      staleTime: 30_000,
    }),
    queryClient.prefetchQuery({
      queryKey: ['auth', 'me'],
      queryFn: getMe,
      staleTime: 30_000,
    }),
    queryClient.prefetchQuery({
      queryKey: ['customers', ''],
      queryFn: () => searchCustomers(),
      staleTime: 30_000,
    }),
  ];

  if (role === 'ADMIN') {
    tasks.push(
      queryClient.prefetchQuery({
        queryKey: ['customer-directory'],
        queryFn: listCustomerDirectory,
        staleTime: 30_000,
      }),
      queryClient.prefetchQuery({
        queryKey: ['stock-history'],
        queryFn: () => listStockHistory({ limit: 50 }),
        staleTime: 30_000,
      }),
      queryClient.prefetchQuery({
        queryKey: ['users'],
        queryFn: listUsers,
        staleTime: 30_000,
      }),
      queryClient.prefetchQuery({
        queryKey: ['report-inventory'],
        queryFn: () => api('/reports/inventory'),
        staleTime: 30_000,
      })
    );
  }

  preloadInFlight = Promise.allSettled(tasks)
    .then(() => undefined)
    .finally(() => {
      preloadInFlight = null;
    });

  return preloadInFlight;
}
