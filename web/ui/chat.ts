import type { AgentId, StoreId } from '../../server/types';
import type { UiState } from '../state';
import { LOOKS, STATUS_LABEL } from '../scene/bots';
import { api } from '../api';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const GREETING: Record<AgentId, string> = {
  scout: 'Hi, I’m Scout. I find what people are buying. Ask me what’s trending, or tell me what to look for.',
  maker: 'Hi, I’m Maker. I design the printables and photos. Tell me what styles you like.',
  lister: 'Hi, I’m Lister. I write titles, tags and descriptions. Ask me about pricing or search.',
  analyst: 'Hi, I’m Analyst. I check what sold and why. Ask me how things are going.',
  marketer: 'Hi, I’m the Marketer. Every Monday I prepare your posts and ad text for the Shopify store. Ask me for pins, slideshows or ad text anytime.',
  support: 'Hi, I’m Support. Paste a customer’s message and I’ll draft a reply you can send.',
  hub: 'Hi, I’m the Coordinator. Tell me what you want and I’ll pass it to the right agent.',
};

export const SHOPIFY_ONLY: AgentId[] = ['marketer', 'support'];
export function renderChat(s: UiState, selected: AgentId, typing: boolean, store: StoreId = 'etsy') {
  const effective: StoreId = SHOPIFY_ONLY.includes(selected) ? 'shopify' : store;
  const sw = $('store-switch'); sw.hidden = SHOPIFY_ONLY.includes(selected);
  sw.querySelectorAll<HTMLButtonElement>('button').forEach(b => b.classList.toggle('on', b.dataset.store === effective));
  const look = LOOKS[selected], st = s.agents[selected];
  $('sel-dot').style.background = look.css;
  $('sel-name').textContent = look.name;
  $('sel-role').textContent = look.role;
  const status = $('sel-status'); status.textContent = STATUS_LABEL[st.status]; status.className = `status ${st.status}`;
  $('sel-task').textContent = st.task || (st.status === 'idle' ? 'Waiting for the next run' : '');
  $<HTMLInputElement>('chat-input').placeholder = `Message ${look.name}…`;
  const box = $('msgs'); box.replaceChildren();
  const msgs = [{ role: 'agent' as const, text: GREETING[selected] }, ...s.chats[selected].filter(m => m.store === effective)];
  for (const m of msgs) { const d = document.createElement('div'); d.className = `msg ${m.role}`; d.textContent = m.text; box.append(d); }
  if (typing) { const d = document.createElement('div'); d.className = 'msg agent typing'; d.textContent = '•••'; box.append(d); }
  box.scrollTop = box.scrollHeight;
}

/** Sends a message; the reply arrives over the event stream as a chat event. */
export async function send(agent: AgentId, text: string, store: StoreId = 'etsy'): Promise<void> { await api.chat(agent, text, SHOPIFY_ONLY.includes(agent) ? 'shopify' : store); }
