export type AgentId = 'scout' | 'maker' | 'lister' | 'analyst' | 'hub';
export const AGENT_IDS: AgentId[] = ['scout', 'maker', 'lister', 'analyst', 'hub'];
export type AgentStatus = 'idle' | 'working' | 'waiting';
export type Mode = 'practice' | 'live';
export type Effort = 'low' | 'medium' | 'high';
export type DraftStatus = 'pending' | 'approved' | 'sent_back' | 'exported' | 'published' | 'failed';

export interface Settings { mode: Mode; capUsd: number; model: string; effort: Effort; runTime: string }
export interface Idea { id: number; runId: number; title: string; niche: string; keywords: string[]; priceLowCents: number; priceHighCents: number; rationale: string }
export interface Product { id: number; ideaId: number; spec: unknown; pdfPaths: string[]; imagePaths: string[] }
export interface Draft { id: number; productId: number; title: string; tags: string[]; description: string; priceCents: number; status: DraftStatus; note: string | null; etsyListingId: number | null }
export interface Sale { receiptId: number; listingId: number; title: string; amountCents: number; soldAt: string }
export interface CostRow { agent: AgentId; model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; usd: number; at?: string }

export type BusEvent =
  | { type: 'agent_status'; agent: AgentId; status: AgentStatus; task: string }
  | { type: 'handoff'; from: AgentId; to: AgentId; summary: string }
  | { type: 'draft_ready'; draftId: number }
  | { type: 'draft_resolved'; draftId: number; decision: 'approved' | 'sent_back' }
  | { type: 'chat'; agent: AgentId; role: 'user' | 'agent'; text: string }
  | { type: 'cost'; todayUsd: number; capUsd: number }
  | { type: 'log'; text: string }
  | { type: 'run'; state: 'started' | 'finished' | 'stopped' | 'failed'; reason?: string };
