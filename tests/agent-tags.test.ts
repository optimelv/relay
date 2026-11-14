import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentTags } from '../src/components/AgentTags.js';

test('agent tags deduplicate installations and keep names separate without text separators', () => {
  const html = renderToStaticMarkup(createElement(AgentTags, { agents: ['codex', 'claude', 'codex'] }));
  assert.equal((html.match(/agent-tag codex/g) || []).length, 1);
  assert.equal((html.match(/agent-tag claude/g) || []).length, 1);
  assert.match(html, />Claude Code</);
  assert.doesNotMatch(html, /·/);
});
