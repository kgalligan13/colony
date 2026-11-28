import { z } from 'zod';
import type { Llm, AgentTool } from './llm/client';
import { MissingKeyError, BadKeyError } from './llm/client';
import { CapReachedError } from './llm/budget';
import type { Repo } from './repo';
import type { EventBus } from './events';
import { AGENT_IDS, type AgentId, type StoreId } from './types';
import type { ShopifyApi } from './shopify/client';
import { systemPrompt } from './agents/prompts';
import { getSettings } from './settings';

export const CAP_REPLY = "I've hit today's spending limit. Raise it in Settings or talk to me tomorrow.";
const HISTORY = 20;

function saveInstructionTool(repo: Repo, store: StoreId): AgentTool {
  return {
      name: 'save_instruction',
      description: 'Save a standing instruction from the shop owner so it applies to future runs. Use when the owner tells you to change how you or the team work.',
      schema: z.object({ text: z.string().min(3).max(300), appliesTo: z.enum(['all', ...AGENT_IDS]) }),
      run: ({ text, appliesTo }: { text: string; appliesTo: string }) => {
        repo.addInstruction(appliesTo === 'all' ? null : (appliesTo as AgentId), text, store);
        return `Saved for ${appliesTo === 'all' ? 'every agent' : appliesTo} (${store === 'shopify' ? 'Shopify store' : 'Etsy shop'}).`;
      },
  };
}

let storeInfoCache: { at: number; text: string } | null = null;
function shopifyTools(repo: Repo, agent: AgentId, shopify: ShopifyApi): AgentTool[] {
  const list: AgentTool[] = [saveInstructionTool(repo, 'shopify')];
  if (agent === 'support') {
    list.push({
      name: 'store_policies',
      description: "The store's returns, shipping and terms policies, published pages (FAQ etc.) and shipping rates. Use before promising anything.",
      schema: z.object({}),
      run: async () => {
        if (storeInfoCache && Date.now() - storeInfoCache.at < 10 * 60_000) return storeInfoCache.text;
        const i = await shopify.storeInfo();
        const text = [...i.policies.map(p => `## ${p.title}\n${p.body}`), ...i.pages.map(p => `## ${p.title}\n${p.body}`), `## Shipping rates\n${i.shippingRates.join('\n')}`].join('\n\n').slice(0, 12000);
        storeInfoCache = { at: Date.now(), text };
        return text;
      },
    }, {
      name: 'find_order',
      description: "Look up an order's status and tracking by its order number (e.g. 1001). Returns no personal details.",
      schema: z.object({ orderNumber: z.string().min(1).max(20) }),
      run: async ({ orderNumber }: { orderNumber: string }) => {
        const o = await shopify.findOrder(orderNumber);
        if (!o) return 'No order with that number was found (orders older than 60 days may not be visible). Ask the customer to double-check the number.';
        // Only status and tracking leave this function, never addresses, emails or payment details.
        return JSON.stringify({ order: o.name, placed: o.createdAt.slice(0, 10), fulfillment: o.fulfillmentStatus, tracking: o.tracking });
      },
    });
  } else {
    list.push({
      name: 'shop_products',
      description: "The store's active products with price, link handle and photo URLs.",
      schema: z.object({}),
      run: async () => (await shopify.allProducts()).map(p => `${p.title} | $${p.variants[0]?.price ?? '?'} | /products/${p.handle} | ${p.imageUrls.slice(0, 4).join(' ')}`).join('\n') || 'No products yet.',
    });
  }
  return list;
}

