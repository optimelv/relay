import assert from 'node:assert/strict';
import test from 'node:test';
import { externalLink } from '../server/external-link.js';

test('native document links open only credential-free HTTPS URLs', () => {
  assert.equal(externalLink('https://github.com/openai/skills'), 'https://github.com/openai/skills');
  assert.equal(externalLink('https://example.com/terms?lang=en#privacy'), 'https://example.com/terms?lang=en#privacy');
  for (const link of ['javascript:alert(1)', 'file:///etc/passwd', 'http://example.com', 'https://user:secret@example.com', 'not a URL', `https://example.com/${'x'.repeat(2048)}`]) assert.equal(externalLink(link), undefined);
});
