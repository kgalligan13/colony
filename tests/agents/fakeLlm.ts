import type { Llm, RunOpts } from '../../server/llm/client';
/** Returns queued results ({parsed} objects, or Errors to throw) and records every call. */
export function fakeLlm(queue: any[]) {
  const calls: RunOpts<any>[] = [];
  const llm: Llm = {
    async run(o) { calls.push(o); const n = queue.shift(); if (n instanceof Error) throw n; if (n === undefined) throw new Error('fake llm queue empty'); return { text: JSON.stringify(n), parsed: n }; },
  };
  return { llm, calls };
}
