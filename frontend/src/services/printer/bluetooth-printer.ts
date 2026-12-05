import {
  PrinterError,
  type NavigatorWithHardware,
  type WebBluetoothCharacteristicLike,
  type WebBluetoothDeviceLike,
  type WebBluetoothServerLike,
} from '@/types/printer.types';

/**
 * Common BLE GATT service UUIDs used by thermal receipt & label printers
 * (Epson, Star, Xprinter, Rongta, Munbyn, Goojprt, Generic BLE SPP).
 */
export const THERMAL_BLE_OPTIONAL_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb', // Standard BLE Thermal Printer Service
  '0000ffe0-0000-1000-8000-00805f9b34fb', // HM-10 / Generic Serial over BLE
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Microchip Transparent UART (ISS)
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Star / Generic Printer GATT
  '0000ae30-0000-1000-8000-00805f9b34fb', // Cat/Pocket Thermal Printer
  '0000ff00-0000-1000-8000-00805f9b34fb', // Generic Vendor Service
];

const BLE_CHUNK_SIZE = 180; // Safe below default 512-byte ATT MTU
const CONNECTION_TIMEOUT_MS = 12_000;

export interface BluetoothPrinterSession {
  device: WebBluetoothDeviceLike;
  server: WebBluetoothServerLike;
  serviceUuid: string;
  characteristic: WebBluetoothCharacteristicLike;
  disconnectListener: () => void;
}

function getHardwareNavigator(): NavigatorWithHardware {
  return navigator as NavigatorWithHardware;
}

function withTimeout<T>(promise: Promise<T>, ms: number, errorMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(
        new PrinterError('CONNECTION_TIMEOUT', errorMessage, {
          userAction: 'Ensure the printer is powered on, in range, and not paired with another host.',
        })
      );
    }, ms);

    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function mapBluetoothError(err: unknown): PrinterError {
  if (err instanceof PrinterError) return err;
  const domErr = err as { name?: string; message?: string };
  const name = domErr?.name ?? '';
  const msg = domErr?.message ?? 'Bluetooth connection failed';

  if (name === 'NotFoundError') {
    return new PrinterError('PAIRING_CANCELLED', 'Bluetooth device selection was cancelled.', {
      userAction: 'Click "Connect via Bluetooth" and choose your thermal printer from the list.',
      cause: err,
    });
  }
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new PrinterError('PERMISSION_DENIED', 'Bluetooth permission was denied by the browser.', {
      userAction: 'Allow Bluetooth access in browser site settings and ensure HTTPS or localhost is used.',
      cause: err,
    });
  }
  if (name === 'NetworkError') {
    return new PrinterError('PRINTER_OFFLINE', 'Could not reach the Bluetooth printer.', {
      userAction: 'Move closer to the printer, power-cycle it, and try again.',
      cause: err,
    });
  }
  return new PrinterError('UNKNOWN_ERROR', msg, { cause: err });
}

async function discoverWritableCharacteristic(
  server: WebBluetoothServerLike,
  preferredServiceUuid?: string
): Promise<{ serviceUuid: string; characteristic: WebBluetoothCharacteristicLike }> {
  const candidates: string[] = preferredServiceUuid
    ? [preferredServiceUuid, ...THERMAL_BLE_OPTIONAL_SERVICES.filter((u) => u !== preferredServiceUuid)]
    : THERMAL_BLE_OPTIONAL_SERVICES;

  // 1. Try known thermal printer services first
  for (const serviceUuid of candidates) {
    try {
      const service = await server.getPrimaryService(serviceUuid);
      const characteristics = await service.getCharacteristics();
      const writable = characteristics.find(
        (c) => c.properties.writeWithoutResponse || c.properties.write
      );
      if (writable) {
        return { serviceUuid: service.uuid, characteristic: writable };
      }
    } catch {
      // Service not present on this device; continue probing
    }
  }

  // 2. Fallback: enumerate all primary services exposed by the printer
  try {
    const services = await server.getPrimaryServices();
    for (const service of services) {
      const characteristics = await service.getCharacteristics();
      const writable = characteristics.find(
        (c) => c.properties.writeWithoutResponse || c.properties.write
      );
      if (writable) {
        return { serviceUuid: service.uuid, characteristic: writable };
      }
    }
  } catch {
    // Ignore enumeration error; handled below
  }

  throw new PrinterError(
    'SERVICE_UNAVAILABLE',
    'No writable GATT print characteristic was found on this Bluetooth device.',
    {
      recoverable: false,
      userAction:
        'Verify this is a BLE thermal printer (classic Bluetooth SPP-only printers require a USB cable or desktop bridge).',
    }
  );
}

