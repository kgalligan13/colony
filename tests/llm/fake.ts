/** A stand-in for the Anthropic client: returns queued messages and records request bodies. */
export function fakeClient(queue: any[]) {
  const calls: any[] = [];
  const client: any = {
    beta: { messages: { stream: (params: any) => { calls.push(JSON.parse(JSON.stringify(params))); const next = queue.shift(); return { finalMessage: async () => { if (next instanceof Error) throw next; if (!next) throw new Error('fake queue empty'); return next; } }; } } },
  };
  return { client, calls };
}
export const msg = (content: any[], stop_reason = 'end_turn', usage = { input_tokens: 1000, output_tokens: 500 }, model = 'claude-opus-5-5') =>
  ({ id: 'm', type: 'message', role: 'assistant', model, content, stop_reason, usage });
export const text = (t: string) => ({ type: 'text', text: t });
