export type PrinterConnectionType = 'bluetooth' | 'usb';

export type PrinterConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export type PrinterKind = 'receipt' | 'label' | 'both';

export type ReceiptPaperWidth = 58 | 80;

export type PrinterPaperPreset = 'label' | 'invoice';

export type PrinterErrorCode =
  | 'BLUETOOTH_UNAVAILABLE'
  | 'WEBUSB_UNAVAILABLE'
  | 'UNSUPPORTED_BROWSER'
  | 'PERMISSION_DENIED'
  | 'PAIRING_CANCELLED'
  | 'DEVICE_DISCONNECTED'
  | 'DEVICE_BUSY'
  | 'PRINTER_OFFLINE'
  | 'CONNECTION_TIMEOUT'
  | 'WRITE_FAILURE'
  | 'SERVICE_UNAVAILABLE'
  | 'UNKNOWN_ERROR';

export class PrinterError extends Error {
  public readonly code: PrinterErrorCode;
  public readonly recoverable: boolean;
  public readonly userAction: string;
  public readonly cause?: unknown;

  constructor(
    code: PrinterErrorCode,
    message: string,
    options?: { recoverable?: boolean; userAction?: string; cause?: unknown }
  ) {
    super(message);
    this.name = 'PrinterError';
    this.code = code;
    this.recoverable = options?.recoverable ?? true;
    this.userAction = options?.userAction ?? 'Check printer power and connection, then try again.';
    this.cause = options?.cause;
  }
}

export interface BrowserPrinterCapabilities {
  webBluetooth: boolean;
  webUsb: boolean;
  secureContext: boolean;
  isElectron: boolean;
}

export interface SavedPrinterProfile {
  id: string;
  name: string;
  type: PrinterConnectionType;
  kind: PrinterKind;
  lastConnectedAt: string;
  paperWidthMm?: ReceiptPaperWidth;
  paperPreset?: PrinterPaperPreset;
  vendorId?: number;
  productId?: number;
  serialNumber?: string;
  serviceUuid?: string;
  characteristicUuid?: string;
  preferred?: boolean;
}

export interface PrinterStateSnapshot {
  status: PrinterConnectionStatus;
  connectedPrinter: SavedPrinterProfile | null;
  savedPrinters: SavedPrinterProfile[];
  lastError: PrinterError | null;
  capabilities: BrowserPrinterCapabilities;
  lastHealthCheckAt: string | null;
}

export interface ReceiptItem {
  name: string;
  quantity: number;
  unitPrice: number;
  total: number;
  sku?: string;
}

export interface ReceiptData {
  storeName: string;
  storeAddress?: string;
  storePhone?: string;
  gstin?: string;
  invoiceNumber: string;
  date: string;
  items: ReceiptItem[];
  subtotal: number;
  discount?: number;
  tax: number;
  total: number;
  paymentMode?: string;
  qrCode?: string;
  barcode?: string;
  footerNote?: string;
  paperWidthMm?: ReceiptPaperWidth;
}

export type LabelPreset = '38x25mm' | 'shipping' | 'product' | 'inventory';

export interface LabelData {
  preset?: LabelPreset;
  widthMm?: number;
  heightMm?: number;
  gapMm?: number;
  productName: string;
  sku: string;
  barcode?: string;
  qrCode?: string;
  price?: number | string;
  currencySymbol?: string;
  date?: string;
  copies?: number;
}

// ---------------------------------------------------------------------------
// Minimal Web Bluetooth & WebUSB structural types (ensures strict TS support
// without requiring extra @types packages).
// ---------------------------------------------------------------------------

export interface WebBluetoothCharacteristicLike {
  uuid: string;
  properties: {
    write: boolean;
    writeWithoutResponse: boolean;
  };
  writeValueWithResponse?(value: BufferSource): Promise<void>;
  writeValueWithoutResponse?(value: BufferSource): Promise<void>;
  writeValue?(value: BufferSource): Promise<void>;
}

export interface WebBluetoothServiceLike {
  uuid: string;
  getCharacteristics(): Promise<WebBluetoothCharacteristicLike[]>;
}

export interface WebBluetoothServerLike {
  connected: boolean;
  connect(): Promise<WebBluetoothServerLike>;
  disconnect(): void;
  getPrimaryServices(): Promise<WebBluetoothServiceLike[]>;
  getPrimaryService(service: string): Promise<WebBluetoothServiceLike>;
}

export interface WebBluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: WebBluetoothServerLike;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

export interface WebUsbEndpointLike {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
  packetSize: number;
}

export interface WebUsbAlternateInterfaceLike {
  interfaceClass: number;
  endpoints: WebUsbEndpointLike[];
}

export interface WebUsbInterfaceLike {
  interfaceNumber: number;
  alternates: WebUsbAlternateInterfaceLike[];
}

export interface WebUsbConfigurationLike {
  configurationValue: number;
  interfaces: WebUsbInterfaceLike[];
}

export interface WebUsbDeviceLike {
  vendorId: number;
  productId: number;
  manufacturerName?: string;
  productName?: string;
  serialNumber?: string;
  opened: boolean;
  configuration: WebUsbConfigurationLike | null;
  configurations: WebUsbConfigurationLike[];
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  releaseInterface(interfaceNumber: number): Promise<void>;
  transferOut(endpointNumber: number, data: BufferSource): Promise<{ status: string; bytesWritten: number }>;
}

export interface NavigatorWithHardware extends Navigator {
  bluetooth?: {
    requestDevice(options: {
      filters?: Array<{ services?: string[]; namePrefix?: string }>;
      optionalServices?: string[];
      acceptAllDevices?: boolean;
    }): Promise<WebBluetoothDeviceLike>;
    getDevices?(): Promise<WebBluetoothDeviceLike[]>;
  };
  usb?: {
    requestDevice(options: {
      filters: Array<{ vendorId?: number; productId?: number; classCode?: number }>;
    }): Promise<WebUsbDeviceLike>;
    getDevices(): Promise<WebUsbDeviceLike[]>;
    addEventListener(type: string, listener: (event: { device: WebUsbDeviceLike }) => void): void;
    removeEventListener(type: string, listener: (event: { device: WebUsbDeviceLike }) => void): void;
  };
}
