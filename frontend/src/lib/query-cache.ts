import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { api, runWithNetworkRefresh } from '@/lib/api';
import { preloadPrintAssets } from '@/lib/invoice-print';
import { getMe } from '@/services/auth.service';
import { getBranchStockSummary, listBranches } from '@/services/branches.service';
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
 * Refreshes core datasets in the background from the database into both
 * IndexedDB and React Query/localStorage without blocking section navigation.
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
    queryClient.fetchQuery({
      queryKey: ['settings'],
      queryFn: () =>
        runWithNetworkRefresh(async () => {
          const s = await api<{ logoUrl?: string }>('/settings');
          void preloadPrintAssets(s?.logoUrl);
          return s;
        }),
      staleTime: 0,
    }),
    queryClient.fetchQuery({
      queryKey: ['categories'],
      queryFn: () => runWithNetworkRefresh(listCategories),
      staleTime: 0,
    }),
    queryClient.fetchQuery({
      queryKey: ['pos-products', '', ''],
      queryFn: () => runWithNetworkRefresh(() => searchProducts()),
      staleTime: 0,
    }),
    queryClient.fetchQuery({
      queryKey: ['products', '', ''],
      queryFn: () => runWithNetworkRefresh(() => searchProducts()),
      staleTime: 0,
    }),
    queryClient.fetchQuery({
      queryKey: ['invoices', ''],
      queryFn: () => runWithNetworkRefresh(() => listInvoices()),
      staleTime: 0,
    }),
    queryClient.fetchQuery({
      queryKey: ['dashboard'],
      queryFn: () => runWithNetworkRefresh(() => api('/dashboard/stats')),
      staleTime: 0,
    }),
    queryClient.fetchQuery({
      queryKey: ['auth', 'me'],
      queryFn: () => runWithNetworkRefresh(getMe),
      staleTime: 0,
    }),
    queryClient.fetchQuery({
      queryKey: ['customers', ''],
      queryFn: () => runWithNetworkRefresh(() => searchCustomers()),
      staleTime: 0,
    }),
    queryClient.fetchQuery({
      queryKey: ['branches'],
      queryFn: () => runWithNetworkRefresh(listBranches),
      staleTime: 0,
    }),
  ];

  if (role === 'ADMIN') {
    tasks.push(
      queryClient.fetchQuery({
        queryKey: ['branch-stock-summary'],
        queryFn: () => runWithNetworkRefresh(getBranchStockSummary),
        staleTime: 0,
      }),
      queryClient.fetchQuery({
        queryKey: ['customer-directory'],
        queryFn: () => runWithNetworkRefresh(listCustomerDirectory),
        staleTime: 0,
      }),
      queryClient.fetchQuery({
        queryKey: ['stock-history'],
        queryFn: () => runWithNetworkRefresh(() => listStockHistory({ limit: 50 })),
        staleTime: 0,
      }),
      queryClient.fetchQuery({
        queryKey: ['users'],
        queryFn: () => runWithNetworkRefresh(listUsers),
        staleTime: 0,
      }),
      queryClient.fetchQuery({
        queryKey: ['report-inventory'],
        queryFn: () => runWithNetworkRefresh(() => api('/reports/inventory')),
        staleTime: 0,
      })
    );
  }

  preloadInFlight = Promise.allSettled([...tasks, preloadPrintAssets()])
    .then(() => undefined)
    .finally(() => {
      preloadInFlight = null;
    });

  return preloadInFlight;
}
