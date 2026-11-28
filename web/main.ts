import type { AgentId, BusEvent, StoreId } from '../server/types';
import { initialState, reduce, type UiAction, type UiState } from './state';
import { api, connectEvents } from './api';
import { createStudio, type Studio } from './scene/studio';
import { withFallback } from './scene/fallback';
import { renderActivity, renderApprovals, renderHeader, toast } from './ui/panels';
import { renderChat, send } from './ui/chat';
import { fillSettings, wireSettings } from './ui/settings';
import { renderProposals, renderMarketing, renderReports, wireTabs, type Tab } from './ui/shopify';
import { AGENT_IDS } from '../server/types';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let state: UiState = initialState();
let selected: AgentId = 'hub';
let typing = false;
let store: StoreId = 'etsy';
let tab: Tab = 'approvals';

const studio: Studio = withFallback(
  () => createStudio($('stage'), $('bubble'), id => { selected = id; studio.select(id); render(); }),
  () => {
    const note = document.createElement('div'); note.className = 'no3d';
    note.textContent = 'This browser can\u2019t show the 3D room (WebGL is off or unsupported). Everything else works: chat, approvals and runs are on the right.';
    $('stage').append(note);
    return { setAgent() {}, handoff() {}, say() {}, select() {} };
  },
);
studio.select(selected);

function render() {
  renderHeader(state);
  renderActivity(state);
  renderApprovals(state);
  renderProposals(state);
  $('appr-count').textContent = String(state.drafts.length + state.proposals.length);
  renderChat(state, selected, typing, store);
}

async function refresh() {
  const snap = await api.state();
  dispatch({ type: 'snapshot', snap });
  for (const id of AGENT_IDS) studio.setAgent(id, state.agents[id].status, state.agents[id].task);
  fillSettings(state);
}

function dispatch(a: UiAction) {
  state = reduce(state, a);
  if (a.type !== 'snapshot') onEvent(a);
  if (state.needsRefresh) { state = { ...state, needsRefresh: false }; refresh().catch(() => {}); }
  render();
}

function onEvent(e: BusEvent) {
  if (e.type === 'agent_status') studio.setAgent(e.agent, e.status, e.task);
  if (e.type === 'handoff') studio.handoff(e.from, e.to);
  if (e.type === 'chat' && e.role === 'agent') { studio.say(e.agent, e.text); if (e.agent === selected) typing = false; }
  if (e.type === 'run' && e.state !== 'started') {
    toast(e.state === 'finished' ? 'Run finished' : (e.reason ?? 'Run stopped'));
    if (tab === 'marketing') renderMarketing(); else if (tab === 'reports') renderReports();
  }
}

connectEvents(e => dispatch(e), () => { refresh().catch(err => toast(err.message)); });
wireSettings(refresh);
wireTabs(t => { tab = t; if (t === 'marketing') renderMarketing(); if (t === 'reports') renderReports(); });
document.querySelectorAll<HTMLButtonElement>('#store-switch button').forEach(b => { b.onclick = () => { store = b.dataset.store as StoreId; render(); }; });

$('run').onclick = async () => {
  try { await api.run(); toast('Run started'); } catch (e) { toast((e as Error).message); if (!state.hasApiKey) $<HTMLDialogElement>('settings').showModal(); }
};

$('chat-form').addEventListener('submit', async ev => {
  ev.preventDefault();
  const input = $<HTMLInputElement>('chat-input');
  const text = input.value.trim(); if (!text) return;
  input.value = ''; typing = true; render();
  try { await send(selected, text, store); } catch (e) { typing = false; render(); toast((e as Error).message); }
});

render();
