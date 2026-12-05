import { api } from '@/lib/api';
import { queueMutation, readCachedResponse, writeCachedResponse } from '@/lib/offline-sync';
import type { Customer, CustomerDirectoryEntry, Invoice } from '@/types';

export interface CustomerInput {
  name: string;
  phone?: string;
  email?: string;
  address?: string;
  gstin?: string;
}

function filterCustomers(customers: Customer[], search: string): Customer[] {
  const term = search.trim().toLowerCase();
  if (!term) return customers;
  return customers.filter(
    (c) =>
      c.name.toLowerCase().includes(term) ||
      (c.phone ?? '').toLowerCase().includes(term) ||
      (c.email ?? '').toLowerCase().includes(term)
  );
}

export async function searchCustomers(search?: string): Promise<Customer[]> {
  const trimmed = search?.trim() ?? '';
  const path = trimmed ? `/customers?search=${encodeURIComponent(trimmed)}` : '/customers';
  try {
    return await api<Customer[]>(path);
  } catch (error) {
    if (navigator.onLine && !(error instanceof TypeError)) throw error;
    const cached = await readCachedResponse<Customer[]>('/customers');
    if (cached) return filterCustomers(cached, trimmed);
    throw error;
  }
}

export async function listCustomerDirectory(): Promise<CustomerDirectoryEntry[]> {
  return api<CustomerDirectoryEntry[]>('/customers/directory');
}

export async function getCustomerPurchases(
  customerId: string
): Promise<{ customer: Customer; purchases: Invoice[] }> {
  return api<{ customer: Customer; purchases: Invoice[] }>(
    `/customers/${encodeURIComponent(customerId)}/purchases`
  );
}

export async function createCustomer(input: CustomerInput): Promise<Customer> {
  const payload = {
    name: input.name.trim(),
    phone: input.phone?.trim() || undefined,
    email: input.email?.trim() || undefined,
    address: input.address?.trim() || undefined,
    gstin: input.gstin?.trim() || undefined,
  };

  try {
    return await api<Customer>('/customers', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  } catch (error) {
    if (navigator.onLine && !(error instanceof TypeError)) throw error;
    const mutation = await queueMutation('POST', '/customers', payload);
    const localCustomer: Customer = {
      id: `offline-${mutation.id}`,
      name: payload.name,
      phone: payload.phone ?? null,
      email: payload.email ?? null,
      address: payload.address ?? null,
      gstin: payload.gstin ?? null,
      createdAt: mutation.createdAt,
      updatedAt: mutation.createdAt,
    };
    const cached = (await readCachedResponse<Customer[]>('/customers')) ?? [];
    await writeCachedResponse('/customers', [localCustomer, ...cached]);
    return localCustomer;
  }
}

export async function updateCustomer(id: string, input: CustomerInput): Promise<Customer> {
  const payload = {
    name: input.name.trim(),
    phone: input.phone?.trim() || undefined,
    email: input.email?.trim() || undefined,
    address: input.address?.trim() || undefined,
    gstin: input.gstin?.trim() || undefined,
  };
  return api<Customer>(`/customers/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}
