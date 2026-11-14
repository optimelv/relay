import assert from 'node:assert/strict';
import test from 'node:test';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createPackageIdentityResolver } from '../server/package-identity.js';
import { createHub } from '../server/hub.js';
import type { Installation, SkillSource } from '../src/shared/types.js';

const repo = (name: string) => `https://github.com/fixture/${name}`;
const skill = async (root: string, name: string, version = 'one') => {
  const path = join(root, 'skills', name); await mkdir(join(path, 'scripts'), { recursive: true });
  await writeFile(join(path, 'SKILL.md'), `---\nname: ${name}\ndescription: Fixture ${name}\n---\n${name} ${version}\n`);
  await writeFile(join(path, 'scripts', 'run.js'), `${name} ${version}\n`);
};
async function fixture() {
  const base = await mkdtemp('/private/tmp/relay-display-proof-'); const home = join(base, 'home'); const dataDir = join(base, 'data');
  const sources = new Map<string, { root: string; revision: string; subpath: string }>();
  const addSource = async (name: string, members: string[], label = 'declared-suite', version = 'one') => {
    const root = join(base, name); await mkdir(join(root, '.claude-plugin'), { recursive: true });
    await writeFile(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: label, skills: './skills' }));
    for (const member of members) await skill(root, member, version);
    sources.set(repo(name), { root, revision: (sources.size + 1).toString(16).repeat(40), subpath: '' }); return root;
  };
  const copy = async (root: string, name: string, id = name, agent: Installation['agent'] = 'codex'): Promise<Installation> => {
    const target = join(home, agent === 'codex' ? '.agents' : '.claude', 'skills', id);
    await mkdir(join(target, '..'), { recursive: true }); await cp(join(root, 'skills', name), target, { recursive: true });
    return { id, agent, name, description: name, path: join(target, 'SKILL.md'), scope: 'user', enabled: true };
  };
  const sourceFetcher = async (input: string | SkillSource) => {
    const repository = typeof input === 'string' ? input : input.repository;
    const source = sources.get(repository); if (!source) throw new Error('Not a fixture source');
    return { ...source, repository, cleanup: async () => undefined };
  };
  const hints = () => new Map([...sources.keys()].map((repository, index) => [`candidate-${index}`, { repository, subpath: '' }]));
  const resolver = () => createPackageIdentityResolver({ home, dataDir, sourceFetcher });
  return { base, home, dataDir, sources, addSource, copy, sourceFetcher, hints, resolver, cleanup: () => rm(base, { recursive: true, force: true }) };
}

test('complete coherent exports group exact installed subsets across ambiguous sources without ownership', async () => {
  const f = await fixture(); try {
    const first = await f.addSource('first', ['a', 'b', 'missing']); await f.addSource('mirror', ['a', 'b', 'missing']);
    const items = [await f.copy(first, 'a'), await f.copy(first, 'b'), await f.copy(first, 'a', 'a-claude', 'claude')];
    const resolver = f.resolver(); await resolver.enrich(items, f.hints()); const found = await resolver.resolve(items, new Map());
    assert.equal(new Set([...found.values()].map(item => item.key)).size, 1);
    for (const identity of found.values()) { assert.equal(identity.displayGroup, true); assert.equal(identity.repository, undefined); assert.equal(identity.evidence, 'ambiguous'); assert.deepEqual(identity.candidates, [repo('first'), repo('mirror')]); }
    assert.equal(found.get('a')?.memberKey, found.get('a-claude')?.memberKey);
    assert.deepEqual(await f.resolver().resolve(items, new Map()), found);
    assert.ok(items.every(item => !item.source && !item.pluginId));
    const persisted = await readFile(join(f.dataDir, 'package-identity-cache.json'), 'utf8');
    assert.ok(persisted.includes('displayBundles')); assert.equal(persisted.includes('Fixture a'), false); assert.equal(persisted.includes(items[0]!.path), false);
  } finally { await f.cleanup(); }
});

