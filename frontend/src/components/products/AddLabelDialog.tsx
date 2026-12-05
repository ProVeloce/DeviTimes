import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { QRCodeSVG } from 'qrcode.react';
import { Download, Printer, QrCode, Search, Tag } from 'lucide-react';
import { searchProducts } from '@/services/products.service';
import type { Product, ProductVariant } from '@/types';
import {
  buildProductQrPayload,
  formatLabelDisplayCode,
  generateWatchLabelPdfBlob,
} from '@/lib/label-code';
import { formatCurrency } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AddLabelDialog({ open, onOpenChange }: Props) {
  const [filter, setFilter] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [labelCreated, setLabelCreated] = useState(false);
  const [copies, setCopies] = useState('1');
  const labelQrRef = useRef<HTMLDivElement>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['products', 'label-picker'],
    queryFn: () => searchProducts(),
    enabled: open,
    staleTime: 30_000,
  });

  const allProducts = data?.data ?? [];

  const filteredProducts = useMemo(() => {
    const term = filter.trim().toLowerCase();
    if (!term) return allProducts;
    return allProducts.filter(
      (p) =>
        p.name.toLowerCase().includes(term) ||
        p.code.toLowerCase().includes(term) ||
        (p.barcode ?? '').toLowerCase().includes(term)
    );
  }, [allProducts, filter]);

  const selectedProduct: Product | null = useMemo(
    () => allProducts.find((p) => p.id === selectedProductId) ?? null,
    [allProducts, selectedProductId]
  );

  const selectedVariant: ProductVariant | null = useMemo(() => {
    if (!selectedProduct?.hasVariants || !selectedProduct.variants?.length) return null;
    return (
      selectedProduct.variants.find((v) => v.id === selectedVariantId) ??
      selectedProduct.variants[0] ??
      null
    );
  }, [selectedProduct, selectedVariantId]);

  useEffect(() => {
    if (!open) {
      setFilter('');
      setSelectedProductId('');
      setSelectedVariantId('');
      setLabelCreated(false);
      setCopies('1');
    }
  }, [open]);

  const qrPayload = useMemo(() => {
    if (!selectedProduct) return '';
    return buildProductQrPayload(selectedProduct, selectedVariant);
  }, [selectedProduct, selectedVariant]);

  const displayCode = useMemo(() => {
    if (!selectedProduct) return '';
    return formatLabelDisplayCode(selectedProduct, selectedVariant);
  }, [selectedProduct, selectedVariant]);

  const handleSelectProduct = (productId: string) => {
    setSelectedProductId(productId);
    setSelectedVariantId('');
    setLabelCreated(false);
  };

  const handleCreatePdf = async (mode: 'print' | 'download') => {
    if (!selectedProduct || !labelQrRef.current) return;
    const svgEl = labelQrRef.current.querySelector('svg');
    if (!svgEl) {
      toast('Error', 'QR code is not ready to print', 'error');
      return;
    }

    try {
      const pdfBlob = await generateWatchLabelPdfBlob({
        qrSvgElement: svgEl,
        displayCode,
        copies: Number.parseInt(copies, 10) || 1,
      });
      const url = URL.createObjectURL(pdfBlob);

      if (mode === 'download') {
        const a = document.createElement('a');
        a.href = url;
        a.download = `label-${displayCode}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        return;
      }

      const pdfWindow = window.open(url, '_blank');
      if (!pdfWindow) {
        toast('Pop-up blocked', 'Allow pop-ups to open the 38 × 25 mm label PDF.', 'error');
        URL.revokeObjectURL(url);
        return;
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      toast('Error', 'Could not generate label PDF', 'error');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <QrCode className="h-5 w-5" />
            Add Label
          </DialogTitle>
          <DialogDescription>
            Select a product to generate its unique QR code and create a 38 × 25 mm (1.5&quot; × 1&quot;) watch/clock pasting label.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="label-product-search">Select Product</Label>
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-[var(--color-muted-foreground)]" />
              <Input
                id="label-product-search"
                className="pl-9"
                placeholder="Search product by name or unique code..."
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </div>

            <select
              aria-label="Select Product"
              className="flex h-10 w-full rounded-lg border border-[var(--color-input)] bg-white px-3 text-sm"
              value={selectedProductId}
              onChange={(e) => handleSelectProduct(e.target.value)}
              disabled={isLoading}
            >
              <option value="">
                {isLoading ? 'Loading products…' : '— Select a product —'}
              </option>
              {filteredProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.code} — {p.name} ({formatCurrency(Number(p.sellingPrice))})
                </option>
              ))}
            </select>
          </div>

          {selectedProduct?.hasVariants && (selectedProduct.variants?.length ?? 0) > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="label-variant-select">Variant</Label>
              <select
                id="label-variant-select"
                className="flex h-9 w-full rounded-lg border border-[var(--color-input)] bg-white px-3 text-sm"
                value={selectedVariant?.id ?? ''}
                onChange={(e) => {
                  setSelectedVariantId(e.target.value);
                  setLabelCreated(false);
                }}
              >
                {selectedProduct.variants?.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.sku} — {[v.size, v.color].filter(Boolean).join(' / ') || 'Variant'} (
                    {formatCurrency(Number(v.sellingPrice))})
                  </option>
                ))}
              </select>
            </div>
          )}

          {selectedProduct && (
            <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-muted)]/30 p-4 space-y-4">
              <div className="flex flex-col sm:flex-row items-center gap-4">
                <div className="rounded-lg border bg-white p-2.5 shadow-xs">
                  <QRCodeSVG value={qrPayload} size={112} level="M" includeMargin={false} />
                </div>
                <div className="flex-1 min-w-0 space-y-1.5 text-sm">
                  <div className="font-semibold text-base truncate">{selectedProduct.name}</div>
                  <div className="text-xs text-[var(--color-muted-foreground)]">
                    Unique Code:{' '}
                    <span className="font-mono font-semibold text-[var(--color-foreground)]">
                      {displayCode}
                    </span>
                  </div>
                  <div className="text-xs text-[var(--color-muted-foreground)]">
                    Price: {formatCurrency(Number(selectedVariant?.sellingPrice ?? selectedProduct.sellingPrice))} · GST{' '}
                    {Number(selectedProduct.gstPercent)}%
                  </div>
                  <div className="pt-1">
                    <Button
                      type="button"
                      variant="accent"
                      size="sm"
                      onClick={() => setLabelCreated(true)}
                    >
                      <Tag className="h-4 w-4" />
                      Create Label
                    </Button>
                  </div>
                </div>
              </div>

              {labelCreated && (
                <div className="border-t pt-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[var(--color-muted-foreground)]">
                      Pasting Label Preview — 38 × 25 mm (1.5&quot; × 1&quot;)
                    </span>
                    <span className="text-[11px] font-mono text-[var(--color-muted-foreground)]">
                      QR Left · Code Right
                    </span>
                  </div>

                  {/* Exact 38:25 aspect ratio preview (228px x 150px = 6px/mm) */}
                  <div className="flex justify-center">
                    <div
                      className="flex items-center justify-between gap-2 rounded border-2 border-dashed border-slate-400 bg-white p-3 text-black shadow-sm"
                      style={{ width: '228px', height: '150px' }}
                    >
                      <div
                        ref={labelQrRef}
                        className="flex shrink-0 items-center justify-center"
                        style={{ width: '114px', height: '114px' }}
                      >
                        <QRCodeSVG value={qrPayload} size={114} level="M" includeMargin={false} />
                      </div>
                      <div className="flex flex-1 min-w-0 items-center justify-center text-center">
                        <span className="font-mono text-sm font-bold tracking-wide break-all">
                          {displayCode}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-end justify-end gap-2 pt-1">
                    <div className="w-24 space-y-1">
                      <Label htmlFor="label-copies" className="text-xs">
                        Copies
                      </Label>
                      <Input
                        id="label-copies"
                        type="number"
                        min={1}
                        max={100}
                        value={copies}
                        onChange={(e) => setCopies(e.target.value)}
                        className="h-9"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void handleCreatePdf('download')}
                    >
                      <Download className="h-4 w-4" />
                      Download PDF
                    </Button>
                    <Button
                      type="button"
                      variant="accent"
                      onClick={() => void handleCreatePdf('print')}
                    >
                      <Printer className="h-4 w-4" />
                      Print Label (38 × 25 mm)
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
