import type { Product, ProductVariant } from '@/types';

/**
 * Generates a unique product code (e.g. DT-M8K3P2) that does not collide with
 * any code in `existingCodes`.
 */
export function generateUniqueProductCode(existingCodes?: Iterable<string>): string {
  const used = new Set<string>();
  if (existingCodes) {
    for (const code of existingCodes) {
      if (code) used.add(code.trim().toUpperCase());
    }
  }

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const timePart = Date.now().toString(36).toUpperCase().slice(-4);
    const randPart = Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3).padEnd(3, '0');
    const candidate = `DT-${timePart}${randPart}`;
    if (!used.has(candidate)) {
      return candidate;
    }
  }

  return `DT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

/**
 * Builds the QR code payload containing the product's unique code and billing
 * details so scanning in POS immediately identifies and adds the item.
 */
export function buildProductQrPayload(
  product: Product,
  variant?: ProductVariant | null
): string {
  const uniqueCode = variant?.sku || product.code;
  return JSON.stringify({
    code: uniqueCode,
    id: product.id,
    ...(variant ? { variantId: variant.id } : {}),
    name: product.name.slice(0, 32),
    price: Number(variant?.sellingPrice ?? product.sellingPrice),
    gst: Number(product.gstPercent),
  });
}

/**
 * Parses a scanned barcode or QR code string from the POS scanner input.
 */
export function parseScannedProductCode(rawInput: string): {
  code: string;
  productId?: string;
  variantId?: string;
} {
  const trimmed = rawInput.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        code?: unknown;
        c?: unknown;
        barcode?: unknown;
        id?: unknown;
        variantId?: unknown;
      };
      const code =
        (typeof parsed.code === 'string' && parsed.code.trim()) ||
        (typeof parsed.c === 'string' && parsed.c.trim()) ||
        (typeof parsed.barcode === 'string' && parsed.barcode.trim()) ||
        (typeof parsed.id === 'string' && parsed.id.trim()) ||
        trimmed;
      return {
        code,
        productId: typeof parsed.id === 'string' ? parsed.id : undefined,
        variantId: typeof parsed.variantId === 'string' ? parsed.variantId : undefined,
      };
    } catch {
      // Fall through to plain code lookup
    }
  }
  return { code: trimmed };
}

/**
 * Returns the code displayed on the right side of the 38 x 25 mm label.
 * Isolated here so custom encoding/algorithm rules can be configured later.
 */
export function formatLabelDisplayCode(
  product: Product,
  variant?: ProductVariant | null
): string {
  return variant?.sku || product.code;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Generates print HTML for 38 x 25 mm (1.5" x 1") watch/clock pasting labels
 * with the QR code on the left and the display code on the right.
 */
export function buildWatchLabelPrintHtml(options: {
  qrSvgMarkup: string;
  displayCode: string;
  copies?: number;
}): string {
  const copies = Math.max(1, Math.min(100, Math.floor(options.copies ?? 1)));
  const safeCode = escapeHtml(options.displayCode);
  const labelHtml = `
    <div class="label">
      <div class="qr-box">${options.qrSvgMarkup}</div>
      <div class="code-box">
        <div class="code-text">${safeCode}</div>
      </div>
    </div>`;

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title></title>
  <style>
    @page {
      size: 38mm 25mm;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    html, body {
      width: 38mm;
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .label {
      width: 38mm;
      height: 25mm;
      padding: 2mm;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1.5mm;
      overflow: hidden;
      page-break-after: always;
      break-after: page;
    }
    .label:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .qr-box {
      width: 19mm;
      height: 19mm;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .qr-box svg {
      width: 19mm;
      height: 19mm;
      display: block;
    }
    .code-box {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      text-align: center;
    }
    .code-text {
      font-size: 7.5pt;
      font-weight: 700;
      line-height: 1.15;
      letter-spacing: 0.03em;
      word-break: break-all;
    }
  </style>
</head>
<body>
  ${Array.from({ length: copies }, () => labelHtml).join('\n')}
</body>
</html>`;
}

function wrapCodeLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  if (ctx.measureText(text).width <= maxWidth) return [text];
  const mid = Math.ceil(text.length / 2);
  const first = text.slice(0, mid);
  const second = text.slice(mid);
  return second ? [first, second] : [first];
}

