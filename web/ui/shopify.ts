import type { ContentItem, ShopifyProposal } from '../../server/types';
import type { UiState } from '../state';
import { api } from '../api';
import { toast } from './panels';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const btn = (label: string, cls: string) => { const b = el('button', `btn ${cls}`, label) as HTMLButtonElement; b.type = 'button'; return b; };

async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Select the text and copy it with Ctrl+C'); }
}

// ---------- Approvals: Shopify proposals ----------
let renderedProposals = '';
export function renderProposals(s: UiState) {
  const key = s.proposals.map(p => `${p.id}:${p.error ?? ''}`).join(',');
  if (key === renderedProposals) return;
  renderedProposals = key;
  const box = $('proposals'); box.replaceChildren();
  for (const p of s.proposals) box.append(proposalCard(p));
}

function changedFields(p: ShopifyProposal): [string, string, string][] {
  const b = p.before as any, a = p.after as any;
  if (p.kind === 'draft') return [['Status', 'For sale', 'Hidden (draft)']];
  if (p.kind === 'price') return (a as any[]).map((x: any) => ['Price', `$${(b as any[]).find((y: any) => y.variantId === x.variantId)?.price ?? '?'}`, `$${x.price}`]);
  const rows: [string, string, string][] = [];
  const add = (label: string, before: string, after: string) => { if ((before ?? '') !== (after ?? '')) rows.push([label, before || '(none)', after || '(none)']); };
  add('Title', b.title, a.title);
  add('Product type', b.productType, a.productType);
  add('Tags', (b.tags ?? []).join(', '), [...new Set([...(b.tags ?? []), ...(a.tags ?? [])])].join(', '));
  add('Search title', b.seoTitle, a.seoTitle);
  for (const r of a.optionRenames ?? []) {
    const opt = (b.options ?? []).find((o: any) => o.id === r.optionId);
    if (r.name) add('Option', opt?.name, r.name);
    for (const v of r.values) add(opt?.name ?? 'Option value', opt?.values.find((x: any) => x.id === v.id)?.name, v.name);
  }
  rows.push(['Description', 'Supplier text', 'Rewritten (open to read)']);
  return rows;
}

