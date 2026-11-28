import { AGENT_IDS, type AgentId, type AgentStatus, type BusEvent, type Draft, type Settings } from '../server/types';

export interface UiState {
  agents: Record<AgentId, { status: AgentStatus; task: string }>;
  drafts: Draft[];
  activity: { at: string; text: string }[];
  chats: Record<AgentId, { role: 'user' | 'agent'; text: string }[]>;
  todayUsd: number;
  capUsd: number;
  running: boolean;
  banner: string | null;
  needsRefresh: boolean;
  settings: Settings | null;
  hasApiKey: boolean;
  etsyConnected: boolean;
  etsy: { keystring?: string; shopId?: number; taxonomyId?: number };
}

export interface Snapshot {
  settings: Settings; hasApiKey: boolean; etsyConnected: boolean; etsy: UiState['etsy']; drafts: Draft[];
  activity: { at: string; text: string }[]; todayUsd: number; running: boolean; agents: UiState['agents'];
}
export type UiAction = BusEvent | { type: 'snapshot'; snap: Snapshot };

const perAgent = <T>(f: () => T) => Object.fromEntries(AGENT_IDS.map(a => [a, f()])) as Record<AgentId, T>;

export function initialState(): UiState {
  return {
    agents: perAgent(() => ({ status: 'idle' as AgentStatus, task: '' })), drafts: [], activity: [], chats: perAgent(() => []),
    todayUsd: 0, capUsd: 3, running: false, banner: null, needsRefresh: false, settings: null, hasApiKey: false, etsyConnected: false, etsy: {},
  };
}

export function reduce(s: UiState, e: UiAction): UiState {
  switch (e.type) {
    case 'snapshot': {
      const x = e.snap;
      return { ...s, settings: x.settings, capUsd: x.settings.capUsd, hasApiKey: x.hasApiKey, etsyConnected: x.etsyConnected, etsy: x.etsy,
        drafts: x.drafts, activity: x.activity, todayUsd: x.todayUsd, running: x.running, agents: x.agents, needsRefresh: false };
    }
    case 'agent_status': return { ...s, agents: { ...s.agents, [e.agent]: { status: e.status, task: e.task } } };
    case 'draft_ready': return { ...s, needsRefresh: true };
    case 'draft_resolved': return { ...s, drafts: s.drafts.filter(d => d.id !== e.draftId) };
    case 'chat': return { ...s, chats: { ...s.chats, [e.agent]: [...s.chats[e.agent], { role: e.role, text: e.text }] } };
    case 'cost': return { ...s, todayUsd: e.todayUsd, capUsd: e.capUsd };
    case 'log': return { ...s, activity: [{ at: new Date().toISOString(), text: e.text }, ...s.activity].slice(0, 30) };
    case 'run':
      if (e.state === 'started') return { ...s, running: true, banner: null };
      return { ...s, running: false, banner: e.state === 'finished' ? null : (e.reason ?? 'The run stopped'), needsRefresh: true };
    case 'handoff': return s;
  }
}
