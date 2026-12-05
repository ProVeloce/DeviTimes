import { api } from '@/lib/api';
import { queueMutation, readCachedResponse, writeCachedResponse } from '@/lib/offline-sync';
import type { Branch, BranchStockSummary } from '@/types';

export interface BranchInput {
  name: string;
  code: string;
  address?: string;
  phone?: string;
  isActive?: boolean;
}

export function listBranches() {
  return api<Branch[]>('/branches');
}

export function getBranchStockSummary() {
  return api<BranchStockSummary>('/branches/stock-summary');
}

export async function createBranch(data: BranchInput): Promise<Branch> {
  const payload = {
    name: data.name.trim(),
    code: data.code.trim().toUpperCase(),
    address: data.address?.trim() || undefined,
    phone: data.phone?.trim() || undefined,
    isActive: data.isActive ?? true,
  };
  try {
    return await api<Branch>('/branches', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch (error) {
    if (navigator.onLine && !(error instanceof TypeError)) throw error;
    const mutation = await queueMutation('POST', '/branches', payload);
    const localBranch: Branch = {
      id: `offline-${mutation.id}`,
      name: payload.name,
      code: payload.code,
      address: payload.address ?? null,
      phone: payload.phone ?? null,
      isActive: payload.isActive,
      userCount: 0,
      totalUnits: 0,
      createdAt: mutation.createdAt,
      updatedAt: mutation.createdAt,
    };
    const cached = (await readCachedResponse<Branch[]>('/branches')) ?? [];
    await writeCachedResponse('/branches', [...cached, localBranch]);
    return localBranch;
  }
}

export async function updateBranch(id: string, data: BranchInput & { isActive: boolean }): Promise<Branch> {
  const payload = {
    name: data.name.trim(),
    code: data.code.trim().toUpperCase(),
    address: data.address?.trim() || undefined,
    phone: data.phone?.trim() || undefined,
    isActive: data.isActive,
  };
  try {
    return await api<Branch>(`/branches/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  } catch (error) {
    if (navigator.onLine && !(error instanceof TypeError)) throw error;
    await queueMutation('PUT', `/branches/${encodeURIComponent(id)}`, payload);
    const cached = (await readCachedResponse<Branch[]>('/branches')) ?? [];
    const updated = cached.map((b) =>
      b.id === id
        ? {
            ...b,
            name: payload.name,
            code: payload.code,
            address: payload.address ?? null,
            phone: payload.phone ?? null,
            isActive: payload.isActive,
          }
        : b
    );
    await writeCachedResponse('/branches', updated);
    return updated.find((b) => b.id === id) ?? { id, ...payload };
  }
}

export async function deleteBranch(id: string): Promise<{ id: string; deleted: boolean }> {
  try {
    return await api<{ id: string; deleted: boolean }>(`/branches/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  } catch (error) {
    if (navigator.onLine && !(error instanceof TypeError)) throw error;
    const cached = (await readCachedResponse<Branch[]>('/branches')) ?? [];
    if (cached.length <= 1) {
      throw new Error('At least one branch is required and cannot be deleted.');
    }
    await queueMutation('DELETE', `/branches/${encodeURIComponent(id)}`);
    await writeCachedResponse(
      '/branches',
      cached.filter((b) => b.id !== id)
    );
    return { id, deleted: true };
  }
}
