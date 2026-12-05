import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Pencil, Plus, Search, Trash2, UsersRound } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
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
import { UsersPage } from '@/pages/UsersPage';
import {
  createBranch,
  deleteBranch,
  getBranchStockSummary,
  listBranches,
  updateBranch,
  type BranchInput,
} from '@/services/branches.service';
import { useAuthStore } from '@/store/auth.store';
import type { Branch } from '@/types';

type AdminTab = 'users' | 'branches';

interface BranchFormState {
  name: string;
  code: string;
  address: string;
  phone: string;
  isActive: boolean;
}

const emptyBranchForm: BranchFormState = {
  name: '',
  code: '',
  address: '',
  phone: '',
  isActive: true,
};

function getBranchDraftKey(userId?: string): string {
  return `devi-draft:${userId ?? 'anonymous'}:add-branch`;
}

function readBranchDraft(userId?: string): BranchFormState {
  try {
    const raw = window.localStorage.getItem(getBranchDraftKey(userId));
    if (!raw) return emptyBranchForm;
    return { ...emptyBranchForm, ...(JSON.parse(raw) as Partial<BranchFormState>) };
  } catch {
    return emptyBranchForm;
  }
}

function writeBranchDraft(userId: string | undefined, form: BranchFormState): void {
  try {
    window.localStorage.setItem(getBranchDraftKey(userId), JSON.stringify(form));
  } catch {
    // Ignore storage errors
  }
}

function clearBranchDraft(userId?: string): void {
  try {
    window.localStorage.removeItem(getBranchDraftKey(userId));
  } catch {
    // Ignore storage errors
  }
}

