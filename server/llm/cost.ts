/** Prices in USD per million tokens (Anthropic first-party rates). Cache writes are billed at 1.25x input. */
export const PRICES: Record<string, { in: number; out: number; cacheRead: number }> = {
  'claude-opus-5-5': { in: 4, out: 20, cacheRead: 0.2 },
  'claude-sonnet-5-5': { in: 2, out: 10, cacheRead: 0.1 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5, cacheRead: 0.01 },
};

export interface UsageLike { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }

export function usageToUsd(model: string, u: UsageLike): number {
  const p = PRICES[model];
  if (!p) throw new Error(`No price for model ${model}`);
  const M = 1_000_000;
  return (u.input_tokens * p.in + u.output_tokens * p.out + (u.cache_read_input_tokens ?? 0) * p.cacheRead
    + (u.cache_creation_input_tokens ?? 0) * p.in * 1.25) / M;
}
