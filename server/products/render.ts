import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ProductSpec, slug } from './spec';
import { documentHtml, mockupHtml, type PaperSize } from './templates';

export class BrowserMissingError extends Error {
  constructor() { super('The PDF maker needs Chromium. Run "npx playwright install chromium" in the app folder, then start a new run.'); this.name = 'BrowserMissingError'; }
}

/** Render a product's printable PDFs (A4 + US Letter) and five 2000×2000 listing photos into `outDir`. */
export async function renderProduct(input: ProductSpec, outDir: string): Promise<{ pdfPaths: string[]; imagePaths: string[] }> {
  const spec = ProductSpec.parse(input);
  mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
    .catch(() => { throw new BrowserMissingError(); });
  try {
    const pdfPaths: string[] = [];
    for (const size of ['A4', 'Letter'] as PaperSize[]) {
      const page = await browser.newPage();
      await page.setContent(documentHtml(spec, size), { waitUntil: 'load' });
      const path = join(outDir, `${slug(spec.title)}-${size}.pdf`);
      await page.pdf({ path, preferCSSPageSize: true, printBackground: true });
      await page.close();
      pdfPaths.push(path);
    }

    // Picture of page 1 for the photos.
    const shot = await browser.newPage({ viewport: { width: 816, height: 1056 }, deviceScaleFactor: 2 });
    await shot.setContent(documentHtml({ ...spec, pageCount: 1 }, 'Letter'), { waitUntil: 'load' });
    const pageImg = 'data:image/png;base64,' + (await shot.locator('.page').first().screenshot()).toString('base64');
    await shot.close();

    const ctx = await browser.newContext({ viewport: { width: 1000, height: 1000 }, deviceScaleFactor: 2 });
    const imagePaths: string[] = [];
    for (const n of [1, 2, 3, 4, 5] as const) {
      const page = await ctx.newPage();
      await page.setContent(mockupHtml(spec, n, pageImg), { waitUntil: 'load' });
      const path = join(outDir, `photo-${n}.png`);
      await page.screenshot({ path });
      await page.close();
      imagePaths.push(path);
    }
    await ctx.close();
    return { pdfPaths, imagePaths };
  } finally {
    await browser.close();
  }
}
