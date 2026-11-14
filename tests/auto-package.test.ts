import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHub } from '../server/hub.js';
import type { AgentsAdapter } from '../server/agent-contract.js';
import type { Installation } from '../src/shared/types.js';

const body = (name: string) => `---\nname: ${name}\ndescription: A test capability\n---\nDocs: https://github.com/acme/kit\n# ${name}\n`;

test('membership migration keeps a shared old package until its invisible project member moves', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-membership-migration-'));
  try {
    const home = join(base, 'home'); const dataDir = join(base, 'data'); const projectPath = join(base, 'project'); const plugin = join(base, 'plugin');
    await mkdir(projectPath); await mkdir(dataDir); await mkdir(join(plugin, '.codex-plugin'), { recursive: true });
    await writeFile(join(plugin, '.codex-plugin', 'plugin.json'), '{"name":"shared-suite"}');
    const items: Installation[] = [];
    for (const [id, scope] of [['personal', 'user'], ['hidden-project', 'project']] as const) {
      const dir = join(plugin, 'skills', id); await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'SKILL.md'), body(id));
      items.push({ id, agent: 'codex', name: id, description: id, path: join(dir, 'SKILL.md'), scope, projectPath: scope === 'project' ? projectPath : undefined, enabled: true });
    }
    const oldId = 'a'.repeat(24);
    await writeFile(join(dataDir, 'library.json'), JSON.stringify({ projects: [{ id: 'project', name: 'Project', path: projectPath }], records: {}, collections: [{ id: 'keep', name: 'Keep', packageIds: [oldId] }], packageMembership: Object.fromEntries(items.map(item => [item.id, oldId])) }));
    const agents: AgentsAdapter = { inventory: async path => ({ agents: [], warnings: [], installations: items.filter(item => item.scope === 'user' || path === projectPath).map(item => ({ ...item })) }), modeTarget: () => ({ scopeLabel: 'fixture', warnings: [] }), setMode: async () => { throw Error('read-only fixture'); } };
    const hub = await createHub({ home, dataDir, agents });
    try {
      const personal = await hub.scan(null); const newId = personal.packages[0]!.id;
      assert.notEqual(newId, oldId); assert.deepEqual(new Set(personal.collections[0]!.packageIds), new Set([oldId, newId]));
      const project = await hub.scan('project');
      assert.equal(project.selectedProjectId, 'project'); assert.equal(project.packages[0]!.installations.length, 2);
      assert.deepEqual(project.collections[0]!.packageIds, [newId]);
      assert.deepEqual((await hub.scan(null)).collections[0]!.packageIds, [newId]);
    } finally { await hub.dispose(); }
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('automatically recognizes a complete copied suite, migrates collections and preserves native rights without a manual group', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-auto-package-'));
  let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    const home = join(base, 'home'); const dataDir = join(base, 'data'); const originals = join(base, 'source'); const root = join(home, '.agents', 'skills');
    await mkdir(root, { recursive: true }); const items: Installation[] = [];
    for (let index = 0; index < 13; index++) {
      const original = join(originals, 'skills', `capability-${index}`); const copy = join(root, `renamed-${index}`);
      await mkdir(original, { recursive: true }); await writeFile(join(original, 'SKILL.md'), body(`capability-${index}`)); await cp(original, copy, { recursive: true });
      items.push({ id: `native-${index}`, name: `capability-${index}`, description: 'Test', agent: 'codex', path: join(copy, 'SKILL.md'), enabled: true, scope: 'user' });
    }
    items.push({ ...items[0]!, id: 'claude-alias', agent: 'claude', mode: 'name-only' });
    const beforeBytes = await readFile(items[0]!.path);
    const agents: AgentsAdapter = { inventory: async () => ({ agents: [], installations: items.map(item => ({ ...item })), warnings: [] }), modeTarget: () => ({ scopeLabel: 'test', warnings: [] }), setMode: async () => undefined };
    let release!: () => void; const fetchGate = new Promise<void>(resolve => { release = resolve; });
    let changed!: () => void; const change = new Promise<void>(resolve => { changed = resolve; });
    hub = await createHub({ home, dataDir, agents, onLibraryChanged: changed, sourceFetcher: async () => { await fetchGate; return { root: originals, repository: 'https://github.com/acme/kit', revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined }; } });
    await hub.configureSourceLookup(true);
    const before = await hub.scan(); assert.equal(before.packages.length, 13);
    const withCollection = await hub.createCollection('Pinned'); const collection = withCollection.collections[0]!;
    await hub.assignCollection(before.packages[0]!.id, collection.id);
    release(); await change;
    const after = await hub.scan(); assert.equal(after.packages.length, 1);
    const pack = after.packages[0]!; assert.equal(pack.skillCount, 13); assert.equal(pack.installations.length, 14); assert.equal(pack.identityEvidence, 'payload-match');
    assert.ok(pack.collectionIds.includes(collection.id)); assert.ok(pack.installations.every(item => !item.source && !item.pluginId));
    assert.equal(pack.installations.find(item => item.id === 'claude-alias')?.mode, 'name-only');
    assert.deepEqual(await readFile(items[0]!.path), beforeBytes);
    const preview = await hub.previewAction({ installationId: items[1]!.id, action: 'update' });
    assert.equal(preview.canApply, false, 'The verified copied skill already matches upstream');
    assert.match(preview.summary, /matches the current source/);
    await hub.discardPlan(preview.id);
    const metadata = JSON.parse(await readFile(join(dataDir, 'library.json'), 'utf8')); assert.deepEqual(metadata.packageGroups, []); assert.deepEqual(metadata.records, {});
    await hub.dispose(); hub = undefined; await rm(originals, { recursive: true });
    const reloaded = await createHub({ home, dataDir, agents });
    try { const cached = await reloaded.scan(); assert.equal(cached.packages[0]!.id, pack.id); assert.ok(cached.packages[0]!.collectionIds.includes(collection.id)); } finally { await reloaded.dispose(); }
  } finally { await hub?.dispose(); await rm(base, { recursive: true, force: true }); }
});

