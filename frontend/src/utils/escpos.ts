import type { ReceiptData, ReceiptPaperWidth } from '@/types/printer.types';

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const textEncoder = new TextEncoder();

export class EscPosBuilder {
  private readonly chunks: Uint8Array[] = [];

  public raw(bytes: number[] | Uint8Array): this {
    this.chunks.push(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
    return this;
  }

  public initialize(): this {
    return this.raw([ESC, 0x40]); // ESC @
  }

  public align(mode: 'left' | 'center' | 'right'): this {
    const n = mode === 'center' ? 1 : mode === 'right' ? 2 : 0;
    return this.raw([ESC, 0x61, n]); // ESC a n
  }

  public bold(enabled: boolean): this {
    return this.raw([ESC, 0x45, enabled ? 1 : 0]); // ESC E n
  }

  public size(widthMultiplier = 1, heightMultiplier = 1): this {
    const w = Math.max(0, Math.min(7, widthMultiplier - 1));
    const h = Math.max(0, Math.min(7, heightMultiplier - 1));
    return this.raw([GS, 0x21, (w << 4) | h]); // GS ! n
  }

  public text(content: string): this {
    this.chunks.push(textEncoder.encode(content));
    return this;
  }

  public line(content = ''): this {
    if (content) this.text(content);
    return this.raw([LF]);
  }

  public divider(columns: number, char = '-'): this {
    return this.line(char.repeat(columns));
  }

  public columns(left: string, right: string, totalCols: number): this {
    const cleanLeft = left.slice(0, Math.max(1, totalCols - right.length - 1));
    const spaces = Math.max(1, totalCols - cleanLeft.length - right.length);
    return this.line(`${cleanLeft}${' '.repeat(spaces)}${right}`);
  }

  /**
   * Native ESC/POS QR Code via GS ( k (Function 165/167/169/180/181).
   */
  public qrCode(content: string, moduleSize = 5): this {
    const data = textEncoder.encode(content);
    const storeLen = data.length + 3;
    const pL = storeLen & 0xff;
    const pH = (storeLen >> 8) & 0xff;

    return this.align('center')
      // Select QR model 2
      .raw([GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 50, 0])
      // Module size (1-16)
      .raw([GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, Math.max(1, Math.min(16, moduleSize))])
      // Error correction level M (49)
      .raw([GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 49])
      // Store data in symbol storage area
      .raw([GS, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30])
      .raw(data)
      // Print symbol
      .raw([GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30])
      .line();
  }

  /**
   * Native ESC/POS Code128 Barcode via GS k.
   */
  public barcode(content: string, heightDots = 60): this {
    const payload = `{B${content}`; // Code128 subset B
    const data = textEncoder.encode(payload);
    return this.align('center')
      .raw([GS, 0x68, Math.max(1, Math.min(255, heightDots))]) // GS h
      .raw([GS, 0x77, 2]) // GS w (module width)
      .raw([GS, 0x48, 2]) // GS H (HRI below barcode)
      .raw([GS, 0x6b, 73, data.length]) // GS k 73 n
      .raw(data)
      .line();
  }

  public feed(lines = 3): this {
    return this.raw([ESC, 0x64, Math.max(0, Math.min(255, lines))]);
  }

  public cut(partial = true): this {
    return this.raw([GS, 0x56, partial ? 66 : 65, 0]);
  }

  public build(): Uint8Array {
    const totalLength = this.chunks.reduce((sum, c) => sum + c.length, 0);
    const out = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
}

function getColumnsForPaper(widthMm: ReceiptPaperWidth): number {
  return widthMm === 58 ? 32 : 48;
}

function formatMoney(amount: number): string {
  return amount.toFixed(2);
}

/**
 * Encodes a complete thermal receipt into ESC/POS bytes for 58mm or 80mm printers.
 */
export function buildEscPosReceipt(data: ReceiptData): Uint8Array {
  const cols = getColumnsForPaper(data.paperWidthMm ?? 80);
  const b = new EscPosBuilder();

  b.initialize()
    .align('center')
    .bold(true)
    .size(2, 2)
    .line(data.storeName)
    .size(1, 1)
    .bold(false);

  if (data.storeAddress) b.line(data.storeAddress);
  if (data.storePhone) b.line(`Ph: ${data.storePhone}`);
  if (data.gstin) b.line(`GSTIN: ${data.gstin}`);

  b.divider(cols)
    .align('left')
    .columns(`Inv: ${data.invoiceNumber}`, data.date, cols)
    .divider(cols);

  b.bold(true).columns('Item', 'Qty   Total', cols).bold(false).divider(cols);

  for (const item of data.items) {
    const nameLine = item.name.slice(0, cols);
    b.line(nameLine);
    const leftDetail = `  ${item.quantity} x ${formatMoney(item.unitPrice)}`;
    const rightTotal = formatMoney(item.total);
    b.columns(leftDetail, rightTotal, cols);
  }

  b.divider(cols)
    .columns('Subtotal', formatMoney(data.subtotal), cols);

  if (data.discount && data.discount > 0) {
    b.columns('Discount', `-${formatMoney(data.discount)}`, cols);
  }

  b.columns('Tax (GST)', formatMoney(data.tax), cols)
    .bold(true)
    .size(1, 2)
    .columns('TOTAL', formatMoney(data.total), cols)
    .size(1, 1)
    .bold(false);

  if (data.paymentMode) {
    b.columns('Payment', data.paymentMode, cols);
  }

  b.divider(cols);

  if (data.qrCode) {
    b.qrCode(data.qrCode, data.paperWidthMm === 58 ? 4 : 5);
  }
  if (data.barcode) {
    b.barcode(data.barcode);
  }

  b.align('center')
    .line(data.footerNote ?? 'Thank you for shopping with us!')
    .feed(3)
    .cut(true);

  return b.build();
}
