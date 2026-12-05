import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  ChevronRight,
  Pencil,
  Phone,
  Plus,
  ReceiptText,
  RotateCcw,
  Search,
  Users,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/layout/PageHeader';
import { toast } from '@/components/ui/toast';
import {
  createCustomer,
  getCustomerPurchases,
  listCustomerDirectory,
  updateCustomer,
  type CustomerInput,
} from '@/services/customers.service';
import { useAuthStore } from '@/store/auth.store';
import type { CustomerDirectoryEntry, Invoice } from '@/types';
import { formatCurrency, formatDateTime } from '@/lib/utils';

type SegmentFilter = 'ALL' | 'REPEAT' | 'FIRST_TIME' | 'HIGH_VALUE' | 'NO_ORDERS';
type ActivityFilter = 'ALL' | '7D' | '30D' | '90D';
type ContactFilter = 'ALL' | 'HAS_PHONE' | 'HAS_EMAIL' | 'HAS_GSTIN';
type SortOption = 'RECENT_PURCHASE' | 'HIGHEST_SPENT' | 'MOST_ORDERS' | 'NAME_ASC' | 'NEWEST_ADDED';

interface CustomerFormState {
  name: string;
  phone: string;
  email: string;
  address: string;
  gstin: string;
}

const emptyCustomerForm: CustomerFormState = {
  name: '',
  phone: '',
  email: '',
  address: '',
  gstin: '',
};

function getCustomerDraftKey(userId?: string): string {
  return `devi-draft:${userId ?? 'anonymous'}:add-customer`;
}

function readCustomerDraft(userId?: string): CustomerFormState {
  try {
    const raw = window.localStorage.getItem(getCustomerDraftKey(userId));
    if (!raw) return emptyCustomerForm;
    return { ...emptyCustomerForm, ...(JSON.parse(raw) as Partial<CustomerFormState>) };
  } catch {
    return emptyCustomerForm;
  }
}

function writeCustomerDraft(userId: string | undefined, form: CustomerFormState): void {
  try {
    window.localStorage.setItem(getCustomerDraftKey(userId), JSON.stringify(form));
  } catch {
    // Ignore storage quota errors
  }
}

function clearCustomerDraft(userId?: string): void {
  try {
    window.localStorage.removeItem(getCustomerDraftKey(userId));
  } catch {
    // Ignore storage errors
  }
}

