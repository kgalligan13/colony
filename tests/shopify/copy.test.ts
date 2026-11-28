import { test, expect } from 'vitest';
import { assertCleanCopy, CopyRuleError } from '../../server/shopify/copy';

test.each(['Relieves arthritis pain', 'Cures anxiety fast', 'Vet-approved comfort', 'Clinically shown', 'Proven to calm dogs', 'Only 3 left!', 'Customers love it', 'Limited time only'])('rejects "%s"', t => {
  expect(() => assertCleanCopy(t)).toThrow(CopyRuleError);
});
test.each(['Soft raised rim for head support', 'A cozy spot to curl up', 'Treat game for dogs', 'Healthy-looking coat? Not our job: we make beds.'])('accepts "%s"', t => {
  expect(() => assertCleanCopy(t)).not.toThrow();
});
test('names the phrase that broke the rule', () => {
  expect(() => assertCleanCopy('This bed relieves pain')).toThrow(/relieves pain/i);
});
