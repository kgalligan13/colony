export type AgentId = 'scout' | 'maker' | 'lister' | 'analyst' | 'hub' | 'marketer' | 'support';
export const AGENT_IDS: AgentId[] = ['scout', 'maker', 'lister', 'analyst', 'hub', 'marketer', 'support'];
export type StoreId = 'etsy' | 'shopify';
export type AgentStatus = 'idle' | 'working' | 'waiting';
export type Mode = 'practice' | 'live';
export type Effort = 'low' | 'medium' | 'high';
export type DraftStatus = 'pending' | 'approved' | 'sent_back' | 'exported' | 'published' | 'failed';

export const DEFAULT_NICHE = 'pet grooming products for cats and dogs, led by a steam grooming brush';
export interface ShopifySettings { domain: string; niche: string; multiplier: number; floor: number; ceilingUsd: number; autoPricing: boolean; tagAllowlist: string[]; feePct: number; feeFixedUsd: number; connectedAt: string | null }
export interface Settings { etsyEnabled: boolean; mode: Mode; capUsd: number; model: string; effort: Effort; runTime: string; shopify: ShopifySettings }
export type ProposalKind = 'cleanup' | 'draft' | 'price';
export interface ShopifyProposal { id: number; kind: ProposalKind; productGid: string; productTitle: string; before: unknown; after: unknown; status: 'pending' | 'approved' | 'sent_back' | 'failed' | 'dismissed'; note: string | null; error: string | null }
export interface PriceChange { id: number; productGid: string; variantGid: string; oldPrice: string; newPrice: string; reason: string; at: string; undone: boolean }
export type ContentKind = 'pin' | 'slideshow' | 'google_title' | 'ad' | 'outreach';
export interface ContentItem { id: number; week: string; kind: ContentKind; payload: Record<string, unknown>; posted: boolean }
export type WeeklyPiece = 'report' | 'repricing' | 'ideas' | 'pack';
export interface Idea { id: number; runId: number; title: string; niche: string; keywords: string[]; priceLowCents: number; priceHighCents: number; rationale: string }
export interface Product { id: number; ideaId: number; spec: unknown; pdfPaths: string[]; imagePaths: string[] }
export interface Draft { id: number; productId: number; title: string; tags: string[]; description: string; priceCents: number; status: DraftStatus; note: string | null; etsyListingId: number | null }
export interface Sale { receiptId: number; listingId: number; title: string; amountCents: number; soldAt: string }
export interface CostRow { agent: AgentId; model: string; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; usd: number; at?: string }

export type BusEvent =
  | { type: 'agent_status'; agent: AgentId; status: AgentStatus; task: string }
  | { type: 'handoff'; from: AgentId; to: AgentId; summary: string }
  | { type: 'draft_ready'; draftId: number }
  | { type: 'draft_resolved'; draftId: number; decision: 'approved' | 'sent_back'; store?: StoreId }
  | { type: 'chat'; agent: AgentId; role: 'user' | 'agent'; text: string; store?: StoreId }
  | { type: 'cost'; todayUsd: number; capUsd: number }
  | { type: 'log'; text: string }
  | { type: 'run'; state: 'started' | 'finished' | 'stopped' | 'failed'; reason?: string };
