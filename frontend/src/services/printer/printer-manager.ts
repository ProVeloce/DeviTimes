import {
  PrinterError,
  type BrowserPrinterCapabilities,
  type LabelData,
  type NavigatorWithHardware,
  type PrinterConnectionStatus,
  type PrinterKind,
  type PrinterPaperPreset,
  type PrinterStateSnapshot,
  type ReceiptData,
  type SavedPrinterProfile,
  type WebUsbDeviceLike,
} from '@/types/printer.types';
import { buildEscPosReceipt } from '@/utils/escpos';
import { buildTsplLabel } from '@/utils/tspl';
import {
  connectBluetoothPrinter,
  findAuthorizedBluetoothDevice,
  writeBluetoothBytes,
  type BluetoothPrinterSession,
} from '@/services/printer/bluetooth-printer';
import {
  connectUSBPrinter,
  findAuthorizedUsbDevice,
  listAuthorizedUsbDevices,
  writeUsbBytes,
  type UsbPrinterSession,
} from '@/services/printer/usb-printer';

const STORAGE_KEY_PROFILES = 'devi_printer_profiles_v1';
const STORAGE_KEY_PREFERRED = 'devi_preferred_printer_id_v1';

type StateListener = (snapshot: PrinterStateSnapshot) => void;

export class PrinterManager {
  private status: PrinterConnectionStatus = 'disconnected';
  private connectedPrinter: SavedPrinterProfile | null = null;
  private savedPrinters: SavedPrinterProfile[] = [];
  private lastError: PrinterError | null = null;
  private lastHealthCheckAt: string | null = null;

  private btSession: BluetoothPrinterSession | null = null;
  private usbSession: UsbPrinterSession | null = null;
  private healthTimer: number | null = null;
  private reconnectAttempts = 0;
  private readonly maxReconnectAttempts = 3;
  private readonly listeners = new Set<StateListener>();

  constructor() {
    this.savedPrinters = this.loadSavedProfiles();
  }