test('edited member stays separate while other exact members retain their display group', async () => {
  const f = await fixture(); try {
    const source = await f.addSource('first', ['a', 'b', 'c', 'missing']); const items = await Promise.all(['a', 'b', 'c'].map(name => f.copy(source, name)));
    await writeFile(join(items[2]!.path, '..', 'scripts', 'run.js'), 'local edit\n');
    const resolver = f.resolver(); await resolver.enrich(items, f.hints()); const found = await resolver.resolve(items, new Map());
    assert.equal(found.get('a')?.displayGroup, true); assert.equal(found.get('a')?.key, found.get('b')?.key); assert.equal(found.get('c')?.displayGroup, undefined);
  } finally { await f.cleanup(); }
});

test('conflicting overlapping groups abstain instead of preferring an original or larger source', async () => {
  const f = await fixture(); try {
    const first = await f.addSource('first', ['a', 'b']); const other = await f.addSource('other', ['b', 'c'], 'other-suite');
    const items = [await f.copy(first, 'a'), await f.copy(first, 'b'), await f.copy(other, 'c')];
    const resolver = f.resolver(); await resolver.enrich(items, f.hints()); assert.ok([...(await resolver.resolve(items, new Map())).values()].every(item => !item.displayGroup));
  } finally { await f.cleanup(); }
});

test('strictly contained projections use their coherent maximal cover and retain alternatives regardless of source order', async () => {
  for (const reverse of [false, true]) {
    const f = await fixture(); try {
      const larger = await f.addSource('larger', ['a', 'b', 'c', 'not-installed']); await f.addSource('contained', ['a', 'b']);
      const items = await Promise.all(['a', 'b', 'c'].map(name => f.copy(larger, name)));
      const resolver = f.resolver(); const hints = reverse ? new Map([...f.hints()].reverse()) : f.hints();
      await resolver.enrich(items, hints); const found = await resolver.resolve(items, new Map());
      assert.equal(new Set([...found.values()].map(item => item.key)).size, 1);
      for (const identity of found.values()) { assert.equal(identity.displayGroup, true); assert.equal(identity.repository, undefined); assert.equal(identity.evidence, 'ambiguous'); assert.deepEqual(identity.candidates, [repo('contained'), repo('larger')]); }
    } finally { await f.cleanup(); }
  }
});

test('historical entries never assemble a display export from mixed revisions', async () => {
  const f = await fixture(); try {
    const first = await f.addSource('first', ['a', 'b']); const oldA = await f.copy(first, 'a');
    const resolver = f.resolver(); await resolver.enrich([oldA], f.hints());
    await skill(first, 'a', 'two'); await skill(first, 'b', 'two'); f.sources.get(repo('first'))!.revision = 'f'.repeat(40);
    const newB = await f.copy(first, 'b'); const cachePath = join(f.dataDir, 'package-identity-cache.json'); const cached = JSON.parse(await readFile(cachePath, 'utf8')); cached.repositories[repo('first')].checkedAt = 0; await writeFile(cachePath, JSON.stringify(cached));
    const next = f.resolver(); await next.enrich([oldA, newB], f.hints()); assert.ok([...(await next.resolve([oldA, newB], new Map())).values()].every(item => !item.displayGroup));
  } finally { await f.cleanup(); }
});

test('old loose cache cannot manufacture a complete export and refreshes to acquire actual proof', async () => {
  const f = await fixture(); try {
    const source = await f.addSource('first', ['a', 'b']); await f.addSource('mirror', ['a', 'b']); const items = [await f.copy(source, 'a'), await f.copy(source, 'b')];
    await f.resolver().enrich(items, f.hints()); const cachePath = join(f.dataDir, 'package-identity-cache.json'); const cached = JSON.parse(await readFile(cachePath, 'utf8')); for (const entry of Object.values(cached.repositories) as { displayBundles?: unknown }[]) delete entry.displayBundles; await writeFile(cachePath, JSON.stringify(cached));
    const resolver = f.resolver(); assert.ok([...(await resolver.resolve(items, new Map())).values()].every(item => !item.displayGroup));
    await resolver.enrich(items, f.hints()); assert.ok([...(await resolver.resolve(items, new Map())).values()].every(item => item.displayGroup));
  } finally { await f.cleanup(); }
});