function ManageBranchesPanel() {
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id);
  const [branchSearch, setBranchSearch] = useState('');
  const [stockSearch, setStockSearch] = useState('');
  const [selectedBranchFilter, setSelectedBranchFilter] = useState<string>('ALL');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [branchToDelete, setBranchToDelete] = useState<Branch | null>(null);
  const [form, setForm] = useState<BranchFormState>(emptyBranchForm);
  const [formError, setFormError] = useState<string | null>(null);

  const branchesQuery = useQuery({
    queryKey: ['branches'],
    queryFn: listBranches,
  });

  const stockSummaryQuery = useQuery({
    queryKey: ['branch-stock-summary'],
    queryFn: getBranchStockSummary,
  });

  const saveMutation = useMutation({
    mutationFn: ({ id, data }: { id?: string; data: BranchInput & { isActive: boolean } }) =>
      id ? updateBranch(id, data) : createBranch(data),
    onSuccess: async () => {
      if (!editingBranch) clearBranchDraft(userId);
      await queryClient.invalidateQueries({ queryKey: ['branches'] });
      await queryClient.invalidateQueries({ queryKey: ['branch-stock-summary'] });
      toast('Saved', editingBranch ? 'Branch updated' : 'Branch created');
      setDialogOpen(false);
      setFormError(null);
    },
    onError: (error) => {
      const msg = error instanceof Error ? error.message : 'Could not save branch';
      setFormError(msg);
      toast('Error', msg, 'error');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteBranch,
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: ['branches'] });
      await queryClient.invalidateQueries({ queryKey: ['branch-stock-summary'] });
      toast(
        res.deleted ? 'Branch deleted' : 'Branch deactivated',
        res.deleted
          ? 'The branch has been removed.'
          : 'Deactivated because users are currently assigned to this branch.'
      );
      setBranchToDelete(null);
    },
    onError: (error) => {
      toast('Error', error instanceof Error ? error.message : 'Could not delete branch', 'error');
    },
  });

  const branches = branchesQuery.data ?? [];
  const filteredBranches = branches.filter((b) =>
    `${b.name} ${b.code} ${b.address ?? ''}`
      .toLowerCase()
      .includes(branchSearch.trim().toLowerCase())
  );

  const summary = stockSummaryQuery.data;
  const stockBranches = summary?.branches ?? branches;

  const filteredStockItems = useMemo(() => {
    const items = summary?.items ?? [];
    const term = stockSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (term && !`${item.name} ${item.code}`.toLowerCase().includes(term)) return false;
      if (selectedBranchFilter !== 'ALL') {
        return (item.byBranch[selectedBranchFilter] ?? 0) > 0;
      }
      return true;
    });
  }, [summary?.items, stockSearch, selectedBranchFilter]);

  const updateForm = (next: BranchFormState) => {
    setForm(next);
    if (!editingBranch) writeBranchDraft(userId, next);
  };

  const openAddDialog = () => {
    setEditingBranch(null);
    setForm(readBranchDraft(userId));
    setFormError(null);
    setDialogOpen(true);
  };

  const openEditDialog = (branch: Branch) => {
    setEditingBranch(branch);
    setForm({
      name: branch.name,
      code: branch.code,
      address: branch.address ?? '',
      phone: branch.phone ?? '',
      isActive: branch.isActive,
    });
    setFormError(null);
    setDialogOpen(true);
  };

  const handleSave = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    if (!form.name.trim() || !form.code.trim()) {
      setFormError('Branch name and code are required.');
      return;
    }
    saveMutation.mutate({ id: editingBranch?.id, data: form });
  };

  return (
    <div className="space-y-6">
      {/* Total & Branch-Wise Stock KPIs */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-[var(--color-muted-foreground)]">Total Stock (All Branches)</p>
            <p className="mt-1 text-2xl font-semibold text-[#1967d2]">
              {summary?.totalStock ?? branches.reduce((s, b) => s + (b.totalUnits ?? 0), 0)}
            </p>
          </CardContent>
        </Card>
        {branches.slice(0, 3).map((b) => (
          <Card key={b.id}>
            <CardContent className="p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-xs text-[var(--color-muted-foreground)]">{b.name}</p>
                <Badge variant={b.isActive ? 'accent' : 'default'} className="text-[10px]">
                  {b.code}
                </Badge>
              </div>
              <p className="mt-1 text-2xl font-semibold">{b.totalUnits ?? 0} units</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Branches CRUD Table */}
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-[var(--color-muted-foreground)]" />
            <Input
              className="pl-9"
              placeholder="Search branch name, code, or address"
              value={branchSearch}
              onChange={(e) => setBranchSearch(e.target.value)}
            />
          </div>
          <Button variant="accent" onClick={openAddDialog}>
            <Plus className="h-4 w-4" />
            Add branch
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="data-table w-full min-w-[720px] text-sm">
              <thead className="text-left">
                <tr>
                  <th className="p-3">Branch</th>
                  <th className="p-3">Code</th>
                  <th className="p-3">Contact &amp; Address</th>
                  <th className="p-3 text-right">Users</th>
                  <th className="p-3 text-right">Branch Stock</th>
                  <th className="p-3">Status</th>
                  <th className="w-24 p-3" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {branchesQuery.isLoading ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-[var(--color-muted-foreground)]">
                      Loading branches…
                    </td>
                  </tr>
                ) : filteredBranches.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-[var(--color-muted-foreground)]">
                      No branches found.
                    </td>
                  </tr>
                ) : (
                  filteredBranches.map((branch) => (
                    <tr key={branch.id} className="border-t">
                      <td className="p-3 font-medium">{branch.name}</td>
                      <td className="p-3 font-mono text-xs">{branch.code}</td>
                      <td className="max-w-[240px] p-3 text-xs text-[var(--color-muted-foreground)]">
                        {branch.phone && <div>{branch.phone}</div>}
                        {branch.address && <div className="truncate">{branch.address}</div>}
                        {!branch.phone && !branch.address && '—'}
                      </td>
                      <td className="p-3 text-right font-medium">{branch.userCount ?? 0}</td>
                      <td className="p-3 text-right font-semibold">{branch.totalUnits ?? 0}</td>
                      <td className="p-3">
                        <Badge variant={branch.isActive ? 'success' : 'warning'}>
                          {branch.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                      </td>
                      <td className="p-3">
                        <div className="flex justify-end gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Edit ${branch.name}`}
                            onClick={() => openEditDialog(branch)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label={`Delete ${branch.name}`}
                            title={
                              branches.length <= 1
                                ? 'At least one branch is required'
                                : `Delete ${branch.name}`
                            }
                            disabled={branches.length <= 1}
                            onClick={() => setBranchToDelete(branch)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-red-500" />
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

      {/* Branch-Wise & Total Stock Classification */}
      <Card>
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="text-sm">Branch-Wise &amp; Total Stock</CardTitle>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-56">
              <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--color-muted-foreground)]" />
              <Input
                className="h-9 pl-8 text-xs"
                placeholder="Search product or SKU"
                value={stockSearch}
                onChange={(e) => setStockSearch(e.target.value)}
              />
            </div>
            <select
              aria-label="Filter stock by branch"
              className="h-9 rounded-lg border border-[var(--color-input)] bg-[var(--color-card)] px-3 text-xs"
              value={selectedBranchFilter}
              onChange={(e) => setSelectedBranchFilter(e.target.value)}
            >
              <option value="ALL">All Branches</option>
              {stockBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="max-h-[420px] overflow-auto">
            <table className="data-table w-full min-w-[680px] text-sm">
              <thead className="sticky top-0 bg-[var(--color-muted)] text-left text-xs uppercase text-[var(--color-muted-foreground)]">
                <tr>
                  <th className="p-3">Code</th>
                  <th className="p-3">Product</th>
                  {stockBranches.map((b) => (
                    <th key={b.id} className="p-3 text-right">
                      {b.name}
                    </th>
                  ))}
                  <th className="p-3 text-right">Total Stock</th>
                </tr>
              </thead>
              <tbody>
                {stockSummaryQuery.isLoading ? (
                  <tr>
                    <td
                      colSpan={3 + stockBranches.length}
                      className="p-6 text-center text-[var(--color-muted-foreground)]"
                    >
                      Loading branch stock…
                    </td>
                  </tr>
                ) : filteredStockItems.length === 0 ? (
                  <tr>
                    <td
                      colSpan={3 + stockBranches.length}
                      className="p-6 text-center text-[var(--color-muted-foreground)]"
                    >
                      No matching stock items.
                    </td>
                  </tr>
                ) : (
                  filteredStockItems.map((item) => (
                    <tr key={`${item.productId}:${item.variantId ?? ''}`} className="border-t">
                      <td className="p-3 font-mono text-xs">{item.code}</td>
                      <td className="p-3 font-medium">{item.name}</td>
                      {stockBranches.map((b) => (
                        <td key={b.id} className="p-3 text-right font-mono text-xs">
                          {item.byBranch[b.id] ?? 0}
                        </td>
                      ))}
                      <td className="p-3 text-right font-mono font-semibold text-[#1967d2]">
                        {item.totalStock}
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
            <DialogTitle>{editingBranch ? 'Edit branch' : 'Add branch'}</DialogTitle>
            <DialogDescription>
              Configure branch details and status for user assignment and stock tracking.
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={handleSave}>
            <div className="space-y-1.5">
              <Label htmlFor="branch-name">Branch name</Label>
              <Input
                id="branch-name"
                required
                minLength={2}
                maxLength={120}
                placeholder="e.g. T. Nagar Showroom"
                value={form.name}
                onChange={(e) => updateForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="branch-code">Branch code</Label>
              <Input
                id="branch-code"
                required
                minLength={2}
                maxLength={30}
                pattern="\S+"
                className="font-mono uppercase"
                placeholder="e.g. TNAGAR"
                value={form.code}
                onChange={(e) => updateForm({ ...form, code: e.target.value.toUpperCase() })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="branch-phone">Phone</Label>
              <Input
                id="branch-phone"
                maxLength={40}
                value={form.phone}
                onChange={(e) => updateForm({ ...form, phone: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="branch-address">Address</Label>
              <Input
                id="branch-address"
                maxLength={400}
                value={form.address}
                onChange={(e) => updateForm({ ...form, address: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="branch-status">Status</Label>
              <select
                id="branch-status"
                className="flex h-10 w-full rounded-lg border border-[var(--color-input)] bg-[var(--color-card)] px-3 text-sm"
                value={form.isActive ? 'active' : 'inactive'}
                onChange={(e) => updateForm({ ...form, isActive: e.target.value === 'active' })}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
            {formError && (
              <p className="text-sm text-red-600" role="alert">
                {formError}
              </p>
            )}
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
                {saveMutation.isPending ? 'Saving…' : 'Save branch'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={branchToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setBranchToDelete(null);
        }}
        title="Delete branch?"
        description={
          branchToDelete
            ? `Remove ${branchToDelete.name} (${branchToDelete.code})? Branches with assigned users will be deactivated instead.`
            : ''
        }
        confirmLabel="Delete"
        destructive
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (branchToDelete) deleteMutation.mutate(branchToDelete.id);
        }}
      />
    </div>
  );
}

export function AdministrationPage() {
  const [tab, setTab] = useState<AdminTab>('users');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Administration"
        description="Manage shop users, branch locations, and branch-wise stock"
      >
        <div className="inline-flex rounded-lg border border-[var(--color-border)] bg-[var(--color-muted)] p-1">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === 'users'
                ? 'bg-[var(--color-card)] text-[var(--color-foreground)] shadow-sm'
                : 'text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]'
            }`}
          >
            <UsersRound className="h-3.5 w-3.5" />
            Manage Users
          </button>
          <button
            type="button"
            onClick={() => setTab('branches')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === 'branches'
                ? 'bg-[var(--color-card)] text-[var(--color-foreground)] shadow-sm'
                : 'text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]'
            }`}
          >
            <Building2 className="h-3.5 w-3.5" />
            Manage Branches
          </button>
        </div>
      </PageHeader>

      {tab === 'users' ? <UsersPage embedded /> : <ManageBranchesPanel />}
    </div>
  );
}
