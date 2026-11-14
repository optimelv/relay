import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compactValue } from '../src/lib/compactValue';

test('compact values preserve short strings and disambiguating path endings', () => {
  assert.equal(compactValue('/skills/J/SKILL.md'), '/skills/J/SKILL.md');
  assert.equal(compactValue('x'.repeat(48)), 'x'.repeat(48));
  const prefix = '/Users/Aleksandra/Documents/';
  const suffix = '/customer-feedback-workflows/SKILL.md';
  const original = prefix + '👩'.repeat(100) + suffix;
  const compact = compactValue(original);
  assert(compact.startsWith(prefix.slice(0, 16)));
  assert(compact.endsWith(suffix.slice(-24)));
  assert.equal(Array.from(compact).length, 41);
  assert(!compact.includes('\ufffd'));
  assert.equal(original, prefix + '👩'.repeat(100) + suffix);
});