export function CustomersPage() {
  const queryClient = useQueryClient();
  const currentUserId = useAuthStore((s) => s.user?.id);

  const [search, setSearch] = useState('');
  const [segment, setSegment] = useState<SegmentFilter>('ALL');
  const [activity, setActivity] = useState<ActivityFilter>('ALL');
  const [contactFilter, setContactFilter] = useState<ContactFilter>('ALL');
  const [sortBy, setSortBy] = useState<SortOption>('RECENT_PURCHASE');

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerDirectoryEntry | null>(null);
  const [form, setForm] = useState<CustomerFormState>(emptyCustomerForm);
  const [purchasesCustomer, setPurchasesCustomer] = useState<CustomerDirectoryEntry | null>(null);
  const [selectedPurchase, setSelectedPurchase] = useState<Invoice | null>(null);

  const { data: customers = [], isLoading } = useQuery({
    queryKey: ['customer-directory'],
    queryFn: listCustomerDirectory,
  });

  const purchasesQuery = useQuery({
    queryKey: ['customer-purchases', purchasesCustomer?.id],
    queryFn: () => getCustomerPurchases(purchasesCustomer!.id),
    enabled: Boolean(purchasesCustomer?.id),
  });

  const saveMutation = useMutation({
    mutationFn: ({ id, data }: { id?: string; data: CustomerInput }) =>
      id ? updateCustomer(id, data) : createCustomer(data),
    onSuccess: async () => {
      if (!editingCustomer) clearCustomerDraft(currentUserId);
      await queryClient.invalidateQueries({ queryKey: ['customer-directory'] });
      await queryClient.invalidateQueries({ queryKey: ['customers'] });
      toast('Saved', editingCustomer ? 'Customer updated' : 'Customer added');
      setDialogOpen(false);
    },
    onError: (error) => {
      toast(
        'Error',
        error instanceof Error ? error.message : 'Could not save customer details',
        'error'
      );
    },
  });

  const updateForm = (next: CustomerFormState) => {
    setForm(next);
    if (!editingCustomer) writeCustomerDraft(currentUserId, next);
  };

  const openAddDialog = () => {
    setEditingCustomer(null);
    setForm(readCustomerDraft(currentUserId));
    setDialogOpen(true);
  };

  const openEditDialog = (customer: CustomerDirectoryEntry) => {
    setEditingCustomer(customer);
    setForm({
      name: customer.name,
      phone: customer.phone ?? '',
      email: customer.email ?? '',
      address: customer.address ?? '',
      gstin: customer.gstin ?? '',
    });
    setDialogOpen(true);
  };

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form.name.trim()) {
      toast('Validation', 'Customer name is required', 'error');
      return;
    }
    saveMutation.mutate({
      id: editingCustomer?.id,
      data: form,
    });
  };

  const summary = useMemo(() => {
    const now = Date.now();
    const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;
    let repeatBuyers = 0;
    let totalRevenue = 0;
    let activeLast30Days = 0;

    for (const c of customers) {
      if (c.orderCount >= 2) repeatBuyers += 1;
      totalRevenue += Number(c.totalSpent) || 0;
      if (c.lastPurchaseAt && new Date(c.lastPurchaseAt).getTime() >= thirtyDaysAgo) {
        activeLast30Days += 1;
      }
    }

    return {
      totalCustomers: customers.length,
      repeatBuyers,
      totalRevenue,
      activeLast30Days,
    };
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    const term = search.trim().toLowerCase();
    const now = Date.now();
    const activityCutoff =
      activity === '7D'
        ? now - 7 * 24 * 60 * 60 * 1000
        : activity === '30D'
          ? now - 30 * 24 * 60 * 60 * 1000
          : activity === '90D'
            ? now - 90 * 24 * 60 * 60 * 1000
            : null;

    const list = customers.filter((customer) => {
      if (term) {
        const haystack = [
          customer.name,
          customer.phone ?? '',
          customer.email ?? '',
          customer.address ?? '',
          customer.gstin ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(term)) return false;
      }

      if (segment === 'REPEAT' && customer.orderCount < 2) return false;
      if (segment === 'FIRST_TIME' && customer.orderCount !== 1) return false;
      if (segment === 'HIGH_VALUE' && customer.totalSpent < 10_000) return false;
      if (segment === 'NO_ORDERS' && customer.orderCount > 0) return false;

      if (activityCutoff !== null) {
        if (!customer.lastPurchaseAt) return false;
        if (new Date(customer.lastPurchaseAt).getTime() < activityCutoff) return false;
      }

      if (contactFilter === 'HAS_PHONE' && !customer.phone?.trim()) return false;
      if (contactFilter === 'HAS_EMAIL' && !customer.email?.trim()) return false;
      if (contactFilter === 'HAS_GSTIN' && !customer.gstin?.trim()) return false;

      return true;
    });

    list.sort((a, b) => {
      switch (sortBy) {
        case 'HIGHEST_SPENT':
          return b.totalSpent - a.totalSpent;
        case 'MOST_ORDERS':
          return b.orderCount - a.orderCount;
        case 'NAME_ASC':
          return a.name.localeCompare(b.name);
        case 'NEWEST_ADDED':
          return (
            new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime()
          );
        case 'RECENT_PURCHASE':
        default: {
          const aTime = a.lastPurchaseAt ? new Date(a.lastPurchaseAt).getTime() : 0;
          const bTime = b.lastPurchaseAt ? new Date(b.lastPurchaseAt).getTime() : 0;
          if (bTime !== aTime) return bTime - aTime;
          return (
            new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime()
          );
        }
      }
    });

    return list;
  }, [customers, search, segment, activity, contactFilter, sortBy]);

  const hasActiveFilters =
    Boolean(search.trim()) ||
    segment !== 'ALL' ||
    activity !== 'ALL' ||
    contactFilter !== 'ALL' ||
    sortBy !== 'RECENT_PURCHASE';

  const resetFilters = () => {
    setSearch('');
    setSegment('ALL');
    setActivity('ALL');
    setContactFilter('ALL');
    setSortBy('RECENT_PURCHASE');
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customers"
        description="Search and filter watch shop customers, purchase history, and contact records"
      >
        <Button variant="accent" onClick={openAddDialog}>
          <Plus className="h-4 w-4" />
          Add Customer
        </Button>
      </PageHeader>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-[var(--color-muted-foreground)]">Total Customers</p>
            <p className="mt-1 text-2xl font-semibold">{summary.totalCustomers}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-[var(--color-muted-foreground)]">Repeat Buyers (2+ Bills)</p>
            <p className="mt-1 text-2xl font-semibold">{summary.repeatBuyers}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-[var(--color-muted-foreground)]">Active (Last 30 Days)</p>
            <p className="mt-1 text-2xl font-semibold">{summary.activeLast30Days}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-[var(--color-muted-foreground)]">Customer Revenue</p>
            <p className="mt-1 text-2xl font-semibold text-[#1967d2]">
              {formatCurrency(summary.totalRevenue)}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="space-y-3 border-b border-[var(--color-border)] p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-[var(--color-muted-foreground)]" />
              <Input
                className="pl-9"
                placeholder="Search by customer name, mobile number, email, address, or GSTIN"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            {hasActiveFilters && (
              <Button variant="outline" size="sm" onClick={resetFilters}>
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Filters
              </Button>
            )}
          </div>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <select
              aria-label="Filter by customer segment"
              className="h-9 rounded-lg border border-[var(--color-input)] bg-[var(--color-card)] px-3 text-xs"
              value={segment}
              onChange={(e) => setSegment(e.target.value as SegmentFilter)}
            >
              <option value="ALL">Segment: All Customers</option>
              <option value="REPEAT">Repeat Buyers (2+ bills)</option>
              <option value="FIRST_TIME">First-Time Buyers (1 bill)</option>
              <option value="HIGH_VALUE">High-Value (₹10,000+)</option>
              <option value="NO_ORDERS">No Purchases Yet</option>
            </select>

            <select
              aria-label="Filter by recent activity"
              className="h-9 rounded-lg border border-[var(--color-input)] bg-[var(--color-card)] px-3 text-xs"
              value={activity}
              onChange={(e) => setActivity(e.target.value as ActivityFilter)}
            >
              <option value="ALL">Activity: All Time</option>
              <option value="7D">Purchased in Last 7 Days</option>
              <option value="30D">Purchased in Last 30 Days</option>
              <option value="90D">Purchased in Last 90 Days</option>
            </select>

            <select
              aria-label="Filter by contact details"
              className="h-9 rounded-lg border border-[var(--color-input)] bg-[var(--color-card)] px-3 text-xs"
              value={contactFilter}
              onChange={(e) => setContactFilter(e.target.value as ContactFilter)}
            >
              <option value="ALL">Contact: All</option>
              <option value="HAS_PHONE">Has Mobile Number</option>
              <option value="HAS_EMAIL">Has Email</option>
              <option value="HAS_GSTIN">Has GSTIN (B2B)</option>
            </select>

            <select
              aria-label="Sort customers"
              className="h-9 rounded-lg border border-[var(--color-input)] bg-[var(--color-card)] px-3 text-xs"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
            >
              <option value="RECENT_PURCHASE">Sort: Most Recent Purchase</option>
              <option value="HIGHEST_SPENT">Sort: Highest Spent</option>
              <option value="MOST_ORDERS">Sort: Most Orders</option>
              <option value="NAME_ASC">Sort: Name (A–Z)</option>
              <option value="NEWEST_ADDED">Sort: Newest Added</option>
            </select>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-b border-[var(--color-border)] bg-[var(--color-muted)] text-left text-xs uppercase text-[var(--color-muted-foreground)]">
                <tr>
                  <th className="p-3">Customer</th>
                  <th className="p-3">Mobile</th>
                  <th className="p-3">Details</th>
                  <th className="p-3 text-right">Bills</th>
                  <th className="p-3 text-right">Total Spent</th>
                  <th className="p-3">Last Purchase</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-[var(--color-muted-foreground)]">
                      Loading customers…
                    </td>
                  </tr>
                ) : filteredCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-10 text-center text-[var(--color-muted-foreground)]">
                      <Users className="mx-auto mb-2 h-8 w-8 opacity-40" />
                      {customers.length === 0
                        ? 'No customers yet. Customers entered during billing will appear here.'
                        : 'No customers match the current search and filters.'}
                    </td>
                  </tr>
                ) : (
                  filteredCustomers.map((customer) => (
                    <tr
                      key={customer.id}
                      className="border-t border-[var(--color-border)] hover:bg-[var(--color-muted)]/50"
                    >
                      <td className="p-3">
                        <div className="font-medium">{customer.name}</div>
                        {customer.orderCount >= 2 && (
                          <Badge variant="accent" className="mt-1 text-[10px]">
                            Repeat Buyer
                          </Badge>
                        )}
                      </td>
                      <td className="p-3 font-mono text-xs">
                        {customer.phone ? (
                          <span className="inline-flex items-center gap-1">
                            <Phone className="h-3 w-3 text-[var(--color-muted-foreground)]" />
                            {customer.phone}
                          </span>
                        ) : (
                          <span className="text-[var(--color-muted-foreground)]">—</span>
                        )}
                      </td>
                      <td className="max-w-[220px] p-3 text-xs text-[var(--color-muted-foreground)]">
                        {customer.email && <div className="truncate">{customer.email}</div>}
                        {customer.address && <div className="truncate">{customer.address}</div>}
                        {customer.gstin && (
                          <div className="font-mono text-[11px]">GSTIN: {customer.gstin}</div>
                        )}
                        {!customer.email && !customer.address && !customer.gstin && '—'}
                      </td>
                      <td className="p-3 text-right font-medium">{customer.orderCount}</td>
                      <td className="p-3 text-right font-semibold">
                        {formatCurrency(customer.totalSpent)}
                      </td>
                      <td className="p-3 text-xs text-[var(--color-muted-foreground)]">
                        {customer.lastPurchaseAt ? formatDateTime(customer.lastPurchaseAt) : '—'}
                      </td>
                      <td className="p-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1.5 text-xs"
                            onClick={() => {
                              setSelectedPurchase(null);
                              setPurchasesCustomer(customer);
                            }}
                          >
                            <ReceiptText className="h-3.5 w-3.5" />
                            View Purchases
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Edit ${customer.name}`}
                            onClick={() => openEditDialog(customer)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingCustomer ? 'Edit Customer' : 'Add Customer'}</DialogTitle>
            <DialogDescription>
              {editingCustomer
                ? 'Update customer contact details.'
                : 'Add a customer record for billing and service lookup.'}
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={handleSave}>
            <div className="space-y-1.5">
              <Label htmlFor="cust-name">Customer Name</Label>
              <Input
                id="cust-name"
                required
                value={form.name}
                onChange={(e) => updateForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cust-phone">Mobile Number</Label>
              <Input
                id="cust-phone"
                className="font-mono"
                value={form.phone}
                onChange={(e) => updateForm({ ...form, phone: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cust-email">Email</Label>
              <Input
                id="cust-email"
                type="email"
                value={form.email}
                onChange={(e) => updateForm({ ...form, email: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cust-address">Address</Label>
              <Input
                id="cust-address"
                value={form.address}
                onChange={(e) => updateForm({ ...form, address: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cust-gstin">GSTIN</Label>
              <Input
                id="cust-gstin"
                className="font-mono"
                value={form.gstin}
                onChange={(e) => updateForm({ ...form, gstin: e.target.value })}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={saveMutation.isPending}
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="accent" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? 'Saving…' : 'Save Customer'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={purchasesCustomer !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPurchasesCustomer(null);
            setSelectedPurchase(null);
          }
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {selectedPurchase
                ? `Purchase ${selectedPurchase.invoiceNumber}`
                : `Purchases — ${purchasesCustomer?.name ?? ''}`}
            </DialogTitle>
            <DialogDescription>
              {selectedPurchase
                ? `Purchased on ${formatDateTime(selectedPurchase.createdAt)}`
                : purchasesCustomer?.phone
                  ? `Mobile: ${purchasesCustomer.phone}`
                  : 'All bills linked to this customer. Click a purchase to view complete details.'}
            </DialogDescription>
          </DialogHeader>

          {selectedPurchase ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setSelectedPurchase(null)}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Purchases
                </Button>
                <div className="flex items-center gap-2">
                  <Badge variant={selectedPurchase.status === 'CANCELLED' ? 'destructive' : 'accent'}>
                    {selectedPurchase.status}
                  </Badge>
                  {selectedPurchase.user?.name && (
                    <span className="text-xs text-[var(--color-muted-foreground)]">
                      Billed by: {selectedPurchase.user.name}
                    </span>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-[var(--color-border)]">
                <table className="w-full text-xs">
                  <thead className="bg-[var(--color-muted)] text-left text-[10px] uppercase text-[var(--color-muted-foreground)]">
                    <tr>
                      <th className="p-2.5">Code</th>
                      <th className="p-2.5">Item</th>
                      <th className="p-2.5 text-right">Qty</th>
                      <th className="p-2.5 text-right">Price</th>
                      <th className="p-2.5 text-right">Disc</th>
                      <th className="p-2.5 text-right">GST</th>
                      <th className="p-2.5 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(selectedPurchase.items ?? []).map((item, index) => (
                      <tr key={item.id ?? index} className="border-t border-[var(--color-border)]">
                        <td className="p-2.5 font-mono text-[11px]">{item.itemCode}</td>
                        <td className="p-2.5 font-medium">{item.itemName}</td>
                        <td className="p-2.5 text-right">{item.quantity}</td>
                        <td className="p-2.5 text-right">{formatCurrency(Number(item.unitPrice))}</td>
                        <td className="p-2.5 text-right">{formatCurrency(Number(item.discount))}</td>
                        <td className="p-2.5 text-right">{item.gstPercent}%</td>
                        <td className="p-2.5 text-right font-semibold">
                          {formatCurrency(Number(item.lineTotal))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-[var(--color-border)] p-3 text-xs">
                  <p className="mb-1.5 font-semibold text-[var(--color-muted-foreground)]">
                    Payments
                  </p>
                  {(selectedPurchase.payments ?? []).length === 0 ? (
                    <p className="text-[var(--color-muted-foreground)]">No payment records</p>
                  ) : (
                    <div className="space-y-1">
                      {(selectedPurchase.payments ?? []).map((payment, idx) => (
                        <div key={idx} className="flex justify-between">
                          <span className="font-medium">{payment.mode}</span>
                          <span>{formatCurrency(Number(payment.amount))}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {selectedPurchase.notes && (
                    <p className="mt-2 border-t border-[var(--color-border)] pt-2 text-[var(--color-muted-foreground)]">
                      Notes: {selectedPurchase.notes}
                    </p>
                  )}
                </div>

                <div className="space-y-1 rounded-lg bg-[var(--color-muted)] p-3 text-xs">
                  <div className="flex justify-between">
                    <span className="text-[var(--color-muted-foreground)]">Subtotal</span>
                    <span>{formatCurrency(Number(selectedPurchase.subtotal))}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--color-muted-foreground)]">GST</span>
                    <span>{formatCurrency(Number(selectedPurchase.gstAmount))}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--color-muted-foreground)]">Bill Discount</span>
                    <span>{formatCurrency(Number(selectedPurchase.discount))}</span>
                  </div>
                  <div className="flex justify-between border-t border-[var(--color-border)] pt-1.5 text-sm font-semibold">
                    <span>Grand Total</span>
                    <span className="text-[#1967d2]">
                      {formatCurrency(Number(selectedPurchase.grandTotal))}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ) : purchasesQuery.isLoading ? (
            <div className="py-8 text-center text-sm text-[var(--color-muted-foreground)]">
              Loading purchases…
            </div>
          ) : (purchasesQuery.data?.purchases ?? []).length === 0 ? (
            <div className="py-8 text-center text-sm text-[var(--color-muted-foreground)]">
              No purchases recorded for this customer yet.
            </div>
          ) : (
            <div className="max-h-[55vh] divide-y divide-[var(--color-border)] overflow-y-auto rounded-lg border border-[var(--color-border)]">
              {(purchasesQuery.data?.purchases ?? []).map((purchase) => (
                <button
                  key={purchase.id}
                  type="button"
                  onClick={() => setSelectedPurchase(purchase)}
                  className="flex w-full items-center justify-between gap-3 p-3 text-left transition-colors hover:bg-[var(--color-muted)]"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold">
                        {purchase.invoiceNumber}
                      </span>
                      <Badge
                        variant={purchase.status === 'CANCELLED' ? 'destructive' : 'default'}
                        className="text-[10px]"
                      >
                        {purchase.status}
                      </Badge>
                    </div>
                    <p className="text-xs text-[var(--color-muted-foreground)]">
                      {formatDateTime(purchase.createdAt)} · {(purchase.items ?? []).length}{' '}
                      {(purchase.items ?? []).length === 1 ? 'item' : 'items'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-sm font-semibold">
                      {formatCurrency(Number(purchase.grandTotal))}
                    </span>
                    <ChevronRight className="h-4 w-4 text-[var(--color-muted-foreground)]" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