function tools(repo: Repo): AgentTool[] {
  return [
    saveInstructionTool(repo, 'etsy'),
    {
      name: 'shop_summary',
      description: 'Numbers about the shop: listings done, sales in the last 7 and 28 days, drafts waiting for approval.',
      schema: z.object({}),
      run: () => {
        const day = 86400_000;
        const sum = (days: number) => { const s = repo.salesSince(new Date(Date.now() - days * day).toISOString()); return `${s.length} sales, $${(s.reduce((a, x) => a + x.amountCents, 0) / 100).toFixed(2)}`; };
        const drafts = repo.listDrafts();
        const n = (st: string) => drafts.filter(d => d.status === st).length;
        return [`Live on Etsy: ${n('published')}`, `Exported for manual upload: ${n('exported')}`, `Waiting for approval: ${n('pending')}`,
          `Sent back for changes: ${n('sent_back')}`, `Last 7 days: ${sum(7)}`, `Last 28 days: ${sum(28)}`].join('\n');
      },
    },
    {
      name: 'recent_drafts',
      description: 'The most recent listing drafts with their status, price and title.',
      schema: z.object({ limit: z.number().int().min(1).max(20).default(5) }),
      run: ({ limit }: { limit: number }) => repo.listDrafts().slice(-limit).reverse()
        .map(d => `#${d.id} ${d.status} $${(d.priceCents / 100).toFixed(2)} — ${d.title}${d.note ? ` (note: ${d.note})` : ''}`).join('\n') || 'No drafts yet.',
    },
  ];
}

/** Talk to one agent. Never throws for spending-limit or key problems; the agent explains instead. */
export async function chatWithAgent(deps: { llm: Llm; repo: Repo; bus: EventBus; shopify?: ShopifyApi }, agent: AgentId, text: string, storeIn: StoreId = 'etsy'): Promise<string> {
  const { llm, repo, bus } = deps;
  const store: StoreId = agent === 'marketer' || agent === 'support' ? 'shopify' : storeIn;
  // History: last 20 messages, starting with the owner and with roles alternating.
  const history: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of repo.recentChats(agent, HISTORY, store)) {
    const role = m.role === 'user' ? 'user' : 'assistant';
    if (!history.length && role === 'assistant') continue;
    if (history.at(-1)?.role === role) history.at(-1)!.content += `\n\n${m.text}`;
    else history.push({ role, content: m.text });
  }
  if (history.at(-1)?.role === 'user') history.pop(); // keep the new message as the only trailing user turn

  repo.addChat(agent, 'user', text, store);
  bus.emit({ type: 'chat', agent, role: 'user', text, store });

  const pending = repo.listDrafts('pending');
  const context = `\n\nYou are chatting with the shop owner in the control room. Keep replies short (2-4 sentences) and plain.${pending.length ? `\nDrafts waiting for the owner: ${pending.map(d => `"${d.title}"`).join(', ')}.` : ''}\nYou can't publish, change prices on Etsy, or start runs; the owner does those with the buttons in the control room.`;

  let reply: string;
  try {
    let system: string, agentTools: AgentTool[];
    if (store === 'shopify') {
      if (!deps.shopify) throw new Error('Shopify is not set up in this app');
      const shopName = await deps.shopify.shopName().catch(() => 'the store');
      const proposals = repo.listProposals('pending');
      system = systemPrompt(agent, repo.activeInstructions(agent, 'shopify'), 'shopify', { name: shopName, niche: getSettings(repo).shopify.niche })
        + `\n\nYou are chatting with the owner of ${shopName} in the control room. Keep replies short (2-4 sentences) and plain.`
        + (proposals.length ? `\nChanges waiting for the owner: ${proposals.map(p => `"${p.productTitle}"`).join(', ')}.` : '')
        + (agent === 'support' ? `\nThe owner pastes customer messages. Draft a reply the owner can copy and send: short, kind, only promising what the policies say, signed "${shopName}". Never ask for or repeat personal details.` : '')
        + `\nYou can't publish, post, send messages or change the store; the owner does those.`;
      agentTools = shopifyTools(repo, agent, deps.shopify);
    } else {
      system = systemPrompt(agent, repo.activeInstructions(agent)) + context;
      agentTools = tools(repo);
    }
    const r = await llm.run({ agent, system, tools: agentTools, messages: [...history, { role: 'user', content: text }], maxTokens: 4000 });
    reply = r.text.trim() || 'Done.';
  } catch (e) {
    if (e instanceof CapReachedError) reply = CAP_REPLY;
    else if (e instanceof MissingKeyError || e instanceof BadKeyError) reply = e.message;
    else reply = `Sorry, something went wrong: ${(e as Error).message}`;
  }
  repo.addChat(agent, 'agent', reply, store);
  bus.emit({ type: 'chat', agent, role: 'agent', text: reply, store });
  return reply;
}
