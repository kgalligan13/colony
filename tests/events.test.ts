import { test, expect } from 'vitest';
import { openDb } from '../server/db';
import { Repo } from '../server/repo';
import { EventBus } from '../server/events';
import type { BusEvent } from '../server/types';

const mk = () => { const repo = new Repo(openDb(':memory:')); return { repo, bus: new EventBus(repo) }; };

test('emit delivers to every subscriber in order', () => {
  const { bus } = mk(); const seen: string[] = [];
  bus.on(e => seen.push('a:' + e.type)); bus.on(e => seen.push('b:' + e.type));
  bus.emit({ type: 'draft_ready', draftId: 1 });
  expect(seen).toEqual(['a:draft_ready', 'b:draft_ready']);
});

test('unsubscribe stops delivery', () => {
  const { bus } = mk(); const seen: BusEvent[] = [];
  const off = bus.on(e => seen.push(e)); off();
  bus.emit({ type: 'draft_ready', draftId: 1 });
  expect(seen).toHaveLength(0);
});

test('log events are persisted as activity', () => {
  const { bus, repo } = mk();
  bus.emit({ type: 'log', text: 'Scout found 3 ideas' });
  expect(repo.recentActivity(1)[0].text).toBe('Scout found 3 ideas');
});

test('a throwing subscriber does not stop the others', () => {
  const { bus } = mk(); let got = false;
  bus.on(() => { throw new Error('boom'); }); bus.on(() => { got = true; });
  bus.emit({ type: 'log', text: 'x' });
  expect(got).toBe(true);
});
