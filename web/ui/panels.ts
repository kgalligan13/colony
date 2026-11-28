import type { UiState } from '../state';
import type { Draft } from '../../server/types';
import { api } from '../api';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const hhmm = (iso: string) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

let toastTimer: number | undefined;
export function toast(msg: string) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => t.classList.remove('show'), 2600);
}

export function renderHeader(s: UiState) {
  const live = s.settings?.mode === 'live';
  const mode = $('mode-chip'); mode.textContent = live ? 'Live on Etsy' : 'Practice mode'; mode.classList.toggle('live', live);
  const spend = $('spend-chip'); spend.textContent = `${money(Math.round(s.todayUsd * 100))} of ${money(Math.round(s.capUsd * 100))} today`;
  spend.classList.toggle('over', s.todayUsd >= s.capUsd);
  $('hud-wait').textContent = String(s.drafts.length);
  $('hud-run').textContent = s.running ? 'Running' : 'Idle';
  const run = $<HTMLButtonElement>('run'); run.disabled = s.running; run.textContent = s.running ? 'Running…' : 'Start a run';
  const banner = $('banner');
  const msg = !s.hasApiKey ? 'Add your Anthropic API key in Settings to start.' : s.banner;
  banner.hidden = !msg; banner.textContent = msg ?? '';
}

export function renderActivity(s: UiState) {
  const ul = $('log'); ul.replaceChildren();
  if (!s.activity.length) { const li = document.createElement('li'); li.innerHTML = '<span></span><span class="empty">Nothing yet. Press Start a run.</span>'; ul.append(li); return; }
  for (const a of s.activity) {
    const li = document.createElement('li');
    const t = document.createElement('time'); t.textContent = hhmm(a.at);
    const span = document.createElement('span'); span.textContent = a.text;
    li.append(t, span); ul.append(li);
  }
}

let renderedIds = '';
export function renderApprovals(s: UiState) {
  const ids = s.drafts.map(d => d.id).join(',');
  $('appr-count').textContent = String(s.drafts.length + s.proposals.length);
  const etsyNote = s.settings?.mode === 'live' ? 'Approving an Etsy draft publishes it to your Etsy shop.' : 'Approving an Etsy draft saves its files and text to the exports folder, ready to upload.';
  $('appr-note').textContent = `${etsyNote} Approving a Shopify card changes your store right away.`;
  const key = `${ids}|${s.proposals.length ? 1 : 0}`;
  if (key === renderedIds) return; // keep open "send back" boxes intact
  renderedIds = key;
  const box = $('approvals'); box.replaceChildren();
  if (!s.drafts.length) {
    if (!s.proposals.length) { const e = document.createElement('div'); e.className = 'empty'; e.textContent = 'All clear. New drafts will show up here.'; box.append(e); }
    return;
  }
  for (const d of s.drafts) box.append(card(d));
}

function card(d: Draft): HTMLElement {
  const el = document.createElement('div'); el.className = 'draft';
  const img = document.createElement('img'); img.src = `/api/drafts/${d.id}/photo/1`; img.alt = ''; img.loading = 'lazy';
  img.onclick = () => window.open(`/api/drafts/${d.id}/photo/1`, '_blank');
  const body = document.createElement('div');
  const t = document.createElement('div'); t.className = 't'; t.textContent = d.title;
  const p = document.createElement('div'); p.className = 'p'; p.textContent = `${money(d.priceCents)} · digital download`;
  const tags = document.createElement('div'); tags.className = 'tags';
  for (const tag of d.tags) { const s = document.createElement('span'); s.textContent = tag; tags.append(s); }
  const det = document.createElement('details'); const sum = document.createElement('summary'); sum.textContent = 'Description';
  det.append(sum, document.createTextNode(d.description));
  const actions = document.createElement('div'); actions.className = 'actions';
  const yes = btn('Approve', 'yes'), no = btn('Send back', 'no');
  actions.append(yes, no);
  body.append(t, p, tags, det, actions);
  el.append(img, body);

  yes.onclick = async () => {
    yes.disabled = no.disabled = true;
    try { const r = await api.approve(d.id); toast(r.status === 'published' ? 'Published to Etsy.' : 'Approved. Files are in the exports folder.'); }
    catch (e) { toast((e as Error).message); yes.disabled = no.disabled = false; }
  };
  no.onclick = () => {
    if (el.querySelector('textarea')) return;
    const ta = document.createElement('textarea'); ta.placeholder = 'What should change? (e.g. "brighter colors", "shorter title")'; ta.id = `note-${d.id}`;
    const send = btn('Send to agents', 'primary');
    send.onclick = async () => {
      try { await api.sendBack(d.id, ta.value); toast('Sent back. It will be revised on the next run.'); }
      catch (e) { toast((e as Error).message); }
    };
    body.append(ta, send); ta.focus();
  };
  return el;
}

function btn(label: string, cls: string) { const b = document.createElement('button'); b.type = 'button'; b.className = `btn ${cls}`; b.textContent = label; return b; }
