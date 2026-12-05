import type { Database } from '../db/index.js';

export async function generateInvoiceNumber(_db?: Database): Promise<string> {
  const now = new Date();
  const micro = Number((process.hrtime.bigint() / 1000n) % 1000n);
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const ms = String(now.getMilliseconds()).padStart(3, '0');
  const us = String(micro).padStart(3, '0');

  return `DEVI${yyyy}${mm}${dd}${hh}${min}${ss}${ms}${us}`;
}