function proposalCard(p: ShopifyProposal): HTMLElement {
  const card = el('div', 'draft');
  const img = el('img') as HTMLImageElement;
  img.alt = ''; img.loading = 'lazy';
  const src = (p.before as any)?.imageUrls?.[0];
  if (src) img.src = src; else img.classList.add('noimg');
  const body = el('div');
  body.append(el('div', 'store-label', p.kind === 'cleanup' ? 'Shopify · cleanup' : p.kind === 'draft' ? 'Shopify · hide product?' : 'Shopify · price change'));
  body.append(el('div', 't', p.productTitle));
  const list = el('dl', 'before-after');
  for (const [label, before, after] of changedFields(p)) {
    list.append(el('dt', '', label));
    const dd = el('dd'); dd.append(el('span', 'was', before), el('span', 'arrow', ' → '), el('span', 'now', after)); list.append(dd);
  }
  body.append(list);
  if (p.kind === 'cleanup') {
    const det = el('details'); det.append(el('summary', '', 'New description'));
    const d = el('div', 'desc'); d.textContent = String((p.after as any).descriptionHtml ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    det.append(d); body.append(det);
  }
  if (p.kind === 'draft') body.append(el('p', 'note', 'Its lowest safe price would be above your price ceiling, so it would likely lose money.'));
  if (p.error) body.append(el('p', 'error', p.error));
  const actions = el('div', 'actions');
  const yes = btn(p.kind === 'draft' ? 'Hide it' : 'Approve', 'yes');
  actions.append(yes);
  yes.onclick = async () => {
    yes.disabled = true;
    try { await api.approveProposal(p.id); toast(p.kind === 'draft' ? 'Hidden in Shopify.' : 'Updated in Shopify.'); }
    catch (e) { toast((e as Error).message); yes.disabled = false; }
  };
  if (p.kind !== 'cleanup') {
    const no = btn(p.kind === 'draft' ? 'Keep it for sale' : 'No thanks', 'no');
    actions.append(no);
    no.onclick = async () => {
      no.disabled = true;
      try { await api.dismissProposal(p.id); toast(p.kind === 'draft' ? 'Kept for sale.' : 'Price left as it is.'); }
      catch (e) { toast((e as Error).message); no.disabled = false; }
    };
  }
  if (p.kind === 'cleanup') {
    const no = btn('Send back', 'no');
    actions.append(no);
    no.onclick = () => {
      if (body.querySelector('textarea')) return;
      const ta = document.createElement('textarea'); ta.placeholder = 'What should change?'; ta.id = `pnote-${p.id}`;
      const send = btn('Send to Lister', 'primary');
      send.onclick = async () => { try { await api.sendBackProposal(p.id, ta.value); toast('Sent back. Lister will redo it on the next run.'); } catch (e) { toast((e as Error).message); } };
      body.append(ta, send); ta.focus();
    };
  }
  body.append(actions);
  card.append(img, body);
  return card;
}

// ---------- Marketing tab ----------
const KIND_TITLE: Record<string, string> = { pin: 'Pinterest pins', slideshow: 'Photo slideshows (TikTok / Instagram)', google_title: 'Google Shopping titles', ad: 'Ad text', outreach: 'Messages to pet creators' };
const FIELD_LABEL: Record<string, string> = { title: 'Title', description: 'Description', board: 'Board', link: 'Link', imageUrl: 'Photo', slides: 'Slides', caption: 'Caption',
  hashtags: 'Hashtags', imageUrls: 'Photos', suggested: 'Suggested title', current: 'Current title', primaryText: 'Primary text', headline: 'Headline', message: 'Message', product: 'Product' };

export async function renderMarketing() {
  const box = $('tab-marketing'); box.replaceChildren(el('p', 'note', 'Loading…'));
  try {
    const { week, items } = await api.marketing();
    box.replaceChildren();
    if (!items.length) { box.append(el('div', 'empty', 'No marketing pack yet. It is prepared every Monday, or press "Run weekly now" in Settings.')); return; }
    box.append(el('p', 'note', `Week ${week}. Copy each post into the app and press "Mark as posted". A text copy is also saved in the marketing folder.`));
    for (const kind of ['pin', 'slideshow', 'google_title', 'ad', 'outreach']) {
      const group = items.filter(i => i.kind === kind);
      if (!group.length) continue;
      box.append(el('h3', 'group-title', KIND_TITLE[kind]));
      for (const it of group) box.append(contentCard(it));
    }
  } catch (e) { box.replaceChildren(el('p', 'error', (e as Error).message)); }
}

function contentCard(it: ContentItem): HTMLElement {
  const card = el('div', `content-item${it.posted ? ' posted' : ''}`);
  for (const [k, v] of Object.entries(it.payload)) {
    if (k === 'productGid') continue;
    const text = Array.isArray(v) ? (k === 'slides' ? v.map((x, i) => `${i + 1}. ${x}`).join('\n') : v.join(k === 'hashtags' ? ' ' : '\n')) : String(v);
    const row = el('div', 'copy-row');
    const label = el('div', 'k', FIELD_LABEL[k] ?? k);
    const val = el('div', 'v', text);
    const c = btn('Copy', 'small'); c.onclick = () => copy(text);
    row.append(label, val, c); card.append(row);
  }
  const done = btn(it.posted ? 'Posted' : 'Mark as posted', 'small'); done.disabled = it.posted;
  done.onclick = async () => { await api.markPosted(it.id); card.classList.add('posted'); done.textContent = 'Posted'; done.disabled = true; };
  card.append(done);
  return card;
}

// ---------- Reports tab ----------
export async function renderReports() {
  const box = $('tab-reports'); box.replaceChildren(el('p', 'note', 'Loading…'));
  try {
    const { report, ideas, priceChanges } = await api.reports();
    box.replaceChildren();
    if (report) {
      const r = report.payload as any;
      box.append(el('h3', 'group-title', `Sales report · ${report.week}`));
      const nums = el('div', 'report-nums');
      for (const [k, v] of [['Orders (7 days)', r.orders7], ['Revenue (7 days)', `$${r.revenue7.toFixed(2)}`], ['Est. profit (7 days)', `$${r.profit7.toFixed(2)}`], ['Orders (28 days)', r.orders28]]) {
        const n = el('div'); n.append(el('div', 'k', String(k)), el('div', 'v', String(v))); nums.append(n);
      }
      box.append(nums);
      if (r.best?.length) box.append(el('p', '', `Best sellers: ${r.best.map((b: any) => `${b.title} (${b.units})`).join(', ')}`));
      if (r.noSales28?.length) box.append(el('p', 'muted', `No sales in 28 days: ${r.noSales28.join(', ')}`));
      const ul = el('ul', 'suggestions'); for (const s of r.suggestions ?? []) ul.append(el('li', '', s)); box.append(ul);
    } else box.append(el('div', 'empty', 'The first sales report arrives on Monday.'));

    const ideaList = (ideas?.payload as any[]) ?? [];
    if (ideaList.length) {
      box.append(el('h3', 'group-title', 'Product ideas from Scout'));
      for (const i of ideaList) {
        const row = el('div', 'idea');
        const a = el('a', '', i.title) as HTMLAnchorElement; a.href = i.cjSearchUrl; a.target = '_blank'; a.rel = 'noopener';
        row.append(a, el('div', 'muted', `${i.why} Target price about $${Number(i.targetPriceUsd).toFixed(2)}.`));
        box.append(row);
      }
    }
    box.append(el('h3', 'group-title', 'Price changes'));
    if (!priceChanges.length) box.append(el('div', 'empty', 'No price changes yet.'));
    for (const c of priceChanges.slice(0, 20)) {
      const row = el('div', 'price-row');
      row.append(el('span', '', `$${c.oldPrice} → $${c.newPrice}`), el('span', 'muted', ` ${c.reason} · ${c.at.slice(0, 10)}`));
      if (!c.undone) {
        const u = btn('Undo', 'small');
        u.onclick = async () => { try { await api.undoPrice(c.id); toast('Price restored'); renderReports(); } catch (e) { toast((e as Error).message); } };
        row.append(u);
      } else row.append(el('span', 'muted', ' (undone)'));
      box.append(row);
    }
  } catch (e) { box.replaceChildren(el('p', 'error', (e as Error).message)); }
}

// ---------- Tabs ----------
export type Tab = 'approvals' | 'marketing' | 'reports';
export function wireTabs(onShow: (t: Tab) => void) {
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach(b => {
    b.onclick = () => {
      const t = b.dataset.tab as Tab;
      document.querySelectorAll<HTMLButtonElement>('.tab').forEach(x => { x.classList.toggle('active', x === b); x.setAttribute('aria-selected', String(x === b)); });
      (['approvals', 'marketing', 'reports'] as Tab[]).forEach(id => { $(`tab-${id}`).hidden = id !== t; });
      onShow(t);
    };
  });
}
