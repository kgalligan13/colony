import type { Repo } from '../repo';

/** Minimal CSV parser: handles quoted fields with commas and doubled quotes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(v => v !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(v => v !== '')) rows.push(row);
  return rows;
}

/** Import Etsy's "Sold Order Items" CSV export. Returns how many new sale lines were added. */
export function importSoldOrdersCsv(repo: Repo, csv: string): number {
  const [head, ...rows] = parseCsv(csv.replace(/^﻿/, ''));
  if (!head) return 0;
  const col = (name: string) => { const i = head.indexOf(name); if (i < 0) throw new Error(`That file is missing the "${name}" column. Export "Sold Order Items" from Etsy.`); return i; };
  const [date, item, listing, order, total] = ['Sale Date', 'Item Name', 'Listing ID', 'Order ID', 'Item Total'].map(col);
  let added = 0;
  for (const r of rows) {
    const [m, d, y] = r[date].split('/').map(Number);
    const soldAt = new Date(y < 100 ? 2000 + y : y, m - 1, d, 12).toISOString();
    const cents = Math.round(parseFloat(r[total].replace(/[^0-9.]/g, '')) * 100);
    if (repo.upsertSale({ receiptId: Number(r[order]), listingId: Number(r[listing]), title: r[item], amountCents: cents, soldAt })) added++;
  }
  return added;
}
