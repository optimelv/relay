import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createAgentsAdapter } from '../server/agents.js';
import { createHub } from '../server/hub.js';
import { cleanDescription, matchingSkills, organizePackage, packageMatches, packageName, textMatches, topicTags } from '../src/shared/library-organization.js';
import type { Installation, PackageRecord } from '../src/shared/types.js';

const member = (name: string, description: string, agent: Installation['agent'] = 'codex'): Installation => ({ id: name + agent, name, description, agent, path: `/native/${agent}/${name}/SKILL.md`, enabled: true, scope: 'user' });
const pack = (...installations: Installation[]): PackageRecord => ({ id: 'unseen-package', name: 'unseen-package', description: '', installations, skillCount: installations.filter(item => item.path.endsWith('/SKILL.md')).length, collectionIds: [], updateState: 'unknown' });

test('previously unseen neutral names are categorized by task, without known authors or source links', () => {
  for (const [description, topic] of [
    ['Build animations and review interface transitions.', 'design'],
    ['Test software, debug failures and catch regressions.', 'code'],
    ['Review scientific evidence and research primary sources.', 'research'],
    ['Write and edit documents, presentations and prose.', 'writing'],
    ['Analyze datasets and explain business metrics.', 'business'],
    ['Manage agent context, memory and delegation.', 'workflow'],
    ['Prüft wissenschaftliche Recherche und Quellen.', 'research'],
  ]) assert.equal(organizePackage(pack(member('q7', description))).topics[0], topic, description);
});

test('unknown media, ideation and visualization tasks work with neutral names and unrelated repositories', () => {
  for (const [description, topic, tag] of [
    ['Create and edit playlists from songs discussed in a conversation.', 'media', 'Music & audio'],
    ['Find music, podcasts and audiobooks for a mood or activity.', 'media', 'Music & audio'],
    ['Parallel divergent ideation for coding agents. Explore decisions from multiple perspectives.', 'workflow', 'Ideation'],
    ['Brainstorm possible approaches and compare cognitive frames.', 'workflow', 'Ideation'],
    ['Create visualizations and interactive tools directly in conversation.', 'research', 'Visualization'],
    ['Explain concepts through diagrams and simulations.', 'research', 'Visualization'],
  ]) {
    for (const name of ['q7', 'r84', 'a3b9']) {
      const original = pack(member(name, description));
      const result = organizePackage({ ...original, name: 'Never seen before', source: 'https://github.com/unknown-owner/unrelated-source' });
      assert.equal(result.topics[0], topic, description); assert.ok(result.tags.includes(tag));
    }
  }
});

test('positive trigger clauses and declared package metadata explain opaque names without letting exclusions or examples overrule the task', () => {
  assert.deepEqual(organizePackage(pack(member('q7', 'A helper skill for shared collections. Use when creating playlists or finding podcasts.'))).topics, ['media']);
  assert.deepEqual(organizePackage(pack(member('q7', 'A helpful utility. Excludes music, podcasts and playlists. Skip for coding or software testing.'))).topics, ['unsorted']);
  assert.deepEqual(organizePackage(pack(member('q7', 'Build accessible interface components. Use when researching marketing analytics and software deployment.'))).topics, ['design']);
  assert.deepEqual(organizePackage(pack(member('q7', 'Shape responses into low-friction communication. Use for software and research conversations.'))).topics, ['workflow']);
  const root = { ...member('q8', 'Music and podcasts for you'), path: '/native/plugin', scope: 'plugin' as const };
  assert.deepEqual(organizePackage(pack(root, member('q7', 'An opaque helper.'))).topics, ['media']);
  const known = member('q7', 'Build accessible interface components.');
  const empty = { ...known, agent: 'claude' as const, id: 'empty', description: '' };
  assert.deepEqual(organizePackage(pack(known, empty)), organizePackage(pack(empty, known)));
});

test('task search matches words in any order, separators and accents, and reports actual member matches', () => {
  const p = pack(member('q7', 'Review accessible interface components and animations.'), member('q8', 'Write résumé documents.'));
  assert.ok(packageMatches(p, 'animations accessible'));
  assert.ok(packageMatches(p, 'resume'));
  assert.ok(textMatches('a frame-budget check', 'frame budget'));
  assert.equal(textMatches('frame budget', 'frame missing'), false);
  assert.deepEqual(matchingSkills(p, 'accessible animations').map(item => item.name), ['q7']);
  assert.deepEqual(matchingSkills(p, 'resume').map(item => item.name), ['q8']);
  assert.deepEqual(matchingSkills(p, ''), []);
  assert.deepEqual(matchingSkills({ ...p, name: 'Unique owner label' }, 'Unique owner'), []);
});

