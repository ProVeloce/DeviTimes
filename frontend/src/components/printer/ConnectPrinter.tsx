import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bluetooth,
  CheckCircle2,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Unplug,
  Usb,
  XCircle,
} from 'lucide-react';
import { usePrinter } from '@/contexts/PrinterContext';
import { PrinterStatus } from '@/components/printer/PrinterStatus';
import { PrinterError, type PrinterPaperPreset, type WebUsbDeviceLike } from '@/types/printer.types';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/components/ui/toast';
import { formatDateTime } from '@/lib/utils';

interface ConnectPrinterProps {
  className?: string;
  buttonLabel?: string;
}

export function ConnectPrinter({
  className,
  buttonLabel = 'Connect Printer',
}: ConnectPrinterProps) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'main' | 'usb'>('main');
  const [paperPreset, setPaperPreset] = useState<PrinterPaperPreset>('invoice');
  const [usbDevices, setUsbDevices] = useState<WebUsbDeviceLike[]>([]);
  const [loadingUsbList, setLoadingUsbList] = useState(false);

  const {
    status,
    isConnected,
    connectedPrinter,
    savedPrinters,
    lastError,
    capabilities,
    connectBluetoothPrinter,
    connectUSBPrinter,
    listAuthorizedUsbDevices,
    disconnect,
    reconnect,
    printReceipt,
    removeSavedPrinter,
    clearError,
  } = usePrinter();

  const busy = status === 'connecting' || status === 'reconnecting';

  const refreshUsbDevices = useCallback(async () => {
    setLoadingUsbList(true);
    try {
      const list = await listAuthorizedUsbDevices();
      setUsbDevices(list);
    } finally {
      setLoadingUsbList(false);
    }
  }, [listAuthorizedUsbDevices]);

  useEffect(() => {
    if (!open) {
      setView('main');
      return;
    }
    if (view === 'usb') {
      void refreshUsbDevices();
    }
  }, [open, view, refreshUsbDevices]);

  const handleBluetooth = async () => {
    try {
      const profile = await connectBluetoothPrinter({
        kind: paperPreset === 'label' ? 'label' : 'receipt',
        paperPreset,
      });
      toast('Printer connected', `${profile.name} paired via Bluetooth`);
    } catch (err) {
      if (err instanceof PrinterError && err.code === 'PAIRING_CANCELLED') {
        clearError();
        return;
      }
      toast('Bluetooth failed', err instanceof Error ? err.message : 'Could not connect', 'error');
    }
  };

  const handleOpenUsbSelector = () => {
    clearError();
    setView('usb');
  };

  const handleConnectExistingUsb = async (device: WebUsbDeviceLike) => {
    try {
      const profile = await connectUSBPrinter({
        kind: paperPreset === 'label' ? 'label' : 'receipt',
        paperPreset,
        existingDevice: device,
      });
      toast('Printer connected', `${profile.name} connected via USB`);
      setView('main');
    } catch (err) {
      toast('USB failed', err instanceof Error ? err.message : 'Could not connect', 'error');
    }
  };

  const handlePairNewUsb = async () => {
    try {
      const profile = await connectUSBPrinter({
        kind: paperPreset === 'label' ? 'label' : 'receipt',
        paperPreset,
      });
      toast('Printer connected', `${profile.name} connected via USB`);
      await refreshUsbDevices();
      setView('main');
    } catch (err) {
      if (err instanceof PrinterError && err.code === 'PAIRING_CANCELLED') {
        clearError();
        return;
      }
      toast('USB failed', err instanceof Error ? err.message : 'Could not connect', 'error');
    }
  };

  const handleTestReceipt = async () => {
    try {
      await printReceipt({
        storeName: 'DEVI TIMES',
        invoiceNumber: 'TEST-001',
        date: new Date().toLocaleString(),
        items: [{ name: 'Printer Test Item', quantity: 1, unitPrice: 0, total: 0 }],
        subtotal: 0,
        tax: 0,
        total: 0,
        footerNote: 'Hardware connection verified!',
      });
      toast('Test sent', 'ESC/POS test receipt sent to printer');
    } catch (err) {
      toast('Print failed', err instanceof Error ? err.message : 'Write failed', 'error');
    }
  };

  return (
    <>
      <Button
        type="button"
        variant={isConnected ? 'default' : 'outline'}
        className={className}
        onClick={() => setOpen(true)}
      >
        <Printer className="h-4 w-4" />
        {isConnected && connectedPrinter ? connectedPrinter.name : buttonLabel}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          {view === 'usb' ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7"
                      onClick={() => setView('main')}
                      aria-label="Back"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </Button>
                    <Usb className="h-5 w-5 text-emerald-600" />
                    Select USB Printer
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => void refreshUsbDevices()}
                    disabled={loadingUsbList}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingUsbList ? 'animate-spin' : ''}`} />
                    Refresh
                  </Button>
                </DialogTitle>
                <DialogDescription>
                  Choose a paired USB printer below, or scan to authorize a new USB thermal/label printer.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[var(--color-muted-foreground)]">
                    Detected / Authorized USB Devices
                  </div>

                  {loadingUsbList ? (
                    <div className="rounded-lg border p-6 text-center text-xs text-[var(--color-muted-foreground)]">
                      Checking connected USB devices…
                    </div>
                  ) : usbDevices.length === 0 ? (
                    <div className="rounded-lg border border-dashed p-5 text-center space-y-2">
                      <Usb className="h-7 w-7 mx-auto text-[var(--color-muted-foreground)]" />
                      <div className="text-sm font-medium">No paired USB printers yet</div>
                      <p className="text-xs text-[var(--color-muted-foreground)]">
                        Browsers require one-time permission to access a new USB printer. Click below to pair your device, and it will appear directly in this list for future sessions.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-56 overflow-auto">
                      {usbDevices.map((dev, idx) => {
                        const vid = dev.vendorId.toString(16).padStart(4, '0').toUpperCase();
                        const pid = dev.productId.toString(16).padStart(4, '0').toUpperCase();
                        const label =
                          dev.productName?.trim() ||
                          dev.manufacturerName?.trim() ||
                          `USB Printer (${vid}:${pid})`;
                        return (
                          <div
                            key={`${dev.vendorId}-${dev.productId}-${dev.serialNumber ?? idx}`}
                            className="flex items-center justify-between gap-3 rounded-lg border bg-white p-3"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-sm truncate">{label}</div>
                              <div className="text-[11px] font-mono text-[var(--color-muted-foreground)]">
                                VID:{vid} · PID:{pid}
                                {dev.serialNumber ? ` · SN:${dev.serialNumber}` : ''}
                              </div>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="accent"
                              disabled={busy}
                              onClick={() => void handleConnectExistingUsb(dev)}
                            >
                              Connect
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {lastError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 space-y-1">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      {lastError.message}
                    </div>
                    <p className="text-red-700">{lastError.userAction}</p>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 border-t pt-3">
                  <Button type="button" variant="outline" onClick={() => setView('main')}>
                    Back
                  </Button>
                  <Button
                    type="button"
                    variant="accent"
                    disabled={busy || !capabilities.webUsb}
                    onClick={() => void handlePairNewUsb()}
                  >
                    <Plus className="h-4 w-4" />
                    Pair New USB Device
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <Printer className="h-5 w-5" />
                    Printer Connection
                  </span>
                  <PrinterStatus />
                </DialogTitle>
                <DialogDescription>
                  Pair a Bluetooth or USB thermal receipt / label printer directly from your browser.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4">
                {!capabilities.secureContext && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                    Web Bluetooth and WebUSB require HTTPS (or localhost). Hardware pairing is disabled on insecure HTTP origins.
                  </div>
                )}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                  <div>
                    <div className="font-medium">Paper Details</div>
                    <div className="text-[11px] text-[var(--color-muted-foreground)]">
                      {paperPreset === 'label'
                        ? 'Label: 38 × 25 mm / 1.5" × 1"'
                        : 'Invoice: A4 (210 × 297 mm)'}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant={paperPreset === 'label' ? 'accent' : 'outline'}
                      onClick={() => setPaperPreset('label')}
                    >
                      Label (38 × 25 mm)
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={paperPreset === 'invoice' ? 'accent' : 'outline'}
                      onClick={() => setPaperPreset('invoice')}
                    >
                      Invoice (A4)
                    </Button>
                  </div>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto justify-start gap-3 p-3.5 text-left"
                    disabled={busy || !capabilities.webBluetooth}
                    onClick={() => void handleBluetooth()}
                  >
                    <Bluetooth className="h-5 w-5 shrink-0 text-blue-600" />
                    <div>
                      <div className="font-semibold">Connect via Bluetooth</div>
                      <div className="text-[11px] text-[var(--color-muted-foreground)]">
                        {capabilities.webBluetooth ? 'Pair nearby BLE thermal printer' : 'Unavailable in this browser'}
                      </div>
                    </div>
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    className="h-auto justify-start gap-3 p-3.5 text-left"
                    disabled={busy || !capabilities.webUsb}
                    onClick={handleOpenUsbSelector}
                  >
                    <Usb className="h-5 w-5 shrink-0 text-emerald-600" />
                    <div>
                      <div className="font-semibold">Connect via USB</div>
                      <div className="text-[11px] text-[var(--color-muted-foreground)]">
                        {capabilities.webUsb ? 'Choose or pair a USB printer' : 'Unavailable in this browser'}
                      </div>
                    </div>
                  </Button>
                </div>

                {lastError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 space-y-1">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      {lastError.message}
                    </div>
                    <p className="text-red-700">{lastError.userAction}</p>
                  </div>
                )}

                <div className="rounded-lg border bg-[var(--color-muted)]/30 p-3.5 space-y-2 text-xs">
                  <div className="font-semibold text-sm flex items-center gap-1.5">
                    {isConnected ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <XCircle className="h-4 w-4 text-[var(--color-muted-foreground)]" />
                    )}
                    Printer Details
                  </div>
                  {connectedPrinter ? (
                    <dl className="grid grid-cols-2 gap-y-1.5 gap-x-3">
                      <dt className="text-[var(--color-muted-foreground)]">Printer Name</dt>
                      <dd className="font-medium truncate">{connectedPrinter.name}</dd>
                      <dt className="text-[var(--color-muted-foreground)]">Connection Type</dt>
                      <dd className="uppercase font-mono">{connectedPrinter.type}</dd>
                      <dt className="text-[var(--color-muted-foreground)]">Device ID</dt>
                      <dd className="font-mono truncate">{connectedPrinter.id}</dd>
                      <dt className="text-[var(--color-muted-foreground)]">Paper Size</dt>
                      <dd>
                        {(connectedPrinter.paperPreset ?? 'invoice') === 'label'
                          ? 'Label (38 × 25 mm / 1.5" × 1")'
                          : 'Invoice (A4)'}
                      </dd>
                      <dt className="text-[var(--color-muted-foreground)]">Status</dt>
                      <dd className="capitalize font-medium text-emerald-700">{status}</dd>
                      <dt className="text-[var(--color-muted-foreground)]">Last Connected</dt>
                      <dd>{formatDateTime(connectedPrinter.lastConnectedAt)}</dd>
                    </dl>
                  ) : (
                    <p className="text-[var(--color-muted-foreground)]">
                      No active hardware printer connected.
                    </p>
                  )}

                  {isConnected && (
                    <div className="flex gap-2 pt-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="accent"
                        onClick={() => void handleTestReceipt()}
                      >
                        Print Test Receipt
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void disconnect()}
                      >
                        <Unplug className="h-3.5 w-3.5" />
                        Disconnect
                      </Button>
                    </div>
                  )}
                </div>

                {savedPrinters.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-[var(--color-muted-foreground)]">
                      Saved Printers
                    </div>
                    <div className="space-y-1.5 max-h-36 overflow-auto">
                      {savedPrinters.map((profile) => (
                        <div
                          key={profile.id}
                          className="flex items-center justify-between rounded-md border bg-white px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-medium truncate">{profile.name}</div>
                            <div className="text-[11px] text-[var(--color-muted-foreground)] uppercase">
                              {profile.type} · {formatDateTime(profile.lastConnectedAt)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void reconnect(profile)}
                              title="Reconnect"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => removeSavedPrinter(profile.id)}
                              title="Remove saved printer"
                            >
                              <Trash2 className="h-3.5 w-3.5 text-red-500" />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
