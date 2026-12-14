import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { IntegrationList, TopicFolders } from '../src/components/LibraryOverview.js';
import { libraryColor } from '../src/lib/library-color.js';
import { LibraryBrowser } from '../src/components/LibraryBrowser.js';
import { SkillList, skillGroups } from '../src/components/SkillList.js';
import type { Installation, PackageRecord } from '../src/shared/types.js';

const member = (id: string, name: string, description: string, agent: Installation['agent'], enabled: boolean | null): Installation => ({ id, name, description, agent, enabled, path: `/native/${agent}/${id}/SKILL.md`, scope: 'user' });
const pack = (...installations: Installation[]): PackageRecord => ({ id: 'motion-kit', name: 'unknown-owner/motion-kit', source: 'https://github.com/unknown-owner/motion-kit', description: '', installations, skillCount: new Set(installations.map(item => item.name)).size, collectionIds: [], updateState: 'unknown' });
const render = (source: PackageRecord, selectedId: string | null = null, query = '', agent: 'all' | 'codex' | 'claude' = 'all') => renderToStaticMarkup(createElement(LibraryBrowser, { packages: [source], selectedId, query, agent, disabled: false, onSelect() {}, onManage() {} }));

test('same-name library cards identify personal and project copies without adding scope to unrelated folders', () => {
  const personal = pack(member('a', 'unknown', 'Inspect a file.', 'codex', true));
  const project = { ...pack({ ...personal.installations[0], id: 'b', scope: 'project', projectPath: '/work/Atlas' }), id: 'second' };
  const markup = renderToStaticMarkup(createElement(LibraryBrowser, {
    packages: [personal, project], selectedId: null, query: '', agent: 'all', disabled: false, onSelect() {}, onManage() {},
  }));
  assert.match(markup, /class="installation-scope">Personal</);
  assert.match(markup, /class="installation-scope">Project \/ Atlas</);
  assert.doesNotMatch(render(personal), /installation-scope/);
});