  public getCapabilities(): BrowserPrinterCapabilities {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') {
      return { webBluetooth: false, webUsb: false, secureContext: false, isElectron: false };
    }
    const nav = navigator as NavigatorWithHardware;
    return {
      webBluetooth: Boolean(nav.bluetooth),
      webUsb: Boolean(nav.usb),
      secureContext: Boolean(window.isSecureContext),
      isElectron: Boolean((window as Window & { electronAPI?: unknown }).electronAPI),
    };
  }

  public getStatus(): PrinterConnectionStatus {
    return this.status;
  }

  public getConnectedPrinter(): SavedPrinterProfile | null {
    return this.connectedPrinter;
  }

  public getSnapshot(): PrinterStateSnapshot {
    return {
      status: this.status,
      connectedPrinter: this.connectedPrinter,
      savedPrinters: this.savedPrinters,
      lastError: this.lastError,
      capabilities: this.getCapabilities(),
      lastHealthCheckAt: this.lastHealthCheckAt,
    };
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private setError(err: unknown): PrinterError {
    const mapped =
      err instanceof PrinterError
        ? err
        : new PrinterError('UNKNOWN_ERROR', err instanceof Error ? err.message : 'Printer error', {
            cause: err,
          });
    this.lastError = mapped;
    this.status = 'error';
    this.emit();
    return mapped;
  }

  public async connectBluetoothPrinter(options?: {
    kind?: PrinterKind;
    paperWidthMm?: 58 | 80;
    paperPreset?: PrinterPaperPreset;
  }): Promise<SavedPrinterProfile> {
    await this.disconnect({ preserveError: false });
    this.status = 'connecting';
    this.lastError = null;
    this.emit();

    try {
      const session = await connectBluetoothPrinter({
        onDisconnected: () => this.handleUnexpectedDisconnect('bluetooth'),
      });
      this.btSession = session;

      const profile: SavedPrinterProfile = {
        id: session.device.id,
        name: session.device.name?.trim() || 'Bluetooth Thermal Printer',
        type: 'bluetooth',
        kind: options?.kind ?? (options?.paperPreset === 'label' ? 'label' : 'receipt'),
        paperWidthMm: options?.paperWidthMm ?? 80,
        paperPreset: options?.paperPreset ?? 'invoice',
        serviceUuid: session.serviceUuid,
        characteristicUuid: session.characteristic.uuid,
        lastConnectedAt: new Date().toISOString(),
        preferred: true,
      };

      this.connectedPrinter = profile;
      this.status = 'connected';
      this.reconnectAttempts = 0;
      this.savePrinter(profile);
      this.startHealthMonitor();
      this.emit();
      return profile;
    } catch (err) {
      throw this.setError(err);
    }
  }

  public async listAuthorizedUsbDevices(): Promise<WebUsbDeviceLike[]> {
    return listAuthorizedUsbDevices();
  }

  public async connectUSBPrinter(options?: {
    kind?: PrinterKind;
    paperWidthMm?: 58 | 80;
    paperPreset?: PrinterPaperPreset;
    existingDevice?: WebUsbDeviceLike;
  }): Promise<SavedPrinterProfile> {
    await this.disconnect({ preserveError: false });
    this.status = 'connecting';
    this.lastError = null;
    this.emit();

    try {
      const session = await connectUSBPrinter({
        existingDevice: options?.existingDevice,
        onDisconnected: () => this.handleUnexpectedDisconnect('usb'),
      });
      this.usbSession = session;

      const dev = session.device;
      const profileId = `usb:${dev.vendorId}:${dev.productId}:${dev.serialNumber ?? 'default'}`;
      const profile: SavedPrinterProfile = {
        id: profileId,
        name: dev.productName?.trim() || dev.manufacturerName?.trim() || 'USB Thermal Printer',
        type: 'usb',
        kind: options?.kind ?? (options?.paperPreset === 'label' ? 'label' : 'receipt'),
        paperWidthMm: options?.paperWidthMm ?? 80,
        paperPreset: options?.paperPreset ?? 'invoice',
        vendorId: dev.vendorId,
        productId: dev.productId,
        serialNumber: dev.serialNumber,
        lastConnectedAt: new Date().toISOString(),
        preferred: true,
      };

      this.connectedPrinter = profile;
      this.status = 'connected';
      this.reconnectAttempts = 0;
      this.savePrinter(profile);
      this.startHealthMonitor();
      this.emit();
      return profile;
    } catch (err) {
      throw this.setError(err);
    }
  }

  public async disconnect(options?: { preserveError?: boolean }): Promise<void> {
    this.stopHealthMonitor();

    if (this.btSession) {
      try {
        this.btSession.device.removeEventListener(
          'gattserverdisconnected',
          this.btSession.disconnectListener
        );
        if (this.btSession.server.connected) {
          this.btSession.server.disconnect();
        }
      } catch {
        // Ignore cleanup errors
      }
      this.btSession = null;
    }

    if (this.usbSession) {
      try {
        const nav = navigator as NavigatorWithHardware;
        nav.usb?.removeEventListener('disconnect', this.usbSession.disconnectListener);
        if (this.usbSession.device.opened) {
          await this.usbSession.device
            .releaseInterface(this.usbSession.interfaceNumber)
            .catch(() => undefined);
          await this.usbSession.device.close().catch(() => undefined);
        }
      } catch {
        // Ignore cleanup errors
      }
      this.usbSession = null;
    }

    this.connectedPrinter = null;
    this.status = 'disconnected';
    if (!options?.preserveError) {
      this.lastError = null;
    }
    this.emit();
  }

  private handleUnexpectedDisconnect(type: 'bluetooth' | 'usb'): void {
    const previous = this.connectedPrinter;
    if (!previous || previous.type !== type) return;

    this.btSession = null;
    this.usbSession = null;
    this.stopHealthMonitor();

    if (this.reconnectAttempts < this.maxReconnectAttempts) {
      this.status = 'reconnecting';
      this.emit();
      this.reconnectAttempts += 1;
      window.setTimeout(() => {
        void this.reconnect(previous).catch(() => {
          this.status = 'disconnected';
          this.emit();
        });
      }, 1000 * this.reconnectAttempts);
    } else {
      this.connectedPrinter = null;
      this.status = 'disconnected';
      this.lastError = new PrinterError(
        'DEVICE_DISCONNECTED',
        `${previous.name} disconnected unexpectedly.`
      );
      this.emit();
    }
  }

  public async reconnect(profile?: SavedPrinterProfile | null): Promise<SavedPrinterProfile> {
    const target = profile ?? this.connectedPrinter ?? this.getPreferredSavedPrinter();
    if (!target) {
      throw new PrinterError('SERVICE_UNAVAILABLE', 'No saved printer profile found to reconnect.');
    }

    this.status = 'reconnecting';
    this.lastError = null;
    this.emit();

    try {
      if (target.type === 'bluetooth') {
        const existingDevice = await findAuthorizedBluetoothDevice(target.id);
        const session = await connectBluetoothPrinter({
          existingDevice: existingDevice ?? undefined,
          preferredServiceUuid: target.serviceUuid,
          onDisconnected: () => this.handleUnexpectedDisconnect('bluetooth'),
        });
        this.btSession = session;
      } else {
        const existingDevice = await findAuthorizedUsbDevice(
          target.vendorId,
          target.productId,
          target.serialNumber
        );
        const session = await connectUSBPrinter({
          existingDevice: existingDevice ?? undefined,
          onDisconnected: () => this.handleUnexpectedDisconnect('usb'),
        });
        this.usbSession = session;
      }

      const updated: SavedPrinterProfile = {
        ...target,
        lastConnectedAt: new Date().toISOString(),
      };
      this.connectedPrinter = updated;
      this.status = 'connected';
      this.reconnectAttempts = 0;
      this.savePrinter(updated);
      this.startHealthMonitor();
      this.emit();
      return updated;
    } catch (err) {
      throw this.setError(err);
    }
  }

  public savePrinter(profile: SavedPrinterProfile): void {
    const next = [profile, ...this.savedPrinters.filter((p) => p.id !== profile.id)].slice(0, 10);
    this.savedPrinters = next;
    try {
      window.localStorage.setItem(STORAGE_KEY_PROFILES, JSON.stringify(next));
      if (profile.preferred) {
        window.localStorage.setItem(STORAGE_KEY_PREFERRED, profile.id);
      }
    } catch {
      // Ignore storage quota issues
    }
    this.emit();
  }

  public setPreferredPrinter(printerId: string): void {
    this.savedPrinters = this.savedPrinters.map((p) => ({
      ...p,
      preferred: p.id === printerId,
    }));
    try {
      window.localStorage.setItem(STORAGE_KEY_PROFILES, JSON.stringify(this.savedPrinters));
      window.localStorage.setItem(STORAGE_KEY_PREFERRED, printerId);
    } catch {
      // Ignore storage errors
    }
    this.emit();
  }

  public removeSavedPrinter(printerId: string): void {
    this.savedPrinters = this.savedPrinters.filter((p) => p.id !== printerId);
    try {
      window.localStorage.setItem(STORAGE_KEY_PROFILES, JSON.stringify(this.savedPrinters));
    } catch {
      // Ignore storage errors
    }
    this.emit();
  }

  private loadSavedProfiles(): SavedPrinterProfile[] {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY_PROFILES);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as SavedPrinterProfile[]) : [];
    } catch {
      return [];
    }
  }

  public getPreferredSavedPrinter(): SavedPrinterProfile | null {
    if (typeof window === 'undefined') return null;
    const preferredId = window.localStorage.getItem(STORAGE_KEY_PREFERRED);
    return (
      this.savedPrinters.find((p) => p.id === preferredId) ??
      this.savedPrinters.find((p) => p.preferred) ??
      this.savedPrinters[0] ??
      null
    );
  }

  /**
   * Restores the previously paired printer on startup without triggering a picker.
   * Note: Web Bluetooth `getDevices()` requires the browser flag or prior permission;
   * WebUSB `getDevices()` works automatically for previously granted devices.
   */
  public async restorePrinter(): Promise<SavedPrinterProfile | null> {
    const preferred = this.getPreferredSavedPrinter();
    if (!preferred) return null;

    try {
      if (preferred.type === 'usb') {
        const usbDev = await findAuthorizedUsbDevice(
          preferred.vendorId,
          preferred.productId,
          preferred.serialNumber
        );
        if (!usbDev) return null;
        return await this.reconnect(preferred);
      }

      const btDev = await findAuthorizedBluetoothDevice(preferred.id);
      if (!btDev) return null;
      return await this.reconnect(preferred);
    } catch {
      // Silent restore failure leaves state disconnected rather than throwing on boot
      this.status = 'disconnected';
      this.emit();
      return null;
    }
  }

  public async sendRawBytes(payload: Uint8Array): Promise<void> {
    if (this.status !== 'connected' || !this.connectedPrinter) {
      throw new PrinterError(
        'PRINTER_OFFLINE',
        'No printer is currently connected.',
        { userAction: 'Click "Connect Printer" to pair a Bluetooth or USB printer first.' }
      );
    }

    if (this.connectedPrinter.type === 'bluetooth' && this.btSession) {
      await writeBluetoothBytes(this.btSession, payload);
      return;
    }
    if (this.connectedPrinter.type === 'usb' && this.usbSession) {
      await writeUsbBytes(this.usbSession, payload);
      return;
    }

    throw new PrinterError('DEVICE_DISCONNECTED', 'Active printer session is missing.');
  }

  public async printReceipt(data: ReceiptData): Promise<void> {
    const paperWidthMm = data.paperWidthMm ?? this.connectedPrinter?.paperWidthMm ?? 80;
    const bytes = buildEscPosReceipt({ ...data, paperWidthMm });
    await this.sendRawBytes(bytes);
  }

  public async printLabel(data: LabelData): Promise<void> {
    const bytes = buildTsplLabel(data);
    await this.sendRawBytes(bytes);
  }

  private startHealthMonitor(): void {
    this.stopHealthMonitor();
    this.healthTimer = window.setInterval(() => {
      this.lastHealthCheckAt = new Date().toISOString();
      if (this.btSession && !this.btSession.server.connected) {
        this.handleUnexpectedDisconnect('bluetooth');
      } else if (this.usbSession && !this.usbSession.device.opened) {
        this.handleUnexpectedDisconnect('usb');
      } else {
        this.emit();
      }
    }, 10_000);
  }

  private stopHealthMonitor(): void {
    if (this.healthTimer !== null) {
      window.clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
  }

  public destroy(): void {
    void this.disconnect();
    this.listeners.clear();
  }
}

export const printerManager = new PrinterManager();