test('search resolves one skill or library record, never unrelated member words or longer words', () => {
  const unrelated = pack(member('q7', 'Connect model providers and set budgets.'), member('q8', 'Create a backend framework.'));
  assert.equal(packageMatches(unrelated, 'frame budget'), false);
  assert.equal(packageMatches(unrelated, 'budget frame'), false);
  assert.equal(packageMatches(pack(member('q9', 'Build a framework with budgets.')), 'frame budget'), false);
  const relevant = { ...pack(member('animation-performance', 'Keep web animations inside the frame budget.'), member('other', 'Write documents.')), name: 'unseen-owner/library', source: 'https://github.com/unseen-owner/library' };
  assert.ok(packageMatches(relevant, 'frame budget'));
  assert.ok(packageMatches(relevant, 'budget frame'));
  assert.deepEqual(matchingSkills(relevant, 'unseen owner frame budget').map(item => item.name), ['animation-performance']);
  assert.deepEqual(matchingSkills(relevant, 'unseen owner'), []);
  assert.ok(packageMatches(relevant, 'anim'));
  assert.equal(packageMatches(relevant, '***'), false);
  assert.equal(textMatches('frame budget', 'frame budgets'), false);
});

test('ambiguous or missing task information stays visible in Unsorted; exclusions do not assign topics', () => {
  assert.deepEqual(organizePackage(pack(member('q7', 'Useful helper.'))).topics, ['unsorted']);
  assert.deepEqual(organizePackage(pack(member('q7', ''))).topics, ['unsorted']);
  const result = organizePackage(pack(member('q7', 'Research scientific sources. Not for coding or software testing.')));
  assert.deepEqual(result.topics, ['research']);
  assert.deepEqual(organizePackage(pack(member('q7', 'Review keyboard interaction and accessible names for coding agents.'))).topics, ['design']);
});

test('agent-scoped search excludes another agent’s skills and cached classification, but keeps source identity', () => {
  const source = { ...pack(member('a', 'Write resumes.', 'codex'), member('b', 'Trace coral oxygen drops.', 'claude')), name: 'unseen-owner/library', source: 'https://github.com/unseen-owner/library' };
  const cached = { ...source, description: 'Trace coral oxygen drops', organization: { ...organizePackage(source), summary: 'Trace coral oxygen drops', tags: ['Coral'] } };
  assert.equal(packageMatches(cached, 'coral oxygen', 'codex'), false);
  assert.equal(packageMatches(cached, 'coral', 'codex'), false);
  assert.equal(packageMatches(cached, 'coral oxygen', 'claude'), true);
  assert.equal(packageMatches(cached, 'unseen owner', 'codex'), true);
  assert.equal(packageMatches(pack(member('a', 'Write resumes.')), 'resumes', 'claude'), false);
});

test('mixed libraries can appear in several topics and duplicate agent installations do not affect ranking', () => {
  const a = member('q1', 'Create accessible interface components.');
  const b = member('q2', 'Validate datasets and statistical dashboards.');
  const mixed = organizePackage(pack(a, b));
  assert.ok(mixed.topics.includes('design')); assert.ok(mixed.topics.includes('business'));
  assert.deepEqual(organizePackage(pack(a, { ...a, id: 'duplicate', agent: 'claude' }, b)), mixed);
  assert.equal(organizePackage(pack({ ...a, enabled: false, staleAt: new Date().toISOString() })).kind, 'skills');
});

test('different namespaces with the same member suffix retain both tasks in either order', () => {
  const research = member('a:review', 'Research scientific evidence.');
  const data = member('b:review', 'Analyze datasets and business metrics.');
  for (const members of [[research, data], [data, research]]) {
    assert.deepEqual(new Set(organizePackage(pack(...members)).topics), new Set(['research', 'business']));
    const duplicate = { ...research, agent: 'claude' as const, id: 'other-agent' };
    assert.deepEqual(organizePackage(pack(...members, duplicate)).topics, organizePackage(pack(...members)).topics);
  }
});

