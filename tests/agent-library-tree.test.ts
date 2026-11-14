import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentLibraryTree } from '../src/components/AgentLibraryTree.js';
import type { Installation, PackageRecord } from '../src/shared/types.js';

const member = (id: string, agent: Installation['agent']): Installation => ({ id, agent, name: id, description: 'Trace pottery origins.', path: `/native/${agent}/${id}/SKILL.md`, scope: 'user', enabled: false, classification: { topics: ['research'], tags: ['Research'], provider: 'codex', generatedAt: '2026-10-24T12:00:00Z' } });
const pack = (id: string, installations: Installation[]): PackageRecord => ({ id, name: id, description: '', installations, skillCount: 1, collectionIds: [], updateState: 'unknown' });
const packages = [pack('opaque-codex-library', [member('q7', 'codex')]), pack('claude-only-library', [member('r8', 'claude')]), pack('shared-library', [member('x9', 'codex'), member('x9-copy', 'claude')])];

test('one scoped topic tree replaces duplicate agent branches', () => {
  const html = renderToStaticMarkup(createElement(AgentLibraryTree, { packages, active: true, agent: 'all', libraryId: null, disabled: false, onSelect() {} }));
  assert.match(html, /All libraries<\/span><small>3<\/small>/);
  assert.doesNotMatch(html, /Expand Codex folders|Claude Code folders/);
  assert.equal((html.match(/aria-label="All topics"/g) || []).length, 1);
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
  assert.match(html, /All libraries/);
  assert.doesNotMatch(html, /enabled|Open opaque-codex-library/);
});

test('unknown libraries appear under their classified topic for the selected agent only', () => {
  const html = renderToStaticMarkup(createElement(AgentLibraryTree, { packages, active: true, agent: 'codex', topic: 'research', libraryId: 'opaque-codex-library', disabled: false, onSelect() {} }));
  assert.match(html, /Open opaque-codex-library for Codex in Research &amp; knowledge/);
  assert.match(html, /Open shared-library for Codex in Research &amp; knowledge/);
  assert.doesNotMatch(html, /Open claude-only-library|Design &amp; frontend/);
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
});

test('integrations do not inflate skill branch counts; disabled navigation stays disabled', () => {
  const integration = pack('connector', [{ ...member('connector', 'codex'), scope: 'plugin', pluginId: 'connector@native', path: '/native/connector', description: '' }]);
  const html = renderToStaticMarkup(createElement(AgentLibraryTree, { packages: [...packages, integration], active: true, agent: 'claude', topic: 'research', libraryId: null, disabled: true, onSelect() {} }));
  assert.match(html, /All libraries<\/span><small>2<\/small>/);
  assert.match(html, /disabled=""[^>]*aria-label="Open claude-only-library/);
  assert.doesNotMatch(html, /Open opaque-codex-library|Open connector/);
});

test('a reader opened from All libraries expands its classified topic without a manual mapping', () => {
  const html = renderToStaticMarkup(createElement(AgentLibraryTree, { packages, active: true, agent: 'all', libraryId: 'opaque-codex-library', disabled: false, onSelect() {} }));
  assert.match(html, /Collapse Research &amp; knowledge libraries/);
  assert.match(html, /data-tree-library="opaque-codex-library"[^>]*aria-current="page"/);
  assert.match(html, /aria-label="All topics"/);
});
