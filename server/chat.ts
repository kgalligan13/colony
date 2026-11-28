import { z } from 'zod';
import type { Llm, AgentTool } from './llm/client';
import { MissingKeyError, BadKeyError } from './llm/client';
import { CapReachedError } from './llm/budget';
import type { Repo } from './repo';
import type { EventBus } from './events';
import { AGENT_IDS, type AgentId } from './types';
import { systemPrompt } from './agents/prompts';

export const CAP_REPLY = "I've hit today's spending limit. Raise it in Settings or talk to me tomorrow.";
const HISTORY = 20;

function tools(repo: Repo): AgentTool[] {
  return [
    {
      name: 'save_instruction',
      description: 'Save a standing instruction from the shop owner so it applies to future runs. Use when the owner tells you to change how you or the team work.',
      schema: z.object({ text: z.string().min(3).max(300), appliesTo: z.enum(['all', ...AGENT_IDS]) }),
      run: ({ text, appliesTo }: { text: string; appliesTo: string }) => {
        repo.addInstruction(appliesTo === 'all' ? null : (appliesTo as AgentId), text);
        return `Saved for ${appliesTo === 'all' ? 'every agent' : appliesTo}.`;
      },
    },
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
export async function chatWithAgent(deps: { llm: Llm; repo: Repo; bus: EventBus }, agent: AgentId, text: string): Promise<string> {
  const { llm, repo, bus } = deps;
  // History: last 20 messages, starting with the owner and with roles alternating.
  const history: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of repo.recentChats(agent, HISTORY)) {
    const role = m.role === 'user' ? 'user' : 'assistant';
    if (!history.length && role === 'assistant') continue;
    if (history.at(-1)?.role === role) history.at(-1)!.content += `\n\n${m.text}`;
    else history.push({ role, content: m.text });
  }
  if (history.at(-1)?.role === 'user') history.pop(); // keep the new message as the only trailing user turn

  repo.addChat(agent, 'user', text);
  bus.emit({ type: 'chat', agent, role: 'user', text });

  const pending = repo.listDrafts('pending');
  const context = `\n\nYou are chatting with the shop owner in the control room. Keep replies short (2-4 sentences) and plain.${pending.length ? `\nDrafts waiting for the owner: ${pending.map(d => `"${d.title}"`).join(', ')}.` : ''}\nYou can't publish, change prices on Etsy, or start runs; the owner does those with the buttons in the control room.`;

  let reply: string;
  try {
    const r = await llm.run({ agent, system: systemPrompt(agent, repo.activeInstructions(agent)) + context, tools: tools(repo), messages: [...history, { role: 'user', content: text }], maxTokens: 4000 });
    reply = r.text.trim() || 'Done.';
  } catch (e) {
    if (e instanceof CapReachedError) reply = CAP_REPLY;
    else if (e instanceof MissingKeyError || e instanceof BadKeyError) reply = e.message;
    else reply = `Sorry, something went wrong: ${(e as Error).message}`;
  }
  repo.addChat(agent, 'agent', reply);
  bus.emit({ type: 'chat', agent, role: 'agent', text: reply });
  return reply;
}
