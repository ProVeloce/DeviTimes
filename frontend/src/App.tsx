import { useEffect, useMemo, useRef } from 'react';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ProtectedRoute, AdminRoute } from '@/components/auth/ProtectedRoute';
import { AppLayout } from '@/layouts/AppLayout';
import { LoginPage } from '@/pages/LoginPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { PosPage } from '@/pages/PosPage';
import { ProductsPage } from '@/pages/ProductsPage';
import { InventoryPage } from '@/pages/InventoryPage';
import { InvoicesPage } from '@/pages/InvoicesPage';
import { CustomersPage } from '@/pages/CustomersPage';
import { ReportsPage } from '@/pages/ReportsPage';
import { AdministrationPage } from '@/pages/AdministrationPage';
import { ProfilePage } from '@/pages/ProfilePage';
import { SettingsPage } from '@/pages/SettingsPage';
import { Toaster } from '@/components/ui/toast';
import { useAuthStore } from '@/store/auth.store';
import { getPendingMutationCount, syncPendingMutations, useSyncStatus } from '@/lib/offline-sync';
import {
  hydrateQueryCache,
  preloadAllAppData,
  subscribeQueryCachePersistence,
} from '@/lib/query-cache';
import { preloadPrintAssets } from '@/lib/invoice-print';
import { PrinterProvider } from '@/contexts/PrinterContext';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: 'always',
      staleTime: Infinity,
      gcTime: 24 * 60 * 60 * 1000,
      refetchOnMount: false,
      refetchOnWindowFocus: false,
      retry: 1,
    },
    mutations: {
      networkMode: 'always',
    },
  },
});

function AppRoutes() {
  const token = useAuthStore((s) => s.token);

  return (
    <Routes>
      <Route path="/login" element={token ? <Navigate to="/pos" replace /> : <LoginPage />} />
      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="pos" element={<PosPage />} />
        <Route path="products" element={<ProductsPage />} />
        <Route
          path="inventory"
          element={
            <AdminRoute>
              <InventoryPage />
            </AdminRoute>
          }
        />
        <Route path="invoices" element={<InvoicesPage />} />
        <Route
          path="customers"
          element={
            <AdminRoute>
              <CustomersPage />
            </AdminRoute>
          }
        />
        <Route path="profile" element={<ProfilePage />} />
        <Route
          path="reports"
          element={
            <AdminRoute>
              <ReportsPage />
            </AdminRoute>
          }
        />
        <Route
          path="administration"
          element={
            <AdminRoute>
              <AdministrationPage />
            </AdminRoute>
          }
        />
        <Route
          path="users"
          element={
            <AdminRoute>
              <Navigate to="/administration" replace />
            </AdminRoute>
          }
        />
        <Route
          path="settings"
          element={
            <AdminRoute>
              <SettingsPage />
            </AdminRoute>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to={token ? '/pos' : '/login'} replace />} />
    </Routes>
  );
}

export default function App() {
  const userId = useAuthStore((s) => s.user?.id);
  const userRole = useAuthStore((s) => s.user?.role);
  const token = useAuthStore((s) => s.token);
  const pendingCount = useSyncStatus((s) => s.pendingCount);
  const hydratedUserRef = useRef<string | undefined>(undefined);

  useMemo(() => {
    if (hydratedUserRef.current !== userId) {
      queryClient.clear();
      hydratedUserRef.current = userId;
      if (userId) {
        hydrateQueryCache(queryClient, userId);
      }
    }
  }, [userId]);

  useEffect(() => {
    void preloadPrintAssets();
    return subscribeQueryCachePersistence(queryClient, () => useAuthStore.getState().user?.id);
  }, []);

  useEffect(() => {
    const blurNumberInputOnWheel = (event: WheelEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLInputElement &&
        target.type === 'number' &&
        target === document.activeElement
      ) {
        target.blur();
      }
    };

    document.addEventListener('wheel', blurNumberInputOnWheel, {
      capture: true,
      passive: true,
    });
    return () => document.removeEventListener('wheel', blurNumberInputOnWheel, true);
  }, []);

  useEffect(() => {
    void getPendingMutationCount().catch((error: unknown) => {
      useSyncStatus.getState().set({
        error: error instanceof Error ? error.message : 'Could not load offline changes.',
      });
    });

    const syncAndRefresh = async () => {
      const online = navigator.onLine;
      useSyncStatus.getState().set({ online });
      if (online) {
        await syncPendingMutations();
        if (token && userId) {
          void preloadAllAppData(queryClient, userRole);
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void syncAndRefresh();
      }
    };

    window.addEventListener('online', syncAndRefresh);
    window.addEventListener('offline', syncAndRefresh);
    window.addEventListener('focus', syncAndRefresh);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const handleSyncComplete = () => {
      void queryClient.invalidateQueries();
      if (navigator.onLine && token && userId) {
        void preloadAllAppData(queryClient, userRole);
      }
    };
    window.addEventListener('offline-sync-complete', handleSyncComplete);
    void syncAndRefresh();

    return () => {
      window.removeEventListener('online', syncAndRefresh);
      window.removeEventListener('offline', syncAndRefresh);
      window.removeEventListener('focus', syncAndRefresh);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('offline-sync-complete', handleSyncComplete);
    };
  }, [userId, userRole, token]);

  useEffect(() => {
    if (!token || !userId) return;
    const interval = window.setInterval(() => {
      if (navigator.onLine) {
        if (pendingCount > 0) {
          void syncPendingMutations();
        }
        if (document.visibilityState === 'visible') {
          void preloadAllAppData(queryClient, userRole);
        }
      }
    }, pendingCount > 0 ? 10_000 : 60_000);
    return () => window.clearInterval(interval);
  }, [token, userId, userRole, pendingCount]);

  return (
    <QueryClientProvider client={queryClient}>
      <PrinterProvider>
        <HashRouter>
          <AppRoutes />
          <Toaster />
        </HashRouter>
      </PrinterProvider>
    </QueryClientProvider>
  );
}
