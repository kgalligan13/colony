import { test, expect } from 'vitest';
import { assertCleanCopy, CopyRuleError } from '../../server/shopify/copy';
import { sanitizeHtml } from '../../server/shopify/copy';

test.each(['Relieves arthritis pain', 'Cures anxiety fast', 'Vet-approved comfort', 'Clinically shown', 'Proven to calm dogs', 'Only 3 left!', 'Customers love it', 'Limited time only'])('rejects "%s"', t => {
  expect(() => assertCleanCopy(t)).toThrow(CopyRuleError);
});
test.each(['Soft raised rim for head support', 'A cozy spot to curl up', 'Treat game for dogs', 'Healthy-looking coat? Not our job: we make beds.'])('accepts "%s"', t => {
  expect(() => assertCleanCopy(t)).not.toThrow();
});
test('names the phrase that broke the rule', () => {
  expect(() => assertCleanCopy('This bed relieves pain')).toThrow(/relieves pain/i);
});

test('sanitizeHtml keeps simple formatting and removes everything else', () => {
  expect(sanitizeHtml('<p class="x" onclick="evil()">Soft <strong>steam</strong></p><script>alert(1)</script><iframe src="//x"></iframe><a href="https://spam">buy</a><ul><li>One</li></ul><br/>'))
    .toBe('<p>Soft <strong>steam</strong></p>buy<ul><li>One</li></ul><br>');
  expect(sanitizeHtml('<img src=x onerror=alert(1)>Safe')).toBe('Safe');
});
