/** Phrases the Shopify listings and marketing must never use: health claims, fake proof, fake urgency. */
const BANNED: RegExp[] = [
  /\bcure[sd]?\b/i, /\btreats? (anxiety|arthritis|pain|stress)\b/i, /\bheal(s|ing)?\b/i, /\brelieves? (pain|anxiety|arthritis|stress)\b/i,
  /\breduces? (anxiety|pain|stress)\b/i, /\barthritis relief\b/i, /\bpain relief\b/i, /\bvet[- ]?(approved|recommended)\b/i, /\bclinically\b/i,
  /\bproven to\b/i, /\bguaranteed to\b/i, /\blimited time only\b/i, /\bonly \d+ left\b/i, /\b\d+% off\b/i, /\bfive[- ]star\b/i, /\bcustomers love\b/i,
];

export class CopyRuleError extends Error { constructor(m: string) { super(m); this.name = 'CopyRuleError'; } }

export function findBannedPhrase(text: string): string | null {
  for (const re of BANNED) { const m = text.match(re); if (m) return m[0]; }
  return null;
}

export function assertCleanCopy(text: string): void {
  const hit = findBannedPhrase(text);
  if (hit) throw new CopyRuleError(`Not allowed in our copy: "${hit}" (no health claims, fake reviews or fake urgency)`);
}