test('empty native tools and unavailable account contents are separate, while plugins containing skills stay in Skills', () => {
  const root: Installation = { ...member('unknown-service', 'Read and manage messages.'), path: '/native/plugins/service', scope: 'plugin', pluginId: 'service@market' };
  assert.equal(organizePackage(pack(root)).kind, 'integration');
  assert.equal(organizePackage(pack({ ...root, pluginOrigin: 'account', localAvailable: false })).kind, 'uninspected');
  assert.equal(organizePackage(pack(root, { ...member('q7', 'Design interface components.'), scope: 'plugin' })).kind, 'skills');
});

test('descriptions, readable titles and topic search do not invent sources or use generic plugin text', () => {
  const p = pack(member('q7', 'Build accessible interfaces. Use when reviewing UI.'));
  assert.equal(organizePackage(p).summary, 'Build accessible interfaces.');
  assert.equal(cleanDescription('Codex plugin'), '');
  assert.equal(cleanDescription('[Build](https://example.com) **interfaces**.'), 'Build interfaces.');
  assert.ok(cleanDescription('word '.repeat(300)).length <= 150);
  assert.ok(packageMatches(p, 'design & frontend'));
  assert.ok(packageMatches(p, 'accessibility'));
  assert.ok(topicTags('design', [p]).includes('Accessibility'));
  assert.deepEqual(topicTags('business', [p]), []);
  assert.equal(p.source, undefined);
  assert.equal(packageName({ ...p, source: 'https://github.com/new-author/skills', name: 'new-author/skills' }), 'new-author skills');
});

test('native external additions, edits and removals refresh topics for both agents without Relay installation records', async () => {
  const base = await mkdtemp('/private/tmp/relay-topic-native-');
  const home = join(base, 'home');
  const codexPath = join(home, '.agents', 'skills', 'previously-unseen', 'SKILL.md');
  const claudePath = join(home, '.claude', 'skills', 'another-new-name', 'SKILL.md');
  const description = 'Create accessible interface components.';
  const text = (name: string, task: string) => `---\nname: ${name}\ndescription: ${task}\n---\n# Fixture\n`;
  try {
    let codexPresent = false;
    const adapter = createAgentsAdapter({ home, run: async (_cmd, args) => ({ stdout: args[0] === '--version' ? '1.0.0\n' : args[0] === 'plugin' ? '[]' : '{}', stderr: '', code: 0 }),
      codexSkills: async () => ({ data: [{ cwd: home, errors: [], skills: codexPresent ? [{ name: 'previously-unseen', description: (await readFile(codexPath, 'utf8')).includes('Create accessible') ? description : 'Analyze datasets and business metrics.', path: codexPath, scope: 'user', enabled: true, pluginId: null }] : [] }] }),
    });
    const hub = await createHub({ home, dataDir: join(base, 'relay'), agents: adapter });
    assert.equal((await hub.scan()).packages.length, 0);
    await mkdir(join(codexPath, '..'), { recursive: true });
    await mkdir(join(claudePath, '..'), { recursive: true });
    await writeFile(codexPath, text('previously-unseen', description));
    await writeFile(claudePath, text('another-new-name', 'Research scientific evidence and sources.'));
    codexPresent = true;
    let snapshot = await hub.scan();
    assert.equal(snapshot.packages.find(p => p.installations.some(i => i.agent === 'codex'))?.organization?.topics[0], 'design');
    assert.equal(snapshot.packages.find(p => p.installations.some(i => i.agent === 'claude'))?.organization?.topics[0], 'research');
    await writeFile(codexPath, text('previously-unseen', 'Analyze datasets and business metrics.'));
    await writeFile(claudePath, text('another-new-name', 'No task details supplied.'));
    snapshot = await hub.scan();
    assert.equal(snapshot.packages.find(p => p.installations.some(i => i.agent === 'codex'))?.organization?.topics[0], 'business');
    assert.equal(snapshot.packages.find(p => p.installations.some(i => i.agent === 'claude'))?.organization?.topics[0], 'unsorted');
    assert.ok(snapshot.packages.every(p => !p.source));
    await rm(codexPath); await rm(claudePath); codexPresent = false;
    assert.equal((await hub.scan()).packages.length, 0);
  } finally { await rm(base, { recursive: true, force: true }); }
});