test('library cards separate count and agent tags; source and native paths stay out of the overview', () => {
  const source = pack(member('one', 'animate', 'Build animations.', 'codex', true), member('two', 'animate', 'Build animations.', 'claude', true));
  const html = render(source);
  assert.match(html, /Open motion-kit, 1 skill, Codex, Claude Code/);
  assert.match(html, /1 skill.*Codex, Claude/);
  assert.match(html, /class="library-tile-meta">1 skill<\/span><span class="agent-tags">/);
  assert.doesNotMatch(html, /github\.com|library-tile-provenance|library-tile-scope|\/native\//);
});

test('reader preserves exact skills, availability and expanded installation paths', () => {
  const source = pack(member('one', 'scope:animate', 'Build animation sequences.', 'codex', true), { ...member('two', 'scope:animate', 'Build animation sequences.', 'claude', true), staleAt: '2026-10-24T12:00:00Z' });
  const html = render(source, source.id);
  assert.match(html, /title="scope:animate">animate/);
  assert.match(html, /Codex enabled/); assert.match(html, /Claude Code unknown/);
  assert.match(html, /class="skill-full-name">scope:animate/);
  assert.equal((html.match(/<p>Build animation sequences\.<\/p>/g) || []).length, 1);
  assert.doesNotMatch(html, /library-reader-source|library-reader-scope|github\.com/);
  assert.match(html, /Not confirmed/);
  assert.match(html, /Copy scope:animate codex path/);
});

test('global search exposes direct skill results while opened libraries retain all members', () => {
  const source = pack(member('one', 'animation-performance', 'Keep motion within the frame budget.', 'codex', true), member('two', 'animation-vocabulary', 'Name an unfamiliar animation effect.', 'codex', true));
  assert.match(render(source, null, 'frame budget'), /Read animation-performance in unknown-owner\/motion-kit/);
  const reader = render(source, source.id, 'frame budget');
  assert.match(reader, /title="animation-performance"/);
  assert.match(reader, /title="animation-vocabulary"/);
  const owner = render(source, source.id, 'unknown owner');
  assert.match(owner, /title="animation-performance"/); assert.match(owner, /title="animation-vocabulary"/);
});

test('generated purposes are searchable without losing full originals', () => {
  const original = 'Mark abruptly declining dissolved oxygen readings.';
  const source = pack({ ...member('one', 'unknown-purpose', original, 'codex', true), shortDescription: { text: 'Flag sudden ocean oxygen drops', provider: 'codex', generatedAt: '2026-10-21T12:00:00Z' } });
  for (const query of ['sudden ocean', 'dissolved oxygen']) {
    const html = render(source, source.id, query);
    assert.match(html, /Flag sudden ocean oxygen drops/); assert.ok(html.includes(`<p>${original}</p>`));
  }
  const filtered = renderToStaticMarkup(createElement(SkillList, { skills: skillGroups(source), initialQuery: 'sudden ocean', variant: 'reader' }));
  assert.match(filtered, /1 of 1 skills/);
});

test('no reader is implicitly selected and unknown selection returns to the folder grid', () => {
  const source = pack(member('one', 'animate', 'Build animations.', 'codex', true));
  for (const selected of [null, 'removed-library']) {
    const html = render(source, selected);
    assert.match(html, /library-selection-grid/); assert.doesNotMatch(html, /class="library-reader"/);
  }
  assert.match(render(source, source.id), /class="library-reader"/);
});

test('topic counts and folder colors respect actual classified skill files', () => {
  const item = { ...member('r', 'q7', 'Trace pottery origins.', 'codex', true), classification: { topics: ['research'] as ['research'], tags: ['Research'], provider: 'codex' as const, generatedAt: '2026-10-24T12:00:00Z' } };
  const source = pack(item, { ...item, id: 'copy', agent: 'claude' });
  const html = renderToStaticMarkup(createElement(TopicFolders, { packages: [source], disabled: false, agent: 'codex', onOpen() {} }));
  assert.match(html, /Open Research &amp; knowledge, 1 library/);
  assert.doesNotMatch(html, /Open Design &amp; frontend|2 libraries/);
  assert.match(html, /var\(--folder-dark-1\)/);
  assert.ok(render(source).includes(libraryColor(source)));
  assert.ok(render({ ...source, installations: [item] }).includes(libraryColor(source)));
});

test('agent filtering never borrows another installation update state or stale availability', () => {
  const source = { ...pack({ ...member('one', 'review', 'Review code.', 'claude', true), updateState: 'current' as const }, { ...member('two', 'review', 'Review code.', 'codex', true), updateState: 'available' as const }), updateState: 'available' as const };
  assert.doesNotMatch(render(source, null, '', 'claude'), /class="library-state" title="Update"/);
  assert.match(render(source, null, '', 'codex'), /class="library-state" title="Update"/);
  source.installations[1].staleAt = '2026-10-24T12:00:00Z';
  assert.doesNotMatch(render(source, null, '', 'claude'), /Stale|availability unknown/);
  assert.match(render(source, null, '', 'codex'), /class="library-state" title="Last confirmed, availability unknown"/);
});

test('integration rows keep real names, agent identity and useful descriptions without empty boilerplate', () => {
  const source = { ...pack({ ...member('connector', 'Gmail', '', 'codex', null), scope: 'plugin' as const, path: '/native/plugin', pluginId: 'gmail@native' }), name: 'Gmail', grouping: 'plugin' as const, skillCount: 0 };
  const html = renderToStaticMarkup(createElement(IntegrationList, { packages: [source], disabled: false, onInspect() {} }));
  assert.match(html, /Gmail/); assert.match(html, /Codex/);
  assert.doesNotMatch(html, /No description provided|github\.com/);
});


test('reader uses compact agent badges without hiding mixed or unknown availability', () => {
  const source = pack(member('one', 'animate', 'Build animations.', 'codex', true), member('two', 'animate', 'Build animations.', 'codex', false), { ...member('three', 'animate', 'Build animations.', 'claude', true), staleAt: '2026-10-25T10:00:00Z' });
  const html = render(source, source.id);
  assert.match(html, /aria-label="Codex: 1 enabled, 1 disabled"/);
  assert.match(html, /class="skill-agent-state">Mixed/);
  assert.match(html, /aria-label="Claude Code unknown"/);
  assert.match(html, /class="skill-agent-state">Unknown/);
});

test('reader exposes a confirmed skill repository and keeps unknown sources absent', () => {
  const known = pack({ ...member('one', 'animate', 'Build animations.', 'codex', true), source: { repository: 'https://github.com/unknown/skills', subpath: 'animate' } });
  assert.match(render(known, known.id), /href="https:\/\/github.com\/unknown\/skills"/);
  const unknown = pack(member('one', 'animate', 'Build animations.', 'codex', true));
  assert.doesNotMatch(render(unknown, unknown.id), /skill-source/);
});


test('controlled library search filters within the reader and handles zero matches', () => {
  const source = pack(member('a', 'animate', 'Build animation sequences.', 'codex', true), member('b', 'audit', 'Review security boundaries.', 'claude', false));
  const reader = (searchQuery: string) => renderToStaticMarkup(createElement(LibraryBrowser, { packages: [source], selectedId: source.id, query: '', readerQuery: searchQuery, disabled: false, onSelect() {}, onManage() {} }));
  assert.match(reader('security'), /title="audit"/);
  assert.doesNotMatch(reader('security'), /title="animate"/);
  assert.match(reader('unmatchable'), /No skills match/);
  assert.doesNotMatch(reader('unmatchable'), /title="animate"|title="audit"/);
  assert.match(reader(''), /title="animate"/);
  assert.match(reader(''), /class="skill-task-group" open=""/);
  assert.match(reader('security'), /Disabled/);
});
