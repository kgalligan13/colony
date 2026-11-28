import { test, expect } from 'vitest';
import { usageToUsd } from '../../server/llm/cost';

test('opus 5.5 input is $4 per million', () => expect(usageToUsd('claude-opus-5-5', { input_tokens: 1_000_000, output_tokens: 0 })).toBeCloseTo(4));
test('opus 5.5 output is $20 per million', () => expect(usageToUsd('claude-opus-5-5', { input_tokens: 0, output_tokens: 100_000 })).toBeCloseTo(2));
test('cache reads are $0.20 per million', () => expect(usageToUsd('claude-opus-5-5', { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1_000_000 })).toBeCloseTo(0.2));
test('cache writes are 1.25x input', () => expect(usageToUsd('claude-sonnet-5-5', { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000 })).toBeCloseTo(2.5));
test('null cache fields count as zero', () => expect(usageToUsd('claude-haiku-5-5', { input_tokens: 1_000_000, output_tokens: 0, cache_read_input_tokens: null })).toBeCloseTo(0.1));
test('unknown model throws', () => expect(() => usageToUsd('nope', { input_tokens: 1, output_tokens: 1 })).toThrow('No price'));

test('web searches cost $10 per thousand', () => expect(usageToUsd('claude-opus-5-5', { input_tokens: 0, output_tokens: 0, server_tool_use: { web_search_requests: 5 } })).toBeCloseTo(0.05));
test('known fallback models have prices', () => expect(usageToUsd('claude-opus-4-8', { input_tokens: 1_000_000, output_tokens: 0 })).toBeCloseTo(5));