test('native plugins from one repository remain independent packages', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-package-owner-'));
  try {
    const home = join(base, 'home'); const dataDir = join(base, 'data'); const items: Installation[] = [];
    const skills: Record<string, unknown> = {};
    for (const name of ['first', 'second']) {
      const path = join(home, '.agents', 'skills', name, 'SKILL.md'); await mkdir(join(home, '.agents', 'skills', name), { recursive: true }); await writeFile(path, body(name));
      items.push({ id: name, agent: 'codex', name, description: name, path, enabled: true, scope: 'user', pluginId: `${name}@catalog`, readOnlyReason: 'Owned by native plugin' });
      skills[name] = { sourceType: 'github', source: 'acme/marketplace', skillPath: `plugins/${name}/skills/${name}/SKILL.md` };
    }
    await writeFile(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills }));
    const agents: AgentsAdapter = { inventory: async () => ({ agents: [], installations: items.map(item => ({ ...item })), warnings: [] }), modeTarget: () => ({ scopeLabel: 'test', warnings: [] }), setMode: async () => undefined };
    const hub = await createHub({ home, dataDir, agents });
    try { const result = await hub.scan(); assert.equal(result.packages.length, 2); assert.ok(result.packages.every(pack => pack.grouping === 'plugin')); await assert.rejects(hub.previewAction({ installationId: 'first', action: 'remove' }), /native plugin/i); } finally { await hub.dispose(); }
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('legacy package collections migrate once, can be cleared and keep invisible project references', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-legacy-auto-package-'));
  try {
    const { createHash } = await import('node:crypto'); const { realpath } = await import('node:fs/promises');
    const home = join(base, 'home'); const dataDir = join(base, 'data'); const bundle = join(home, '.codex', 'plugins', 'cache', 'provider', 'kit', '1'); const path = join(bundle, 'skills', 'first', 'SKILL.md');
    await mkdir(join(bundle, 'skills', 'first'), { recursive: true }); await mkdir(join(bundle, '.codex-plugin')); await writeFile(join(path), body('first')); await writeFile(join(bundle, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'kit' }));
    const id = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 24);
    const legacyIds = [id(`skill-file:${await realpath(path)}`), id('installation:first')];
    const hiddenId = id('installation:hidden-project'); await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, 'library.json'), JSON.stringify({ projects: [], records: {}, collections: [{ id: 'keep', name: 'Keep', packageIds: [...legacyIds, hiddenId] }] }));
    const item: Installation = { id: 'first', name: 'first', description: 'first', agent: 'codex', path, scope: 'user', enabled: true };
    const agents: AgentsAdapter = { inventory: async () => ({ agents: [], installations: [{ ...item }], warnings: [] }), modeTarget: () => ({ scopeLabel: 'test', warnings: [] }), setMode: async () => undefined };
    const hub = await createHub({ home, dataDir, agents });
    try {
      const found = await hub.scan(); const pack = found.packages[0]!; assert.ok(pack.collectionIds.includes('keep'));
      assert.ok(found.collections[0]!.packageIds.includes(hiddenId)); assert.ok(legacyIds.every(id => !found.collections[0]!.packageIds.includes(id)));
      const cleared = await hub.assignCollection(pack.id, null); assert.deepEqual(cleared.packages[0]!.collectionIds, []);
      assert.ok(cleared.collections[0]!.packageIds.includes(hiddenId)); assert.deepEqual((await hub.scan()).packages[0]!.collectionIds, []);
    } finally { await hub.dispose(); }
  } finally { await rm(base, { recursive: true, force: true }); }
});
