import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { printerManager } from '@/services/printer/printer-manager';
import type {
  LabelData,
  PrinterError,
  PrinterKind,
  PrinterPaperPreset,
  PrinterStateSnapshot,
  ReceiptData,
  SavedPrinterProfile,
  WebUsbDeviceLike,
} from '@/types/printer.types';

export interface PrinterContextValue extends PrinterStateSnapshot {
  isConnected: boolean;
  connectBluetoothPrinter: (options?: {
    kind?: PrinterKind;
    paperWidthMm?: 58 | 80;
    paperPreset?: PrinterPaperPreset;
  }) => Promise<SavedPrinterProfile>;
  connectUSBPrinter: (options?: {
    kind?: PrinterKind;
    paperWidthMm?: 58 | 80;
    paperPreset?: PrinterPaperPreset;
    existingDevice?: WebUsbDeviceLike;
  }) => Promise<SavedPrinterProfile>;
  listAuthorizedUsbDevices: () => Promise<WebUsbDeviceLike[]>;
  disconnect: () => Promise<void>;
  reconnect: (profile?: SavedPrinterProfile | null) => Promise<SavedPrinterProfile>;
  printReceipt: (data: ReceiptData) => Promise<void>;
  printLabel: (data: LabelData) => Promise<void>;
  setPreferredPrinter: (printerId: string) => void;
  removeSavedPrinter: (printerId: string) => void;
  clearError: () => void;
}

export const PrinterContext = createContext<PrinterContextValue | null>(null);

export function PrinterProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<PrinterStateSnapshot>(() =>
    printerManager.getSnapshot()
  );
  const [dismissedError, setDismissedError] = useState<PrinterError | null>(null);

  useEffect(() => {
    const unsubscribe = printerManager.subscribe((next) => {
      setSnapshot(next);
      if (next.lastError !== dismissedError) {
        setDismissedError(null);
      }
    });
    void printerManager.restorePrinter();
    return unsubscribe;
  }, []);

  const value: PrinterContextValue = {
    ...snapshot,
    lastError: snapshot.lastError === dismissedError ? null : snapshot.lastError,
    isConnected: snapshot.status === 'connected',
    connectBluetoothPrinter: (opts) => printerManager.connectBluetoothPrinter(opts),
    connectUSBPrinter: (opts) => printerManager.connectUSBPrinter(opts),
    listAuthorizedUsbDevices: () => printerManager.listAuthorizedUsbDevices(),
    disconnect: () => printerManager.disconnect(),
    reconnect: (profile) => printerManager.reconnect(profile),
    printReceipt: (data) => printerManager.printReceipt(data),
    printLabel: (data) => printerManager.printLabel(data),
    setPreferredPrinter: (id) => printerManager.setPreferredPrinter(id),
    removeSavedPrinter: (id) => printerManager.removeSavedPrinter(id),
    clearError: () => setDismissedError(snapshot.lastError),
  };

  return <PrinterContext.Provider value={value}>{children}</PrinterContext.Provider>;
}

export function usePrinter(): PrinterContextValue {
  const ctx = useContext(PrinterContext);
  if (!ctx) {
    throw new Error('usePrinter must be used inside a <PrinterProvider>.');
  }
  return ctx;
}
