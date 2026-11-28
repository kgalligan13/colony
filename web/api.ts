import type { BusEvent, Draft, Settings, AgentId } from '../server/types';
import type { Snapshot } from './state';

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const send = method === 'GET' ? undefined : JSON.stringify(body ?? {});
  const res = await fetch(url, { method, headers: send === undefined ? {} : { 'Content-Type': 'application/json' }, body: send });
  if (res.status === 204) return undefined as T;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `Something went wrong (${res.status})`);
  return json as T;
}

export const api = {
  state: () => call<Snapshot>('GET', '/api/state'),
  run: () => call<{ ok: true }>('POST', '/api/run'),
  approve: (id: number) => call<Draft>('POST', `/api/drafts/${id}/approve`),
  sendBack: (id: number, note: string) => call<Draft>('POST', `/api/drafts/${id}/send-back`, { note }),
  chat: (agent: AgentId, text: string) => call<{ reply: string }>('POST', '/api/chat', { agent, text }),
  saveSettings: (patch: Partial<Settings>) => call<Settings>('PUT', '/api/settings', patch),
  saveKey: (key: string) => call<void>('PUT', '/api/secrets/anthropic', { key }),
  saveEtsy: (b: { keystring: string; sharedSecret: string; shopId: number; taxonomyId?: number }) => call<void>('PUT', '/api/secrets/etsy', b),
  importSales: (csv: string) => call<{ added: number }>('POST', '/api/sales/import', { csv }),
};

/** Live events over WebSocket, reconnecting with backoff. `onOpen` fires on every (re)connect so the caller can resync. */
export function connectEvents(onEvent: (e: BusEvent) => void, onOpen: () => void) {
  let delay = 500;
  const open = () => {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.onopen = () => { delay = 500; onOpen(); };
    ws.onmessage = m => { try { onEvent(JSON.parse(m.data)); } catch { /* ignore malformed */ } };
    ws.onclose = () => { setTimeout(open, delay); delay = Math.min(delay * 2, 10_000); };
  };
  open();
}
