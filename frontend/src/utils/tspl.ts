import type { LabelData, LabelPreset } from '@/types/printer.types';

const textEncoder = new TextEncoder();

function escapeTsplString(value: string): string {
  return value.replaceAll('"', '\\"').replace(/[\r\n]+/g, ' ').trim();
}

function resolveDimensions(preset: LabelPreset, data: LabelData) {
  switch (preset) {
    case '38x25mm':
      return { widthMm: 38, heightMm: 25, gapMm: 2 };
    case 'shipping':
      return { widthMm: data.widthMm ?? 100, heightMm: data.heightMm ?? 150, gapMm: data.gapMm ?? 3 };
    case 'inventory':
      return { widthMm: data.widthMm ?? 50, heightMm: data.heightMm ?? 25, gapMm: data.gapMm ?? 2 };
    case 'product':
    default:
      return { widthMm: data.widthMm ?? 50, heightMm: data.heightMm ?? 30, gapMm: data.gapMm ?? 2 };
  }
}

/**
 * Generates TSPL2 label commands for thermal label printers (TSC, Zebra-TSPL, Xprinter, etc.).
 * Supports 38 x 25 mm watch/clock labels (QR left, code/details right) as well as
 * shipping, product, and inventory presets.
 */
export function buildTsplLabel(data: LabelData): Uint8Array {
  const preset = data.preset ?? '38x25mm';
  const { widthMm, heightMm, gapMm } = resolveDimensions(preset, data);
  const copies = Math.max(1, Math.min(100, Math.floor(data.copies ?? 1)));
  const currency = data.currencySymbol ?? 'Rs.';
  const qrPayload = escapeTsplString(data.qrCode || data.sku);
  const skuText = escapeTsplString(data.sku);
  const nameText = escapeTsplString(data.productName);
  const priceText =
    data.price !== undefined && data.price !== ''
      ? escapeTsplString(`${currency} ${data.price}`)
      : '';
  const dateText = data.date ? escapeTsplString(data.date) : '';

  const lines: string[] = [
    `SIZE ${widthMm} mm, ${heightMm} mm`,
    `GAP ${gapMm} mm, 0 mm`,
    'DIRECTION 1',
    'REFERENCE 0,0',
    'CLS',
  ];

  // 203 DPI ~= 8 dots/mm
  if (preset === '38x25mm') {
    // 38mm = 304 dots, 25mm = 200 dots
    // Left side: QR code, Right side: SKU/code (+ optional price/date)
    lines.push(`QRCODE 16,24,M,5,A,0,"${qrPayload}"`);
    lines.push(`TEXT 168,52,"2",0,1,1,"${skuText}"`);
    if (priceText) {
      lines.push(`TEXT 168,94,"2",0,1,1,"${priceText}"`);
    }
    if (dateText) {
      lines.push(`TEXT 168,132,"1",0,1,1,"${dateText}"`);
    }
  } else {
    // General product / inventory / shipping layout
    lines.push(`TEXT 16,16,"3",0,1,1,"${nameText.slice(0, 28)}"`);
    lines.push(`TEXT 16,52,"2",0,1,1,"SKU: ${skuText}"`);
    if (priceText) {
      lines.push(`TEXT 16,84,"3",0,1,1,"${priceText}"`);
    }
    if (dateText) {
      lines.push(`TEXT 16,120,"1",0,1,1,"${dateText}"`);
    }
    if (data.barcode) {
      lines.push(`BARCODE 16,144,"128",48,1,0,2,2,"${escapeTsplString(data.barcode)}"`);
    }
    if (data.qrCode) {
      const qrX = Math.max(16, widthMm * 8 - 130);
      lines.push(`QRCODE ${qrX},44,M,4,A,0,"${qrPayload}"`);
    }
  }

  lines.push(`PRINT 1,${copies}`);
  return textEncoder.encode(`${lines.join('\r\n')}\r\n`);
}
