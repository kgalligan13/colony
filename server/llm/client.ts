import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import type { Repo } from '../repo';
import type { EventBus } from '../events';
import type { AgentId } from '../types';
import { getSettings, readApiKey } from '../settings';
import { assertUnderCap, todaySpendUsd } from './budget';
import { PRICES, usageToUsd } from './cost';

export class MissingKeyError extends Error { constructor() { super('Add your Anthropic API key in Settings'); this.name = 'MissingKeyError'; } }
export class BadKeyError extends Error { constructor() { super('Your API key was rejected'); this.name = 'BadKeyError'; } }
export class RefusalError extends Error { constructor(detail = 'The model declined this request') { super(detail); this.name = 'RefusalError'; } }
export class OutputError extends Error { constructor(detail: string) { super(detail); this.name = 'OutputError'; } }

/** A tool the agent can call; runs on this machine. */
export interface AgentTool<I = any> { name: string; description: string; schema: z.ZodType<I>; run: (input: I) => Promise<string> | string }
/** An Anthropic server tool, passed through as-is (e.g. web search). */
export interface ServerTool { type: string; name: string; [k: string]: unknown }

export interface RunOpts<T> {
  agent: AgentId;
  system: string;
  messages: Anthropic.MessageParam[];
  tools?: (AgentTool | ServerTool)[];
  schema?: z.ZodType<T>;
  maxTokens?: number;
}
export interface Llm { run<T = string>(o: RunOpts<T>): Promise<{ text: string; parsed: T | undefined }> }

const MAX_TURNS = 12;
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const isServerTool = (t: AgentTool | ServerTool): t is ServerTool => 'type' in t;

export function createLlm(deps: { repo: Repo; bus: EventBus; dataDir: string; client?: Anthropic }): Llm {
  const { repo, bus, dataDir } = deps;
  let cached: { key: string; client: Anthropic } | undefined;

  function client(): Anthropic {
    if (deps.client) return deps.client;
    const key = readApiKey(dataDir);
    if (!key) throw new MissingKeyError();
    if (cached?.key !== key) cached = { key, client: new Anthropic({ apiKey: key }) };
    return cached.client;
  }

  function record(agent: AgentId, settingsModel: string, m: { model: string; usage: any }) {
    const priced = (model: string) => (PRICES[model] ? model : settingsModel); // unknown fallback model: estimate
    const u = m.usage;
    // When a fallback ran, each attempt is billed; usage.iterations holds the per-attempt amounts.
    const parts: { model: string; usage: any }[] = Array.isArray(u.iterations) && u.iterations.length
      ? u.iterations.map((it: any) => ({ model: it.model ?? m.model, usage: it }))
      : [{ model: m.model, usage: { ...u, server_tool_use: null } }];
    let usd = parts.reduce((sum, p) => sum + usageToUsd(priced(p.model), { ...p.usage, server_tool_use: null }), 0);
    usd += usageToUsd(priced(m.model), { input_tokens: 0, output_tokens: 0, server_tool_use: u.server_tool_use });
    const tok = (k: string) => parts.reduce((s2, p) => s2 + (p.usage[k] ?? 0), 0);
    repo.addCost({ agent, model: m.model, inputTokens: tok('input_tokens'), outputTokens: tok('output_tokens'),
      cacheReadTokens: tok('cache_read_input_tokens'), cacheWriteTokens: tok('cache_creation_input_tokens'), usd });
    const settings = getSettings(repo);
    bus.emit({ type: 'cost', todayUsd: todaySpendUsd(repo), capUsd: settings.capUsd });
  }

  /** Never ask for more output than the rest of today's budget can pay for (at least 1024 tokens). */
  function affordableMaxTokens(requested: number, model: string, capUsd: number): number {
    const left = Math.max(0, capUsd - todaySpendUsd(repo));
    const perToken = (PRICES[model]?.out ?? PRICES['claude-opus-5-5'].out) / 1_000_000;
    return Math.max(1024, Math.min(requested, Math.floor(left / perToken)));
  }

  async function run<T>(o: RunOpts<T>): Promise<{ text: string; parsed: T | undefined }> {
    const c = client();
    const local = new Map<string, AgentTool>();
    const toolDefs = (o.tools ?? []).map(t => {
      if (isServerTool(t)) return t;
      local.set(t.name, t);
      const { $schema, ...input_schema } = z.toJSONSchema(t.schema) as any;
      return { name: t.name, description: t.description, input_schema };
    });
    const messages: any[] = [...o.messages];

    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const settings = getSettings(repo);
      assertUnderCap(repo, settings);
      const params: any = {
        model: settings.model,
        max_tokens: affordableMaxTokens(o.maxTokens ?? 32000, settings.model, settings.capUsd),
        system: o.system,
        messages,
        output_config: { effort: settings.effort, ...(o.schema ? { format: zodOutputFormat(o.schema as any) } : {}) },
        betas: [FALLBACK_BETA],
        fallbacks: 'default',
      };
      if (toolDefs.length) params.tools = toolDefs;

      let m: any;
      try {
        m = await c.beta.messages.stream(params).finalMessage();
      } catch (err) {
        if (err instanceof Anthropic.AuthenticationError) throw new BadKeyError();
        throw err;
      }
      record(o.agent, settings.model, m);

      if (m.stop_reason === 'refusal') throw new RefusalError(m.stop_details?.explanation ?? undefined);
      if (m.stop_reason === 'max_tokens') throw new OutputError('The reply was cut off before it finished');

      messages.push({ role: 'assistant', content: m.content });
      if (m.stop_reason === 'pause_turn') continue;

      if (m.stop_reason === 'tool_use') {
        const results = [];
        for (const block of m.content.filter((b: any) => b.type === 'tool_use')) {
          const tool = local.get(block.name);
          if (!tool) { results.push({ type: 'tool_result', tool_use_id: block.id, is_error: true, content: `Unknown tool ${block.name}` }); continue; }
          const input = tool.schema.safeParse(block.input);
          if (!input.success) { results.push({ type: 'tool_result', tool_use_id: block.id, is_error: true, content: `Invalid input: ${input.error.message}` }); continue; }
          try {
            results.push({ type: 'tool_result', tool_use_id: block.id, content: String(await tool.run(input.data)) });
          } catch (err) {
            results.push({ type: 'tool_result', tool_use_id: block.id, is_error: true, content: `Tool failed: ${(err as Error).message}` });
          }
        }
        messages.push({ role: 'user', content: results });
        continue;
      }

      const text = m.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
      if (!o.schema) return { text, parsed: undefined };
      let json: unknown;
      try { json = JSON.parse(text); } catch { throw new OutputError('The reply was not valid JSON'); }
      const parsed = o.schema.safeParse(json);
      if (!parsed.success) throw new OutputError(`The reply did not match the expected shape: ${parsed.error.message}`);
      return { text, parsed: parsed.data };
    }
    throw new OutputError('The agent took too many steps without finishing');
  }

  return { run };
}
