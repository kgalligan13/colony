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

const ALLOWED_TAGS = new Set(['p', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i', 'br', 'h3', 'h4']);
/** Keeps only simple formatting tags with no attributes; drops scripts, styles, iframes, links and everything else. */
export function sanitizeHtml(html: string): string {
  return html
    .replace(/<(script|style|iframe|object|embed|template)[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi, (tag, name: string) => {
      const n = name.toLowerCase();
      if (!ALLOWED_TAGS.has(n)) return '';
      if (n === 'br') return '<br>';
      return tag.startsWith('</') ? `</${n}>` : `<${n}>`;
    })
    .replace(/<(?![a-z/])/gi, '&lt;')
    .trim();
}
