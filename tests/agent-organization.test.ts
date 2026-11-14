import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { createSkillDescriptions, descriptionKey } from '../server/skill-descriptions.js';
import { validateDescriptions } from '../server/description-agent.js';
import { organizePackage, skillOrganization, skillInView, topicTags } from '../src/shared/library-organization.js';
import { LibraryBrowser } from '../src/components/LibraryBrowser.js';
import type { Installation, PackageRecord } from '../src/shared/types.js';

const item = (id: string, topics: NonNullable<Installation['classification']>['topics'], tags: string[], agent: Installation['agent'] = 'codex'): Installation => ({ id, name: id, agent, scope: 'user', enabled: true, path: `/native/${id}/SKILL.md`, description: 'Compare isotopic signatures in ancient pottery.', classification: { topics, tags, provider: 'codex', generatedAt: '2026-10-21T12:00:00Z' } });
const pack = (...installations: Installation[]): PackageRecord => ({ id: 'unfamiliar', name: 'design-music-marketplace', source: 'https://github.com/unseen-owner/animation-tools', description: '', installations, skillCount: installations.length, collectionIds: [], updateState: 'unknown' });
const input = [{ id: 'opaque', name: 'qX7', description: 'Compare isotopic signatures in ancient pottery.' }];
const valid = { id: 'opaque', text: 'Trace pottery origins from isotope signatures', topics: ['research'], tags: ['research'] };

test('semantic output validates bounded topic and tag vocabularies without trusting arbitrary category names', () => {
  assert.deepEqual(validateDescriptions({ descriptions: [valid] }, input)[0].tags, ['Research']);
  for (const fields of [
    { topics: ['new-random-folder'] }, { topics: ['design', 'code', 'media'] }, { topics: ['research', 'research'] },
    { tags: ['A', 'Research'] }, { tags: ['a'.repeat(29)] }, { tags: ['Research', 'research'] }, { tags: ['One', 'Two', 'Three'] }, { tags: ['Bad\nTag'] },
    { text: null }, { text: null, topics: ['code'], tags: [] },
  ]) assert.throws(() => validateDescriptions({ descriptions: [{ ...valid, ...fields }] }, input));
  assert.deepEqual(validateDescriptions({ descriptions: [{ id: 'opaque', text: null, topics: [], tags: [] }] }, input)[0].topics, []);
});

test('semantic tasks win over misleading names, exclusions and library origins; minority tasks stay reachable', () => {
  const records = [item('frontend-animation', ['research'], ['Archaeometry']), ...Array.from({ length: 8 }, (_, i) => item(`a${i}`, ['code'], ['Development'])), item('music-library', ['writing'], ['Translation'])];
  const result = organizePackage(pack(...records, { ...records[0], id: 'copy', agent: 'claude' }));
  assert.deepEqual(new Set(result.topics), new Set(['research', 'code', 'writing']));
  assert.deepEqual(skillOrganization(records[0]), { topics: ['research'], tags: ['Archaeometry'] });
  assert.ok(topicTags('research', [pack(...records)]).includes('Archaeometry'));
  assert.equal(skillInView(records[0], 'design'), false);
  assert.equal(skillInView(records[0], 'research', 'Archaeometry', 'codex'), true);
  assert.equal(skillInView(records[0], 'research', 'Translation'), false);
  assert.equal(skillInView(records[0], 'research', 'Archaeometry', 'claude'), false);
  const unknown = item('design-component', [], []);
  assert.deepEqual(organizePackage(pack(unknown)).topics, ['unsorted'], 'An explicit uncertain agent result must not become a guessed name-based category');
  const tool = { ...unknown, path: '/native/plugin', scope: 'plugin' as const };
  assert.equal(organizePackage({ ...pack(tool), skillCount: 0 }).kind, 'integration');
});

test('topic, task and agent filtering expose only matching skills while Manage retains the complete source record', () => {
  const original = pack(item('q-research', ['research'], ['Archaeometry']), item('q-code', ['code'], ['Development']), item('q-language', ['writing'], ['Translation'], 'claude'));
  const html = renderToStaticMarkup(createElement(LibraryBrowser, { packages: [original], selectedId: original.id, query: '', topic: 'research', tag: 'Archaeometry', agent: 'codex', disabled: false, onSelect() {}, onManage() {} }));
  assert.match(html, /aria-label="1 skill in/); assert.match(html, /title="q-research"/);
  assert.doesNotMatch(html, /title="q-code"|title="q-language"/);
  assert.doesNotMatch(html, /title="q-code"|title="q-language"/); assert.equal(original.installations.length, 3);
});

test('existing descriptions survive upgrade while semantic enrichment uses a new key and is persisted', async () => {
  const base = await mkdtemp('/private/tmp/relay-organization-migrate-');
  const source: Installation = { ...item('q7', ['research'], ['Research']), classification: undefined, shortDescription: undefined };
  const old = createHash('sha256').update(JSON.stringify(['purpose-v1-sol-low-haiku', 'codex', source.name, source.description])).digest('hex');
  const path = `${base}/skill-descriptions.json`;
  await writeFile(path, JSON.stringify({ version: 1, entries: { [old]: { text: 'Previously cached purpose', provider: 'codex', generatedAt: '2026-10-21T12:00:00Z' } }, failures: {} }));
  let finish!: (values: Array<{ id: string; text: string; topics: ['research']; tags: string[] }>) => void;
  let calls = 0;
  const worker = await createSkillDescriptions({ dataDir: base, describe: async () => { calls++; return new Promise(resolve => { finish = resolve; }); } });
  try {
    assert.notEqual(descriptionKey(source, 'codex'), old);
    worker.enqueue([source, { ...source, id: 'claude-copy', agent: 'claude' }], 'codex');
    assert.equal(calls, 1); assert.equal(worker.attach([source], 'codex')[0].shortDescription?.text, 'Previously cached purpose');
    assert.equal(worker.attach([source], 'codex')[0].classification, undefined);
    finish([{ id: descriptionKey(source, 'codex'), text: 'Trace pottery origins from isotope signatures', topics: ['research'], tags: ['Archaeometry'] }]);
    for (let attempt = 0; worker.status('codex').pending && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(worker.attach([source], 'codex')[0].classification?.tags, ['Archaeometry']);
    assert.ok(JSON.parse(await readFile(path, 'utf8')).entries[old], 'Legacy cache was preserved');
    await worker.dispose();
    const restored = await createSkillDescriptions({ dataDir: base, describe: async () => { assert.fail('A cached classification must not regenerate.'); } });
    try { restored.enqueue([source], 'codex'); assert.equal(restored.status('codex').pending, 0); assert.deepEqual(restored.attach([source], 'codex')[0].classification?.topics, ['research']); }
    finally { await restored.dispose(); }
  } finally { await worker.dispose(); await rm(base, { recursive: true, force: true }); }
});
