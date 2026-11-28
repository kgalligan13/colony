import { test, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import Anthropic from '@anthropic-ai/sdk';
import { openDb } from '../../server/db';
import { Repo } from '../../server/repo';
import { EventBus } from '../../server/events';
import { createLlm, MissingKeyError, BadKeyError, RefusalError, OutputError } from '../../server/llm/client';
import { CapReachedError } from '../../server/llm/budget';
import { fakeClient, msg, text } from './fake';
import type { BusEvent } from '../../server/types';

function setup(queue: any[], withClient = true) {
  const repo = new Repo(openDb(':memory:'));
  const bus = new EventBus(repo);
  const events: BusEvent[] = []; bus.on(e => events.push(e));
  const dataDir = mkdtempSync(join(tmpdir(), 'acr-'));
  const f = fakeClient(queue);
  const llm = createLlm({ repo, bus, dataDir, client: withClient ? f.client : undefined });
  return { repo, events, llm, calls: f.calls };
}
const base = { agent: 'scout' as const, system: 'sys', messages: [{ role: 'user' as const, content: 'hi' }] };

test('no key and no client rejects with MissingKeyError', async () => {
  const { llm } = setup([], false);
  await expect(llm.run(base)).rejects.toThrow(MissingKeyError);
  await expect(llm.run(base)).rejects.toThrow('Add your Anthropic API key in Settings');
});

test('a call records cost and emits a cost event', async () => {
  const { llm, repo, events } = setup([msg([text('hello')])]);
  const r = await llm.run(base);
  expect(r.text).toBe('hello');
  // 1000 in * $4/M + 500 out * $20/M = 0.004 + 0.01
  expect(repo.costsSince('2000-01-01')).toBeCloseTo(0.014);
  expect(events.find(e => e.type === 'cost')).toMatchObject({ type: 'cost', capUsd: 5 });
});

test('at the cap the client is never called', async () => {
  const { llm, repo, calls } = setup([msg([text('x')])]);
  repo.addCost({ agent: 'scout', model: 'claude-opus-5-5', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, usd: 5 });
  await expect(llm.run(base)).rejects.toThrow(CapReachedError);
  expect(calls).toHaveLength(0);
});

test('refusal throws RefusalError', async () => {
  const { llm } = setup([msg([], 'refusal')]);
  await expect(llm.run(base)).rejects.toThrow(RefusalError);
});

test('max_tokens throws OutputError', async () => {
  const { llm } = setup([msg([text('cut')], 'max_tokens')]);
  await expect(llm.run(base)).rejects.toThrow(OutputError);
});

test('schema output that does not validate throws OutputError', async () => {
  const { llm } = setup([msg([text('{"a": "not a number"}')])]);
  await expect(llm.run({ ...base, schema: z.object({ a: z.number() }) })).rejects.toThrow(OutputError);
});

test('schema output is parsed', async () => {
  const { llm } = setup([msg([text('{"a": 2}')])]);
  const r = await llm.run({ ...base, schema: z.object({ a: z.number() }) });
  expect(r.parsed).toEqual({ a: 2 });
});

test('request uses settings model and effort, fallbacks, and no thinking field', async () => {
  const { llm, calls } = setup([msg([text('ok')])]);
  await llm.run(base);
  const p = calls[0];
  expect(p.model).toBe('claude-opus-5-5');
  expect(p.output_config.effort).toBe('medium');
  expect(p.fallbacks).toBe('default');
  expect(p.betas).toContain('server-side-fallback-2026-07-01');
  expect(p).not.toHaveProperty('thinking');
  expect(p).not.toHaveProperty('tool_choice');
});

test('tools are run and results sent back; each turn is cap-checked and costed', async () => {
  let ran: unknown;
  const { llm, calls, repo } = setup([
    msg([{ type: 'tool_use', id: 't1', name: 'add', input: { x: 2 } }], 'tool_use'),
    msg([text('done')]),
  ]);
  const r = await llm.run({ ...base, tools: [{ name: 'add', description: 'adds', schema: z.object({ x: z.number() }), run: async (i: { x: number }) => { ran = i; return 'added'; } }] });
  expect(ran).toEqual({ x: 2 });
  expect(r.text).toBe('done');
  expect(calls).toHaveLength(2);
  expect(calls[1].messages.at(-1).content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 't1', content: 'added' });
  expect(calls[0].tools[0]).toMatchObject({ name: 'add', input_schema: { type: 'object' } });
  expect(repo.costsSince('2000-01-01')).toBeCloseTo(0.028);
});

test('invalid tool input returns an error result instead of running the tool', async () => {
  let ran = false;
  const { llm, calls } = setup([
    msg([{ type: 'tool_use', id: 't1', name: 'add', input: { x: 'two' } }], 'tool_use'),
    msg([text('ok')]),
  ]);
  await llm.run({ ...base, tools: [{ name: 'add', description: 'adds', schema: z.object({ x: z.number() }), run: async () => { ran = true; return ''; } }] });
  expect(ran).toBe(false);
  expect(calls[1].messages.at(-1).content[0]).toMatchObject({ is_error: true });
});

test('an authentication error becomes BadKeyError', async () => {
  const err = new Anthropic.AuthenticationError(401, { error: { message: 'invalid x-api-key' } }, 'invalid x-api-key', new Headers());
  const { llm } = setup([err]);
  await expect(llm.run(base)).rejects.toThrow(BadKeyError);
});

test('when a fallback ran, every attempt is billed', async () => {
  const usage: any = { input_tokens: 1000, output_tokens: 500, iterations: [
    { type: 'message', model: 'claude-opus-5-5', input_tokens: 1000, output_tokens: 200 },
    { type: 'fallback_message', model: 'claude-opus-4-8', input_tokens: 1000, output_tokens: 500 },
  ] };
  const { llm, repo } = setup([msg([text('ok')], 'end_turn', usage)]);
  await llm.run(base);
  // 1000*4/M + 200*20/M = 0.008 ; 1000*5/M + 500*25/M = 0.0175
  expect(repo.costsSince('2000-01-01')).toBeCloseTo(0.0255);
});

test('max_tokens shrinks to what the remaining budget can pay for', async () => {
  const { llm, repo, calls } = setup([msg([text('ok')])]);
  repo.addCost({ agent: 'scout', model: 'claude-opus-5-5', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, usd: 4.9 });
  await llm.run(base);
  expect(calls[0].max_tokens).toBeLessThanOrEqual(5000); // $0.10 left at $20 per million output tokens
  expect(calls[0].max_tokens).toBeGreaterThanOrEqual(1024);
});
