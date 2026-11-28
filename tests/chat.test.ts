import { test, expect } from 'vitest';
import { openDb } from '../server/db';
import { Repo } from '../server/repo';
import { EventBus } from '../server/events';
import { chatWithAgent, CAP_REPLY } from '../server/chat';
import { CapReachedError } from '../server/llm/budget';
import type { Llm, RunOpts } from '../server/llm/client';
import type { BusEvent } from '../server/types';

function setup(impl: (o: RunOpts<any>) => Promise<{ text: string; parsed: any }>) {
  const repo = new Repo(openDb(':memory:'));
  const bus = new EventBus(repo);
  const events: BusEvent[] = []; bus.on(e => events.push(e));
  const calls: RunOpts<any>[] = [];
  const llm: Llm = { run: async (o: any) => { calls.push(o); return impl(o); } } as Llm;
  return { repo, bus, events, calls, deps: { llm, repo, bus } };
}

test('a reply is stored and both messages are emitted', async () => {
  const { deps, repo, events } = setup(async () => ({ text: 'Planners are trending.', parsed: undefined }));
  expect(await chatWithAgent(deps, 'scout', "what's trending?")).toBe('Planners are trending.');
  expect(repo.recentChats('scout', 10)).toEqual([{ role: 'user', text: "what's trending?" }, { role: 'agent', text: 'Planners are trending.' }]);
  expect(events.filter(e => e.type === 'chat')).toEqual([
    { type: 'chat', agent: 'scout', role: 'user', text: "what's trending?", store: 'etsy' },
    { type: 'chat', agent: 'scout', role: 'agent', text: 'Planners are trending.', store: 'etsy' },
  ]);
});

test('save_instruction stores a standing instruction', async () => {
  const { deps, repo } = setup(async o => {
    const tool: any = o.tools!.find((t: any) => t.name === 'save_instruction');
    await tool.run({ text: 'focus on planners', appliesTo: 'scout' });
    return { text: 'Saved. I will focus on planners.', parsed: undefined };
  });
  await chatWithAgent(deps, 'scout', 'focus on planners from now on');
  expect(repo.activeInstructions('scout')).toContain('focus on planners');
});

test('an instruction for all agents applies to every agent', async () => {
  const { deps, repo } = setup(async o => {
    await (o.tools!.find((t: any) => t.name === 'save_instruction') as any).run({ text: 'no wedding items', appliesTo: 'all' });
    return { text: 'ok', parsed: undefined };
  });
  await chatWithAgent(deps, 'hub', 'no wedding items anywhere');
  expect(repo.activeInstructions('maker')).toContain('no wedding items');
});

test('when the cap is reached the agent says so without failing', async () => {
  const { deps } = setup(async () => { throw new CapReachedError(); });
  expect(await chatWithAgent(deps, 'lister', 'hi')).toBe(CAP_REPLY);
  expect(CAP_REPLY).toBe("I've hit today's spending limit. Raise it in Settings or talk to me tomorrow.");
});

test('history sent to the model is capped at 20 messages', async () => {
  const { deps, repo, calls } = setup(async () => ({ text: 'ok', parsed: undefined }));
  for (let i = 0; i < 30; i++) repo.addChat('analyst', i % 2 ? 'agent' : 'user', 'm' + i);
  await chatWithAgent(deps, 'analyst', 'latest');
  const msgs = calls[0].messages;
  expect(msgs.length).toBeLessThanOrEqual(21);
  expect(msgs.at(-1)).toEqual({ role: 'user', content: 'latest' });
  expect(msgs[0].role).toBe('user');
});

test('chat tools never include publishing or starting runs', async () => {
  const { deps, calls } = setup(async () => ({ text: 'ok', parsed: undefined }));
  await chatWithAgent(deps, 'hub', 'hi');
  expect(calls[0].tools!.map((t: any) => t.name).sort()).toEqual(['recent_drafts', 'save_instruction', 'shop_summary']);
});

const shopifyFake = (): any => ({
  shopName: async () => 'PawsEase',
  storeInfo: async () => ({ policies: [{ title: 'Refund policy', body: '30 days' }], pages: [], shippingRates: ['Standard Shipping: $5.99'] }),
  findOrder: async () => ({ name: '#1001', createdAt: '2026-11-20', totalUsd: 30, lines: [], fulfillmentStatus: 'FULFILLED', tracking: [{ company: 'USPS', number: '94', url: 'u' }], shippingAddress: '1 Home St' }),
  allProducts: async () => [{ id: 'p', title: 'Bed', handle: 'bed', status: 'ACTIVE', variants: [{ price: '39.99' }], imageUrls: ['https://cdn.shopify.com/a.jpg'] }],
});

test('chat history and instructions do not leak between stores', async () => {
  const { deps, repo, calls } = setup(async () => ({ text: 'ok', parsed: undefined }));
  repo.addChat('scout', 'user', 'etsy question'); repo.addChat('scout', 'agent', 'etsy answer');
  await chatWithAgent({ ...deps, shopify: shopifyFake() }, 'scout', 'dog question', 'shopify');
  expect(JSON.stringify(calls[0].messages)).not.toContain('etsy question');
  expect(calls[0].system).toContain('PawsEase');
  expect(repo.recentChats('scout', 10, 'shopify').map(c => c.text)).toEqual(['dog question', 'ok']);
  expect(repo.recentChats('scout', 10).map(c => c.text)).toEqual(['etsy question', 'etsy answer']);
});

test('support works on Shopify with policy and order tools, and order lookups hide personal details', async () => {
  let orderResult = '';
  const { deps, events, calls } = setup(async o => {
    orderResult = await (o.tools!.find((t: any) => t.name === 'find_order') as any).run({ orderNumber: '1001' });
    return { text: 'Your order shipped.', parsed: undefined };
  });
  await chatWithAgent({ ...deps, shopify: shopifyFake() }, 'support', 'Where is order 1001?');
  expect(calls[0].tools!.map((t: any) => t.name).sort()).toEqual(['find_order', 'save_instruction', 'store_policies']);
  expect(orderResult).toContain('USPS');
  expect(orderResult).not.toContain('Home St');
  expect(events.find(e => e.type === 'chat')).toMatchObject({ agent: 'support', store: 'shopify' });
});

test('marketer gets the product list tool', async () => {
  const { deps, calls } = setup(async () => ({ text: 'ok', parsed: undefined }));
  await chatWithAgent({ ...deps, shopify: shopifyFake() }, 'marketer', 'make 3 pins for the bed');
  expect(calls[0].tools!.map((t: any) => t.name).sort()).toEqual(['save_instruction', 'shop_products']);
});
