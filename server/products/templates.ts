import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { ProductSpec } from './spec';

export type PaperSize = 'A4' | 'Letter';
export const PAPER: Record<PaperSize, { w: string; h: string; label: string }> = {
  A4: { w: '210mm', h: '297mm', label: 'A4 · 210 × 297 mm' },
  Letter: { w: '8.5in', h: '11in', label: 'US Letter · 8.5 × 11 in' },
};

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const require = createRequire(import.meta.url);

const fontCache = new Map<string, string>();
/** Inline @font-face rules for the spec's font, read from the bundled @fontsource package, so rendering works offline. */
export function fontFaces(font: ProductSpec['font']): string {
  if (fontCache.has(font)) return fontCache.get(font)!;
  const pkg = font.toLowerCase().replace(/ /g, '-');
  const css = [400, 700].map(w => {
    const file = require.resolve(`@fontsource/${pkg}/files/${pkg}-latin-${w}-normal.woff2`);
    const data = readFileSync(file).toString('base64');
    return `@font-face{font-family:"${font}";font-weight:${w};src:url(data:font/woff2;base64,${data}) format("woff2")}`;
  }).join('');
  fontCache.set(font, css);
  return css;
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const lines = (n: number) => Array.from({ length: n }, () => '<div class="line"></div>').join('');
const labelsOr = (spec: ProductSpec, fallback: string[]) => (spec.labels.length ? spec.labels : fallback);

function body(spec: ProductSpec): string {
  switch (spec.kind) {
    case 'weekly_planner': {
      const side = labelsOr(spec, ['Top priorities', 'Notes']).slice(0, 4);
      return `<div class="row-head"><span>Week of</span><span class="blank"></span></div>
      <div class="week">
        ${DAYS.map(d => `<section class="box"><h3>${d}</h3>${lines(5)}</section>`).join('')}
        <section class="box side">${side.map(l => `<h3>${esc(l)}</h3>${lines(3)}`).join('')}</section>
      </div>`;
    }
    case 'habit_tracker': {
      const habits = labelsOr(spec, Array(12).fill('')).slice(0, 16);
      const days = Array.from({ length: 31 }, (_, i) => `<th>${i + 1}</th>`).join('');
      const rows = habits.map(h => `<tr><td class="habit">${esc(h)}</td>${'<td><span class="dot"></span></td>'.repeat(31)}</tr>`).join('');
      return `<div class="row-head"><span>Month</span><span class="blank"></span></div>
      <table class="habits"><thead><tr><th class="habit">Habit</th>${days}</tr></thead><tbody>${rows}</tbody></table>`;
    }
    case 'checklist': {
      const items = labelsOr(spec, []);
      const rows = [...items.map(esc), ...Array(Math.max(0, 22 - items.length)).fill('')];
      return `<ul class="check">${rows.map(r => `<li><span class="box-tick"></span><span class="item">${r}</span></li>`).join('')}</ul>`;
    }
    case 'budget_tracker': {
      const cats = labelsOr(spec, ['Rent', 'Groceries', 'Transport', 'Utilities', 'Phone', 'Savings', 'Fun', 'Other']).slice(0, 14);
      const table = (title: string, rows: string[]) => `<section class="box"><h3>${title}</h3><table class="money"><thead><tr><th>Item</th><th>Planned</th><th>Actual</th></tr></thead>
        <tbody>${rows.map(r => `<tr><td>${esc(r)}</td><td></td><td></td></tr>`).join('')}<tr class="total"><td>Total</td><td></td><td></td></tr></tbody></table></section>`;
      return `<div class="row-head"><span>Month</span><span class="blank"></span></div>
      <div class="budget">${table('Income', ['Paycheck', 'Side income', 'Other'])}${table('Expenses', cats)}</div>`;
    }
    case 'meal_planner': {
      const meals = labelsOr(spec, ['Breakfast', 'Lunch', 'Dinner', 'Snacks']).slice(0, 5);
      return `<div class="row-head"><span>Week of</span><span class="blank"></span></div>
      <div class="meals"><table class="mealgrid"><thead><tr><th></th>${meals.map(m => `<th>${esc(m)}</th>`).join('')}</tr></thead>
      <tbody>${DAYS.map(d => `<tr><th>${d.slice(0, 3)}</th>${meals.map(() => '<td></td>').join('')}</tr>`).join('')}</tbody></table>
      <section class="box"><h3>Grocery list</h3>${'<div class="line tick"></div>'.repeat(18)}</section></div>`;
    }
  }
}

function css(spec: ProductSpec, size: PaperSize): string {
  const p = spec.palette;
  return `${fontFaces(spec.font)}
  @page{size:${PAPER[size].w} ${PAPER[size].h};margin:0}
  *{box-sizing:border-box}
  html,body{margin:0;padding:0}
  body{font-family:"${spec.font}",sans-serif;color:${p.ink};-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .page{width:${PAPER[size].w};height:${PAPER[size].h};padding:14mm 13mm;background:${p.paper};display:flex;flex-direction:column;gap:5mm;page-break-after:always;overflow:hidden}
  .page:last-child{page-break-after:auto}
  header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:1.2mm solid ${p.primary};padding-bottom:3mm}
  header h1{margin:0;font-size:22pt;font-weight:700;letter-spacing:-.01em}
  header p{margin:1mm 0 0;font-size:9.5pt;opacity:.7}
  header .badge{width:12mm;height:12mm;border-radius:50%;background:${p.accent}}
  h3{margin:0 0 2mm;font-size:9pt;text-transform:uppercase;letter-spacing:.08em;color:${p.primary}}
  .row-head{display:flex;gap:3mm;align-items:flex-end;font-size:10pt;font-weight:700}
  .blank{flex:0 0 55mm;border-bottom:.3mm solid ${p.ink}55}
  .box{border:.35mm solid ${p.ink}33;border-radius:3mm;padding:3mm;background:#ffffff66}
  .line{height:6.2mm;border-bottom:.25mm dashed ${p.ink}40}
  .line.tick{position:relative;padding-left:5mm}
  .week{flex:1;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:repeat(4,1fr);gap:3mm}
  .week .side{background:${p.accent}22}
  .habits{width:100%;border-collapse:collapse;font-size:6.5pt;table-layout:fixed}
  .habits th{font-weight:700;color:${p.primary};padding:1mm 0}
  .habits td{height:8.5mm;text-align:center;border-bottom:.25mm solid ${p.ink}22}
  .habits .habit{width:34mm;text-align:left;font-size:8pt;padding-right:2mm}
  .dot{display:inline-block;width:2.6mm;height:2.6mm;border-radius:50%;border:.25mm solid ${p.primary}}
  .check{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;flex:1;justify-content:space-between}
  .check li{display:flex;gap:4mm;align-items:center;border-bottom:.25mm dashed ${p.ink}40;padding:1.8mm 0;font-size:11pt}
  .box-tick{width:5mm;height:5mm;border:.4mm solid ${p.primary};border-radius:1mm;flex:none}
  .budget{flex:1;display:grid;grid-template-rows:auto 1fr;gap:4mm}
  .money{width:100%;border-collapse:collapse;font-size:9.5pt}
  .money th{text-align:left;color:${p.primary};font-size:8pt;text-transform:uppercase;letter-spacing:.06em;padding:1.5mm 0}
  .money td{height:8mm;border-bottom:.25mm solid ${p.ink}25}
  .money td:not(:first-child),.money th:not(:first-child){width:30mm}
  .money .total td{font-weight:700;border-top:.5mm solid ${p.primary}}
  .meals{flex:1;display:grid;grid-template-columns:1fr 50mm;gap:4mm}
  .mealgrid{width:100%;height:100%;border-collapse:collapse;font-size:8.5pt;table-layout:fixed}
  .mealgrid th{color:${p.primary};text-transform:uppercase;font-size:7.5pt;letter-spacing:.06em;padding:1.5mm}
  .mealgrid tbody th{text-align:left;width:12mm}
  .mealgrid td{border:.25mm solid ${p.ink}30;background:#ffffff80}
  footer{font-size:7pt;opacity:.5;display:flex;justify-content:space-between}`;
}

/** The full printable document: `pageCount` pages of the spec's kind at one paper size. */
export function documentHtml(spec: ProductSpec, size: PaperSize): string {
  const pages = Array.from({ length: spec.pageCount }, (_, i) => `<div class="page">
    <header><div><h1>${esc(spec.title)}</h1><p>${esc(spec.subtitle)}</p></div><div class="badge"></div></header>
    ${body(spec)}
    <footer><span>${esc(spec.title)}</span><span>${i + 1} / ${spec.pageCount}</span></footer>
  </div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css(spec, size)}</style></head><body>${pages}</body></html>`;
}

/** Five square listing photos (rendered at 1000×1000 CSS px, captured at 2x). `pageImg` is a data URL of page 1. */
export function mockupHtml(spec: ProductSpec, n: 1 | 2 | 3 | 4 | 5, pageImg: string): string {
  const p = spec.palette;
  const t = esc(spec.title);
  const img = (style: string) => `<img src="${pageImg}" style="position:absolute;box-shadow:0 30px 60px rgba(0,0,0,.25);border-radius:6px;${style}">`;
  const scenes: Record<number, string> = {
    1: `<div style="position:absolute;inset:0;background:linear-gradient(160deg,${p.accent}55,${p.paper})"></div>
        ${img('width:520px;left:400px;top:150px;transform:rotate(6deg)')}
        <div style="position:absolute;left:70px;top:150px;width:330px">
          <div style="font-size:64px;font-weight:700;line-height:1.05;color:${p.ink}">${t}</div>
          <div style="margin-top:24px;font-size:26px;color:${p.ink};opacity:.75">${esc(spec.subtitle)}</div>
          <div style="margin-top:40px;display:inline-block;background:${p.primary};color:#fff;padding:14px 26px;border-radius:40px;font-size:22px;font-weight:700">Printable PDF</div>
        </div>`,
    2: `<div style="position:absolute;inset:0;background:${p.primary}22"></div>${img('width:640px;left:180px;top:100px')}`,
    3: `<div style="position:absolute;inset:0;background:linear-gradient(135deg,#c9a27e,#a8805e)"></div>
        <div style="position:absolute;inset:0;background:repeating-linear-gradient(90deg,transparent 0 120px,rgba(0,0,0,.05) 120px 123px)"></div>
        ${img('width:560px;left:210px;top:170px;transform:rotate(-8deg)')}
        <div style="position:absolute;width:30px;height:520px;left:820px;top:260px;background:linear-gradient(${p.accent},${p.accent} 88%,#333 88%);border-radius:6px;transform:rotate(18deg);box-shadow:0 10px 20px rgba(0,0,0,.25)"></div>
        <div style="position:absolute;width:210px;height:210px;left:40px;top:40px;border-radius:50%;background:radial-gradient(#6b4a2f 52%,#f4f0e8 54% 70%,transparent 71%);box-shadow:0 15px 30px rgba(0,0,0,.25)"></div>`,
    4: `<div style="position:absolute;inset:0;background:${p.paper}"></div>
        <div style="position:absolute;left:0;right:0;top:60px;text-align:center;font-size:52px;font-weight:700;color:${p.ink}">What's included</div>
        ${[0, 1, 2].map(i => img(`width:270px;left:${95 + i * 290}px;top:220px;transform:rotate(${(i - 1) * 4}deg)`)).join('')}
        <div style="position:absolute;left:0;right:0;top:700px;display:flex;justify-content:center;gap:30px;font-size:28px;color:${p.ink}">
          ${[`${spec.pageCount} page${spec.pageCount > 1 ? 's' : ''}`, 'A4 + US Letter', 'Instant download'].map(s => `<span style="background:${p.primary}22;border:2px solid ${p.primary};padding:14px 24px;border-radius:14px">${s}</span>`).join('')}
        </div>`,
    5: `<div style="position:absolute;inset:0;background:linear-gradient(180deg,${p.paper},${p.primary}22)"></div>
        <div style="position:absolute;left:0;right:0;top:70px;text-align:center;font-size:50px;font-weight:700;color:${p.ink}">Two sizes, ready to print</div>
        <div style="position:absolute;left:150px;top:230px;width:330px;height:467px;border:5px solid ${p.primary};border-radius:8px;background:#fff"></div>
        <div style="position:absolute;left:530px;top:250px;width:340px;height:440px;border:5px solid ${p.accent};border-radius:8px;background:#fff"></div>
        <div style="position:absolute;left:150px;top:730px;width:330px;text-align:center;font-size:26px;color:${p.ink}">A4<br><span style="opacity:.7">210 × 297 mm</span></div>
        <div style="position:absolute;left:530px;top:730px;width:340px;text-align:center;font-size:26px;color:${p.ink}">US Letter<br><span style="opacity:.7">8.5 × 11 in</span></div>
        <div style="position:absolute;left:0;right:0;top:880px;text-align:center;font-size:24px;color:${p.ink};opacity:.7">Digital download · no physical item will be shipped</div>`,
  };
  return `<!doctype html><html><head><meta charset="utf-8"><style>${fontFaces(spec.font)}
  html,body{margin:0;width:1000px;height:1000px;overflow:hidden;font-family:"${spec.font}",sans-serif}</style></head>
  <body><div style="position:relative;width:1000px;height:1000px">${scenes[n]}</div></body></html>`;
}