/**
 * Opens the browser's native Nearby Bluetooth Devices picker, pairs with the
 * selected thermal printer, connects via GATT, and discovers the write characteristic.
 */
export async function connectBluetoothPrinter(options?: {
  onDisconnected?: () => void;
  existingDevice?: WebBluetoothDeviceLike;
  preferredServiceUuid?: string;
}): Promise<BluetoothPrinterSession> {
  const nav = getHardwareNavigator();
  if (!nav.bluetooth) {
    throw new PrinterError(
      'BLUETOOTH_UNAVAILABLE',
      'Web Bluetooth is not supported in this browser or context.',
      {
        recoverable: false,
        userAction: 'Use Google Chrome or Microsoft Edge over HTTPS (or localhost).',
      }
    );
  }

  try {
    const device =
      options?.existingDevice ??
      (await nav.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: THERMAL_BLE_OPTIONAL_SERVICES,
      }));

    if (!device.gatt) {
      throw new PrinterError(
        'SERVICE_UNAVAILABLE',
        'Selected Bluetooth device does not expose a GATT server.',
        { recoverable: false }
      );
    }

    const server = await withTimeout(
      device.gatt.connect(),
      CONNECTION_TIMEOUT_MS,
      'Timed out while connecting to the Bluetooth printer.'
    );

    const { serviceUuid, characteristic } = await discoverWritableCharacteristic(
      server,
      options?.preferredServiceUuid
    );

    const disconnectListener = () => {
      options?.onDisconnected?.();
    };
    device.addEventListener('gattserverdisconnected', disconnectListener);

    return {
      device,
      server,
      serviceUuid,
      characteristic,
      disconnectListener,
    };
  } catch (err) {
    throw mapBluetoothError(err);
  }
}

/**
 * Attempts to restore a previously permitted Bluetooth printer via
 * `navigator.bluetooth.getDevices()` without showing a picker.
 */
export async function findAuthorizedBluetoothDevice(
  deviceId: string
): Promise<WebBluetoothDeviceLike | null> {
  const nav = getHardwareNavigator();
  if (!nav.bluetooth?.getDevices) return null;
  try {
    const devices = await nav.bluetooth.getDevices();
    return devices.find((d) => d.id === deviceId) ?? null;
  } catch {
    return null;
  }
}

/**
 * Writes raw ESC/POS or TSPL bytes over BLE in MTU-safe chunks with retry support.
 */
export async function writeBluetoothBytes(
  session: BluetoothPrinterSession,
  payload: Uint8Array,
  maxRetries = 2
): Promise<void> {
  if (!session.server.connected) {
    throw new PrinterError('DEVICE_DISCONNECTED', 'Bluetooth printer is disconnected.', {
      userAction: 'Click Reconnect or pair the printer again.',
    });
  }

  for (let offset = 0; offset < payload.length; offset += BLE_CHUNK_SIZE) {
    const chunk = payload.slice(offset, offset + BLE_CHUNK_SIZE);
    let lastError: unknown;
    let written = false;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        if (
          session.characteristic.properties.writeWithoutResponse &&
          session.characteristic.writeValueWithoutResponse
        ) {
          await session.characteristic.writeValueWithoutResponse(chunk);
        } else if (session.characteristic.writeValueWithResponse) {
          await session.characteristic.writeValueWithResponse(chunk);
        } else if (session.characteristic.writeValue) {
          await session.characteristic.writeValue(chunk);
        } else {
          throw new PrinterError('WRITE_FAILURE', 'Characteristic does not support writing.');
        }
        written = true;
        break;
      } catch (err) {
        lastError = err;
        await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
      }
    }

    if (!written) {
      throw new PrinterError('WRITE_FAILURE', 'Failed to transmit data to Bluetooth printer.', {
        userAction: 'Ensure the printer has paper, is powered on, and is within range.',
        cause: lastError,
      });
    }

    // Small pacing delay prevents BLE buffer overflow on low-cost thermal printers
    await new Promise((r) => setTimeout(r, 15));
  }
}
