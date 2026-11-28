import { copyFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { Draft, Product } from './types';
import { slug } from './products/spec';

const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Write an approved listing to a folder ready to upload to Etsy by hand. Returns the folder path. */
export function exportDraft(d: Draft, p: Product, exportsDir: string): string {
  let dir = join(exportsDir, `${localDate()}-${slug(d.title)}`);
  for (let n = 2; existsSync(dir); n++) dir = join(exportsDir, `${localDate()}-${slug(d.title)}-${n}`);
  mkdirSync(join(dir, 'files'), { recursive: true });
  mkdirSync(join(dir, 'photos'), { recursive: true });
  for (const f of p.pdfPaths) copyFileSync(f, join(dir, 'files', basename(f)));
  for (const f of p.imagePaths) copyFileSync(f, join(dir, 'photos', basename(f)));
  writeFileSync(join(dir, 'listing.txt'), [
    `Title: ${d.title}`,
    `Price: $${(d.priceCents / 100).toFixed(2)}`,
    `Tags: ${d.tags.join(', ')}`,
    '',
    'Description:',
    d.description,
    '',
  ].join('\n'));
  return dir;
}