test('partial or symlinked declared exports cannot supply display proof', async () => {
  for (const kind of ['partial', 'directory-link', 'companion-link']) {
    const f = await fixture(); try {
      const source = await f.addSource('first', ['a', 'b', 'c']); const items = [await f.copy(source, 'a'), await f.copy(source, 'b')];
      if (kind === 'partial') f.sources.get(repo('first'))!.subpath = 'skills/a';
      else if (kind === 'directory-link') { await rm(join(source, 'skills', 'c'), { recursive: true }); await symlink(join(source, 'skills', 'a'), join(source, 'skills', 'c')); }
      else await symlink(join(source, 'skills', 'a', 'SKILL.md'), join(source, 'skills', 'c', 'scripts', 'linked.md'));
      const resolver = f.resolver(); const hints = f.hints(); if (kind === 'partial') hints.set('extra', { repository: repo('first'), subpath: 'skills/b' });
      await resolver.enrich(items, hints); assert.ok([...(await resolver.resolve(items, new Map())).values()].every(item => !item.displayGroup));
    } finally { await f.cleanup(); }
  }
});

test('display grouping preserves native ownership, receipts and the Hub update boundary', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined; try {
    const source = await f.addSource('first', ['a', 'b', 'c', 'd', 'admin']); const items = await Promise.all(['a', 'b', 'c', 'd', 'admin'].map(name => f.copy(source, name)));
    items[2]!.pluginId = 'native@market';
    items[4]!.scope = 'managed'; items[4]!.readOnlyReason = 'Managed by native admin policy';
    const receipt = new Map([['d', { repository: repo('first'), subpath: 'skills/d' }]]);
    const resolver = f.resolver(); await resolver.enrich(items, f.hints()); const identities = await resolver.resolve(items, receipt);
    assert.equal(identities.get('a')?.displayGroup, true); assert.equal(identities.get('c')?.displayGroup, undefined); assert.equal(identities.get('admin')?.displayGroup, undefined); assert.equal(identities.get('d')?.displayGroup, undefined); assert.equal(identities.get('d')?.repository, repo('first'));
    hub = await createHub({ home: f.home, dataDir: f.dataDir, agents: { inventory: async () => ({ installations: items.slice(0, 3), agents: [{ id: 'codex', name: 'Codex', available: true }], warnings: [] }), modeTarget: () => ({ scopeLabel: 'unused', warnings: [] }), setMode: async () => { throw new Error('Unexpected mutation'); } }, sourceFetcher: f.sourceFetcher });
    const snapshot = await hub.scan(); const group = snapshot.packages.find(item => item.grouping === 'content')!;
    assert.equal(group.skillCount, 2); assert.equal(group.source, undefined); assert.equal(group.identityEvidence, 'ambiguous'); assert.equal(group.installations.length, 2);
    assert.equal(snapshot.packages.find(item => item.installations.some(install => install.pluginId))?.grouping, 'plugin');
    await assert.rejects(hub.previewAction({ installationId: 'a', action: 'update' }), /source is unknown/);
    await hub.configureUpdates({ mode: 'auto' }); const updates = await hub.runAutomaticUpdates(); assert.ok(updates.automaticUpdates?.lastRun?.results.every(item => item.status === 'blocked'));
    const metadata = JSON.parse(await readFile(join(f.dataDir, 'library.json'), 'utf8')); assert.deepEqual(metadata.records, {}); assert.deepEqual(metadata.packageGroups, []);
  } finally { await hub?.dispose(); await f.cleanup(); }
});
