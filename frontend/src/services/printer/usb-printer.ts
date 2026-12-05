import {
  PrinterError,
  type NavigatorWithHardware,
  type WebUsbDeviceLike,
} from '@/types/printer.types';

/** USB Printer Class (0x07) plus common thermal printer vendor IDs. */
const USB_PRINTER_CLASS = 0x07;
const USB_CHUNK_SIZE = 4096;

export interface UsbPrinterSession {
  device: WebUsbDeviceLike;
  interfaceNumber: number;
  endpointOut: number;
  disconnectListener: (event: { device: WebUsbDeviceLike }) => void;
}

function getHardwareNavigator(): NavigatorWithHardware {
  return navigator as NavigatorWithHardware;
}

function mapUsbError(err: unknown): PrinterError {
  if (err instanceof PrinterError) return err;
  const domErr = err as { name?: string; message?: string };
  const name = domErr?.name ?? '';
  const msg = domErr?.message ?? 'USB printer connection failed';

  if (name === 'NotFoundError') {
    return new PrinterError('PAIRING_CANCELLED', 'No USB printer was selected.', {
      userAction: 'Click "Connect via USB" and select your thermal or label printer.',
      cause: err,
    });
  }
  if (name === 'SecurityError' || name === 'NotAllowedError') {
    return new PrinterError('PERMISSION_DENIED', 'USB device access was denied.', {
      userAction: 'Allow USB permissions for this site and ensure you are on HTTPS or localhost.',
      cause: err,
    });
  }
  if (name === 'NetworkError' || /claimInterface|busy|in use/i.test(msg)) {
    return new PrinterError(
      'DEVICE_BUSY',
      'USB printer interface is busy or claimed by an OS driver.',
      {
        userAction:
          'Close other printing apps. On Windows, WebUSB requires a WinUSB driver (via Zadig) if the native spooler locks the interface.',
        cause: err,
      }
    );
  }
  return new PrinterError('UNKNOWN_ERROR', msg, { cause: err });
}

function findOutEndpoint(device: WebUsbDeviceLike): {
  interfaceNumber: number;
  endpointOut: number;
} {
  const config = device.configuration ?? device.configurations[0];
  if (!config) {
    throw new PrinterError('SERVICE_UNAVAILABLE', 'USB device has no active configuration.');
  }

  // Prefer USB Printer Class (0x07) interfaces first, then vendor-specific (0xFF)
  const sortedInterfaces = [...config.interfaces].sort((a, b) => {
    const aIsPrinter = a.alternates.some((alt) => alt.interfaceClass === USB_PRINTER_CLASS) ? 0 : 1;
    const bIsPrinter = b.alternates.some((alt) => alt.interfaceClass === USB_PRINTER_CLASS) ? 0 : 1;
    return aIsPrinter - bIsPrinter;
  });

  for (const iface of sortedInterfaces) {
    for (const alt of iface.alternates) {
      const outEp = alt.endpoints.find(
        (ep) => ep.direction === 'out' && (ep.type === 'bulk' || ep.type === 'interrupt')
      );
      if (outEp) {
        return {
          interfaceNumber: iface.interfaceNumber,
          endpointOut: outEp.endpointNumber,
        };
      }
    }
  }

  throw new PrinterError(
    'SERVICE_UNAVAILABLE',
    'No bulk/interrupt OUT endpoint found on the selected USB device.',
    { recoverable: false }
  );
}

/**
 * Opens the browser's USB device picker, opens the selected thermal/label
 * printer, selects configuration 1, and claims the bulk-OUT interface.
 */
export async function connectUSBPrinter(options?: {
  onDisconnected?: () => void;
  existingDevice?: WebUsbDeviceLike;
}): Promise<UsbPrinterSession> {
  const nav = getHardwareNavigator();
  if (!nav.usb) {
    throw new PrinterError(
      'WEBUSB_UNAVAILABLE',
      'WebUSB is not supported in this browser or context.',
      {
        recoverable: false,
        userAction: 'Use Google Chrome or Microsoft Edge over HTTPS (or localhost).',
      }
    );
  }

  try {
    const device =
      options?.existingDevice ??
      (await nav.usb.requestDevice({
        filters: [],
      }));

    if (!device.opened) {
      await device.open();
    }

    if (!device.configuration && device.configurations.length > 0) {
      await device.selectConfiguration(device.configurations[0].configurationValue);
    }

    const { interfaceNumber, endpointOut } = findOutEndpoint(device);
    await device.claimInterface(interfaceNumber);

    const disconnectListener = (event: { device: WebUsbDeviceLike }) => {
      if (event.device === device) {
        options?.onDisconnected?.();
      }
    };
    nav.usb.addEventListener('disconnect', disconnectListener);

    return {
      device,
      interfaceNumber,
      endpointOut,
      disconnectListener,
    };
  } catch (err) {
    throw mapUsbError(err);
  }
}

/**
 * Lists all USB devices the user has previously authorized for this origin
 * without triggering the browser's native popup.
 */
export async function listAuthorizedUsbDevices(): Promise<WebUsbDeviceLike[]> {
  const nav = getHardwareNavigator();
  if (!nav.usb) return [];
  try {
    return await nav.usb.getDevices();
  } catch {
    return [];
  }
}

/**
 * Finds a previously authorized USB printer via `navigator.usb.getDevices()`.
 */
export async function findAuthorizedUsbDevice(
  vendorId?: number,
  productId?: number,
  serialNumber?: string
): Promise<WebUsbDeviceLike | null> {
  const nav = getHardwareNavigator();
  if (!nav.usb || vendorId === undefined || productId === undefined) return null;
  try {
    const devices = await nav.usb.getDevices();
    return (
      devices.find(
        (d) =>
          d.vendorId === vendorId &&
          d.productId === productId &&
          (!serialNumber || d.serialNumber === serialNumber)
      ) ?? null
    );
  } catch {
    return null;
  }
}

/**
 * Sends raw ESC/POS or TSPL bytes over USB bulk OUT transfer with chunking & retries.
 */
export async function writeUsbBytes(
  session: UsbPrinterSession,
  payload: Uint8Array,
  maxRetries = 2
): Promise<void> {
  if (!session.device.opened) {
    throw new PrinterError('DEVICE_DISCONNECTED', 'USB printer is not open.', {
      userAction: 'Reconnect the USB cable and click Reconnect.',
    });
  }

  for (let offset = 0; offset < payload.length; offset += USB_CHUNK_SIZE) {
    const chunk = payload.slice(offset, offset + USB_CHUNK_SIZE);
    let lastError: unknown;
    let transferred = false;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      try {
        const res = await session.device.transferOut(session.endpointOut, chunk);
        if (res.status !== 'ok') {
          throw new PrinterError('WRITE_FAILURE', `USB transfer returned status: ${res.status}`);
        }
        transferred = true;
        break;
      } catch (err) {
        lastError = err;
        await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
      }
    }

    if (!transferred) {
      throw new PrinterError('WRITE_FAILURE', 'Failed to send print data over USB.', {
        userAction: 'Check the USB cable and printer power, then retry.',
        cause: lastError,
      });
    }
  }
}
