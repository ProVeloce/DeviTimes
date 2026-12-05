import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { formatCurrency, formatDateTime } from '@/lib/utils';
import {
  adjustStock,
  getStockHistoryDetail,
  listStockHistory,
  type StockHistoryEntry,
} from '@/services/inventory.service';
import {
  ProductSearchInput,
  type ProductPick,
} from '@/components/products/ProductSearchInput';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';
import { ApiError } from '@/lib/api';
import { PageHeader } from '@/components/layout/PageHeader';

export function InventoryPage() {
  const [productPick, setProductPick] = useState<ProductPick | null>(null);
  const [quantity, setQuantity] = useState('');
  const [notes, setNotes] = useState('');
  const [selectedHistoryEntry, setSelectedHistoryEntry] = useState<StockHistoryEntry | null>(null);
  const qc = useQueryClient();

  const { data: history, isLoading } = useQuery({
    queryKey: ['stock-history'],
    queryFn: () => listStockHistory({ limit: 50 }),
  });

  const detailQuery = useQuery({
    queryKey: ['stock-history-detail', selectedHistoryEntry?.id],
    queryFn: () => getStockHistoryDetail(selectedHistoryEntry!),
    enabled: Boolean(selectedHistoryEntry),
  });

  const adjustMutation = useMutation({
    mutationFn: adjustStock,
    onSuccess: (res) => {
      if (res.historyEntry) {
        qc.setQueryData<{ data: StockHistoryEntry[]; total: number } | undefined>(
          ['stock-history'],
          (prev) =>
            prev
              ? { data: [res.historyEntry!, ...prev.data], total: prev.total + 1 }
              : { data: [res.historyEntry!], total: 1 }
        );
      }
      qc.invalidateQueries({ queryKey: ['stock-history'] });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['pos-products'] });
      toast('Stock updated', res.pending === true ? `Saved on this device (New qty: ${res.newQty})` : `New quantity: ${res.newQty}`);
      setProductPick(null);
      setQuantity('');
      setNotes('');
    },
    onError: (err) => {
      const msg = err instanceof ApiError ? err.message : 'Stock adjustment failed';
      toast('Error', msg, 'error');
    },
  });

  const handleAdjust = () => {
    if (!productPick) {
      toast('Select product', 'Search and choose a product from the list', 'error');
      return;
    }

    const qty = Number.parseInt(quantity, 10);
    if (!Number.isFinite(qty) || qty === 0) {
      toast('Invalid quantity', 'Enter a non-zero whole number (+ to add, − to remove)', 'error');
      return;
    }

    adjustMutation.mutate({
      productId: productPick.variantId ? undefined : productPick.productId,
      variantId: productPick.variantId,
      quantity: qty,
      type: 'ADJUSTMENT',
      notes: notes.trim() || undefined,
      productMeta: productPick.product
        ? {
            productId: productPick.productId,
            name: productPick.product.name,
            code: productPick.product.code,
            sku: productPick.variant?.sku,
            color: productPick.variant?.color ?? undefined,
            size: productPick.variant?.size ?? undefined,
            currentStock: productPick.stockQuantity,
          }
        : undefined,
    });
  };

  const parsedQty = Number.parseInt(quantity, 10);
  const projectedStock =
    productPick && Number.isFinite(parsedQty) ? productPick.stockQuantity + parsedQty : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory"
        description="Stock history and manual adjustments"
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-sm">Stock Adjustment</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <ProductSearchInput value={productPick} onChange={setProductPick} />
            {productPick?.product && (
              <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-muted)]/60 p-3 text-xs">
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[var(--color-foreground)]">
                      {productPick.product.name}
                    </p>
                    {productPick.variant && (
                      <p className="text-[11px] text-[var(--color-muted-foreground)]">
                        Variant:{' '}
                        {[productPick.variant.color, productPick.variant.size]
                          .filter(Boolean)
                          .join(' / ') || productPick.variant.sku}
                      </p>
                    )}
                  </div>
                  <Badge variant={productPick.stockQuantity <= 5 ? 'warning' : 'accent'}>
                    Stock: {productPick.stockQuantity}
                  </Badge>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-[var(--color-border)] pt-2">
                  <div>
                    <span className="text-[var(--color-muted-foreground)]">Code / SKU: </span>
                    <span className="font-mono font-medium">
                      {productPick.variant?.sku ?? productPick.product.code}
                    </span>
                  </div>
                  {productPick.product.serialNo && (
                    <div>
                      <span className="text-[var(--color-muted-foreground)]">S.No: </span>
                      <span className="font-mono font-medium">{productPick.product.serialNo}</span>
                    </div>
                  )}
                  {productPick.product.brand && (
                    <div>
                      <span className="text-[var(--color-muted-foreground)]">Brand: </span>
                      <span className="font-medium">{productPick.product.brand}</span>
                    </div>
                  )}
                  {productPick.product.category?.name && (
                    <div>
                      <span className="text-[var(--color-muted-foreground)]">Category: </span>
                      <span className="font-medium">{productPick.product.category.name}</span>
                    </div>
                  )}
                  {productPick.product.barcode && (
                    <div className="col-span-2">
                      <span className="text-[var(--color-muted-foreground)]">Barcode: </span>
                      <span className="font-mono font-medium">{productPick.product.barcode}</span>
                    </div>
                  )}
                  <div>
                    <span className="text-[var(--color-muted-foreground)]">Purchase: </span>
                    <span className="font-medium">
                      {formatCurrency(Number(productPick.product.purchasePrice))}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--color-muted-foreground)]">Selling: </span>
                    <span className="font-semibold text-[#1967d2]">
                      {formatCurrency(
                        Number(
                          productPick.variant?.sellingPrice ?? productPick.product.sellingPrice
                        )
                      )}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--color-muted-foreground)]">GST: </span>
                    <span className="font-medium">{productPick.product.gstPercent}%</span>
                  </div>
                  {projectedStock !== null && (
                    <div>
                      <span className="text-[var(--color-muted-foreground)]">New Stock: </span>
                      <span
                        className={`font-mono font-semibold ${
                          projectedStock < 0 ? 'text-red-600' : 'text-emerald-700'
                        }`}
                      >
                        {projectedStock}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="adj-qty">Quantity (+/-)</Label>
              <Input
                id="adj-qty"
                type="number"
                placeholder="e.g. 10 or -5"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="adj-notes">Notes</Label>
              <Input
                id="adj-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional reason"
              />
            </div>
            <Button
              variant="accent"
              className="w-full"
              disabled={adjustMutation.isPending}
              onClick={handleAdjust}
            >
              {adjustMutation.isPending ? 'Applying…' : 'Apply Adjustment'}
            </Button>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-sm">Stock History</CardTitle>
          </CardHeader>
          <CardContent className="max-h-[500px] overflow-auto p-0">
            <table className="data-table w-full min-w-[560px] text-sm">
              <thead className="text-left">
                <tr>
                  <th className="p-3">Date</th>
                  <th className="p-3">Product</th>
                  <th className="p-3">Type</th>
                  <th className="p-3">Qty</th>
                  <th className="p-3">Balance</th>
                  <th className="p-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  <tr>
                    <td colSpan={6} className="p-6 text-center">
                      Loading...
                    </td>
                  </tr>
                ) : !history?.data?.length ? (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-[var(--color-muted-foreground)]">
                      No stock history yet
                    </td>
                  </tr>
                ) : (
                  history.data.map((row) => (
                    <tr key={row.id} className="border-t">
                      <td className="p-3 text-xs">{formatDateTime(row.createdAt)}</td>
                      <td className="p-3">
                        {row.product?.name ?? row.variant?.sku}
                        {row.variant && (
                          <span className="text-[10px] text-[var(--color-muted-foreground)]">
                            {' '}
                            {[row.variant.color, row.variant.size].filter(Boolean).join('/')}
                          </span>
                        )}
                      </td>
                      <td className="p-3">
                        <Badge variant={row.quantity < 0 ? 'warning' : 'success'}>
                          {row.type}
                        </Badge>
                      </td>
                      <td className="p-3 font-mono">
                        {row.quantity > 0 ? '+' : ''}
                        {row.quantity}
                      </td>
                      <td className="p-3">{row.newQty}</td>
                      <td className="p-3 text-right">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1 px-2 text-xs"
                          onClick={() => setSelectedHistoryEntry(row)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>

      <Dialog
        open={selectedHistoryEntry !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedHistoryEntry(null);
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Stock Adjustment Details</DialogTitle>
            <DialogDescription>
              {selectedHistoryEntry
                ? `Recorded on ${formatDateTime(selectedHistoryEntry.createdAt)}`
                : ''}
            </DialogDescription>
          </DialogHeader>

          {detailQuery.isLoading ? (
            <div className="py-8 text-center text-sm text-[var(--color-muted-foreground)]">
              Loading adjustment details…
            </div>
          ) : detailQuery.data ? (
            <div className="space-y-4 text-xs">
              {/* Applied Adjustment */}
              <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-muted)]/50 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-semibold uppercase tracking-wide text-[var(--color-muted-foreground)]">
                    Applied Adjustment
                  </span>
                  <Badge variant={detailQuery.data.adjustment.quantity < 0 ? 'warning' : 'success'}>
                    {detailQuery.data.adjustment.type}
                  </Badge>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div>
                    <span className="text-[var(--color-muted-foreground)]">Qty Change: </span>
                    <span className="font-mono font-semibold">
                      {detailQuery.data.adjustment.quantity > 0 ? '+' : ''}
                      {detailQuery.data.adjustment.quantity}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--color-muted-foreground)]">Previous: </span>
                    <span className="font-mono font-medium">
                      {detailQuery.data.adjustment.previousQty}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--color-muted-foreground)]">New Balance: </span>
                    <span className="font-mono font-semibold">
                      {detailQuery.data.adjustment.newQty}
                    </span>
                  </div>
                  {detailQuery.data.adjustment.adjustedBy && (
                    <div>
                      <span className="text-[var(--color-muted-foreground)]">By: </span>
                      <span className="font-medium">
                        {detailQuery.data.adjustment.adjustedBy.name}
                      </span>
                    </div>
                  )}
                  {detailQuery.data.adjustment.reference && (
                    <div className="col-span-2">
                      <span className="text-[var(--color-muted-foreground)]">Reference: </span>
                      <span className="font-mono font-medium">
                        {detailQuery.data.adjustment.reference}
                      </span>
                    </div>
                  )}
                  {detailQuery.data.adjustment.notes && (
                    <div className="col-span-2">
                      <span className="text-[var(--color-muted-foreground)]">Notes: </span>
                      <span>{detailQuery.data.adjustment.notes}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Complete Product Detail */}
              {detailQuery.data.product && (
                <div className="rounded-lg border border-[var(--color-border)] p-3">
                  <p className="mb-2 font-semibold uppercase tracking-wide text-[var(--color-muted-foreground)]">
                    Product Details
                  </p>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
                    <div className="col-span-2 sm:col-span-3">
                      <span className="text-[var(--color-muted-foreground)]">Name: </span>
                      <span className="font-semibold">{detailQuery.data.product.name}</span>
                      {detailQuery.data.variant && (
                        <span className="ml-1 text-[var(--color-muted-foreground)]">
                          ({[detailQuery.data.variant.color, detailQuery.data.variant.size]
                            .filter(Boolean)
                            .join(' / ') || detailQuery.data.variant.sku})
                        </span>
                      )}
                    </div>
                    <div>
                      <span className="text-[var(--color-muted-foreground)]">Code / SKU: </span>
                      <span className="font-mono font-medium">
                        {detailQuery.data.variant?.sku ?? detailQuery.data.product.code}
                      </span>
                    </div>
                    {detailQuery.data.product.serialNo && (
                      <div>
                        <span className="text-[var(--color-muted-foreground)]">S.No: </span>
                        <span className="font-mono font-medium">
                          {detailQuery.data.product.serialNo}
                        </span>
                      </div>
                    )}
                    {detailQuery.data.product.brand && (
                      <div>
                        <span className="text-[var(--color-muted-foreground)]">Brand: </span>
                        <span>{detailQuery.data.product.brand}</span>
                      </div>
                    )}
                    {detailQuery.data.product.categoryName && (
                      <div>
                        <span className="text-[var(--color-muted-foreground)]">Category: </span>
                        <span>{detailQuery.data.product.categoryName}</span>
                      </div>
                    )}
                    {detailQuery.data.product.barcode && (
                      <div>
                        <span className="text-[var(--color-muted-foreground)]">Barcode: </span>
                        <span className="font-mono">{detailQuery.data.product.barcode}</span>
                      </div>
                    )}
                    <div>
                      <span className="text-[var(--color-muted-foreground)]">Purchase Price: </span>
                      <span>{formatCurrency(Number(detailQuery.data.product.purchasePrice))}</span>
                    </div>
                    <div>
                      <span className="text-[var(--color-muted-foreground)]">Selling Price: </span>
                      <span className="font-semibold text-[#1967d2]">
                        {formatCurrency(
                          Number(
                            detailQuery.data.variant?.sellingPrice ??
                              detailQuery.data.product.sellingPrice
                          )
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--color-muted-foreground)]">GST: </span>
                      <span>{detailQuery.data.product.gstPercent}%</span>
                    </div>
                    <div>
                      <span className="text-[var(--color-muted-foreground)]">Current Stock: </span>
                      <span className="font-mono font-semibold">
                        {detailQuery.data.variant?.stockQuantity ??
                          detailQuery.data.product.stockQuantity}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Customer & Purchase Detail (if linked to a customer purchase) */}
              {(detailQuery.data.customer || detailQuery.data.purchase) && (
                <div className="space-y-3 rounded-lg border border-[var(--color-border)] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold uppercase tracking-wide text-[var(--color-muted-foreground)]">
                      Customer &amp; Purchase Details
                    </p>
                    {detailQuery.data.purchase && (
                      <Badge
                        variant={
                          detailQuery.data.purchase.status === 'CANCELLED'
                            ? 'destructive'
                            : 'accent'
                        }
                      >
                        {detailQuery.data.purchase.status}
                      </Badge>
                    )}
                  </div>

                  {detailQuery.data.customer && (
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-md bg-[var(--color-muted)]/50 p-2.5 sm:grid-cols-3">
                      <div>
                        <span className="text-[var(--color-muted-foreground)]">Customer: </span>
                        <span className="font-semibold">{detailQuery.data.customer.name}</span>
                      </div>
                      {detailQuery.data.customer.phone && (
                        <div>
                          <span className="text-[var(--color-muted-foreground)]">Mobile: </span>
                          <span className="font-mono">{detailQuery.data.customer.phone}</span>
                        </div>
                      )}
                      {detailQuery.data.customer.email && (
                        <div>
                          <span className="text-[var(--color-muted-foreground)]">Email: </span>
                          <span>{detailQuery.data.customer.email}</span>
                        </div>
                      )}
                      {detailQuery.data.customer.address && (
                        <div className="col-span-2 sm:col-span-3">
                          <span className="text-[var(--color-muted-foreground)]">Address: </span>
                          <span>{detailQuery.data.customer.address}</span>
                        </div>
                      )}
                      {detailQuery.data.customer.gstin && (
                        <div>
                          <span className="text-[var(--color-muted-foreground)]">GSTIN: </span>
                          <span className="font-mono">{detailQuery.data.customer.gstin}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {detailQuery.data.purchase && (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--color-muted-foreground)]">
                        <span>
                          Invoice:{' '}
                          <strong className="font-mono text-[var(--color-foreground)]">
                            {detailQuery.data.purchase.invoiceNumber}
                          </strong>
                        </span>
                        <span>{formatDateTime(detailQuery.data.purchase.createdAt)}</span>
                        {detailQuery.data.purchase.billedBy && (
                          <span>Billed by: {detailQuery.data.purchase.billedBy.name}</span>
                        )}
                      </div>

                      <div className="overflow-x-auto rounded border border-[var(--color-border)]">
                        <table className="w-full text-xs">
                          <thead className="bg-[var(--color-muted)] text-left text-[10px] uppercase text-[var(--color-muted-foreground)]">
                            <tr>
                              <th className="p-2">Code</th>
                              <th className="p-2">Item</th>
                              <th className="p-2 text-right">Qty</th>
                              <th className="p-2 text-right">Price</th>
                              <th className="p-2 text-right">Total</th>
                            </tr>
                          </thead>
                          <tbody>
                            {detailQuery.data.purchase.items.map((item, idx) => (
                              <tr key={item.id ?? idx} className="border-t border-[var(--color-border)]">
                                <td className="p-2 font-mono text-[11px]">{item.itemCode}</td>
                                <td className="p-2 font-medium">{item.itemName}</td>
                                <td className="p-2 text-right">{item.quantity}</td>
                                <td className="p-2 text-right">
                                  {formatCurrency(Number(item.unitPrice))}
                                </td>
                                <td className="p-2 text-right font-semibold">
                                  {formatCurrency(Number(item.lineTotal))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-[var(--color-muted)] px-3 py-2">
                        <div className="flex flex-wrap gap-3 text-[11px]">
                          {detailQuery.data.purchase.payments.map((p, idx) => (
                            <span key={idx}>
                              <strong>{p.mode}:</strong> {formatCurrency(Number(p.amount))}
                            </span>
                          ))}
                        </div>
                        <div className="text-sm font-semibold text-[#1967d2]">
                          Grand Total: {formatCurrency(Number(detailQuery.data.purchase.grandTotal))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