function buildPdfFromJpeg(
  jpegBytes: Uint8Array,
  imageWidth: number,
  imageHeight: number,
  copies: number
): Blob {
  const widthPt = ((38 * 72) / 25.4).toFixed(2); // 107.72 pt
  const heightPt = ((25 * 72) / 25.4).toFixed(2); // 70.87 pt
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let totalBytes = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    totalBytes += bytes.length;
  };
  const pushStr = (str: string) => pushBytes(encoder.encode(str));

  const pageIds: number[] = [];
  const contentIds: number[] = [];
  // Obj 1: Catalog, Obj 2: Pages, Obj 3: Image XObject
  let nextId = 4;
  for (let i = 0; i < copies; i += 1) {
    pageIds.push(nextId++);
    contentIds.push(nextId++);
  }

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  // 1: Catalog
  offsets[1] = totalBytes;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages
  offsets[2] = totalBytes;
  pushStr(
    `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${copies} >>\nendobj\n`
  );

  // 3: Shared JPEG Image XObject
  offsets[3] = totalBytes;
  pushStr(
    `3 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imageWidth} /Height ${imageHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');

  const drawStream = `q ${widthPt} 0 0 ${heightPt} 0 0 cm /Im0 Do Q`;

  for (let i = 0; i < copies; i += 1) {
    const pId = pageIds[i];
    const cId = contentIds[i];

    offsets[pId] = totalBytes;
    pushStr(
      `${pId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${widthPt} ${heightPt}] /Resources << /XObject << /Im0 3 0 R >> >> /Contents ${cId} 0 R >>\nendobj\n`
    );

    offsets[cId] = totalBytes;
    pushStr(
      `${cId} 0 obj\n<< /Length ${drawStream.length} >>\nstream\n${drawStream}\nendstream\nendobj\n`
    );
  }

  const xrefStart = totalBytes;
  const maxObj = nextId - 1;
  pushStr(`xref\n0 ${maxObj + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= maxObj; id += 1) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${maxObj + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`
  );

  const merged = new Uint8Array(totalBytes);
  let pos = 0;
  for (const chunk of chunks) {
    merged.set(chunk, pos);
    pos += chunk.length;
  }
  return new Blob([merged], { type: 'application/pdf' });
}

/**
 * Renders the 38 x 25 mm label (QR left, code right) into a crisp PDF Blob so
 * printing never includes browser HTML headers/footers (date, about:blank, 1/1).
 */
export async function generateWatchLabelPdfBlob(options: {
  qrSvgElement: SVGSVGElement;
  displayCode: string;
  copies?: number;
}): Promise<Blob> {
  const width = 900;
  const height = 592;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  const svgClone = options.qrSvgElement.cloneNode(true) as SVGSVGElement;
  svgClone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const svgXml = new XMLSerializer().serializeToString(svgClone);
  const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgXml)}`;

  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 45, 71, 450, 450);
      resolve();
    };
    img.onerror = () => reject(new Error('Could not render QR SVG'));
    img.src = svgUrl;
  });

  ctx.fillStyle = '#000000';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let fontSize = 44;
  ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  const maxTextWidth = 345;
  const lines = wrapCodeLines(ctx, options.displayCode, maxTextWidth);
  while (
    fontSize > 26 &&
    lines.some((line) => ctx.measureText(line).width > maxTextWidth)
  ) {
    fontSize -= 2;
    ctx.font = `700 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
  }

  const centerX = 690;
  const centerY = height / 2;
  const lineHeight = fontSize * 1.25;
  const startY = centerY - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, index) => {
    ctx.fillText(line, centerX, startY + index * lineHeight);
  });

  const dataUrl = canvas.toDataURL('image/jpeg', 0.98);
  const base64 = dataUrl.split(',')[1] ?? '';
  const binary = atob(base64);
  const jpegBytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    jpegBytes[i] = binary.charCodeAt(i);
  }

  const copies = Math.max(1, Math.min(100, Math.floor(options.copies ?? 1)));
  return buildPdfFromJpeg(jpegBytes, width, height, copies);
}
