import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createHub } from '../server/hub.js';
import { createSnapshotHandoff } from '../server/snapshot-handoff.js';
import type { AgentsAdapter } from '../server/agent-contract.js';
import type { CatalogSkill } from '../server/catalog.js';
import type { Installation } from '../src/shared/types.js';

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => Promise<boolean>) {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) { if (await check()) return; await delay(10); }
  assert.fail('background refresh did not persist verified grouping');
}
const packageId = (repository: string) => createHash('sha256').update(`repo:${repository}`).digest('hex').slice(0, 24);
const card = (name: string, repository: string): CatalogSkill => ({ id: `${repository.slice(19)}/${name}`, source: repository.slice(19), skillId: name, name, repository, url: `https://skills.sh/${name}` });

async function fixture() {
  const base = await mkdtemp('/private/tmp/relay-native-refresh-'); const home = join(base, 'home'); const dataDir = join(base, 'relay');
  const active = join(base, 'active'); const inactive = join(base, 'inactive');
  await Promise.all([home, active, inactive].map(path => mkdir(path)));
  const items = new Map<string | undefined, Installation[]>(); const contexts: Array<string | undefined> = [];
  const agents: AgentsAdapter = {
    inventory: async path => { contexts.push(path); return { agents: [], installations: [...items.get(undefined) || [], ...(path ? items.get(path) || [] : [])].map(item => ({ ...item })), warnings: [] }; },
    modeTarget: () => ({ scopeLabel: 'fixture', warnings: [] }), setMode: async () => { throw new Error('Native mutation is outside this test'); },
  };
  async function install(name: string, projectPath?: string) {
    const publicRoot = join(base, 'public', name); const publicSkill = join(publicRoot, 'skills', name, 'SKILL.md');
    await mkdir(dirname(publicSkill), { recursive: true }); await writeFile(publicSkill, `---\nname: ${name}\ndescription: Public ${name}\n---\n${name} payload\n`);
    const path = join(projectPath || home, '.claude', 'skills', name, 'SKILL.md');
    await cp(dirname(publicSkill), dirname(path), { recursive: true });
    const item: Installation = { id: name, agent: 'claude', name, description: name, path, scope: projectPath ? 'project' : 'user', projectPath, enabled: true };
    items.set(projectPath, [...items.get(projectPath) || [], item]); return publicRoot;
  }
  const metadata = async () => JSON.parse(await readFile(join(dataDir, 'library.json'), 'utf8')) as { packageMembership: Record<string, string>; records: Record<string, unknown> };
  return { base, home, dataDir, active, inactive, agents, contexts, install, metadata };
}

test('native refresh groups Personal and inactive projects before an agent read, while keeping the GUI project', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined; const errors: unknown[] = [];
  const repository = 'https://github.com/example/new-suite'; const publicRoots: string[] = [];
  try {
    const sourceRoot = join(f.base, 'public-suite');
    hub = await createHub({ ...f, catalogSearch: async ({ query }) => [card(query, repository)],
      sourceFetcher: async () => ({ root: sourceRoot, repository, revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined }),
      onLibraryChanged: () => { void hub!.refreshNative().catch(error => errors.push(error)); },
    });
    await hub.configureSourceLookup(true);
    await hub.addProject(f.inactive); const selected = await hub.addProject(f.active); const guiId = selected.selectedProjectId;
    for (const [name, project] of [['first-tool', f.inactive], ['second-tool', f.inactive], ['personal-tool', undefined], ['gui-tool', f.active]] as const) publicRoots.push(await f.install(name, project));
    await mkdir(join(sourceRoot, 'skills'), { recursive: true });
    for (const root of publicRoots) await cp(join(root, 'skills'), join(sourceRoot, 'skills'), { recursive: true });
    const refreshed = await hub.refreshNative();
    assert.equal(refreshed.selectedProjectId, guiId);
    assert.deepEqual(refreshed.packages.flatMap(pack => pack.installations.map(item => item.id)).sort(), ['gui-tool', 'personal-tool']);
    await until(async () => { const stored = await f.metadata(); return ['first-tool', 'second-tool', 'personal-tool'].every(id => stored.packageMembership[id] === packageId(repository)); });
    assert.deepEqual((await f.metadata()).records, {});
    assert.ok(f.contexts.includes(undefined)); assert.ok(f.contexts.includes(f.inactive));
    const gui = await hub.scan(); assert.equal(gui.selectedProjectId, guiId);
    assert.deepEqual(gui.packages.flatMap(pack => pack.installations.map(item => item.id)).sort(), ['gui-tool', 'personal-tool']);
    assert.deepEqual(errors, []);
  } finally { await hub?.dispose(); await rm(f.base, { recursive: true, force: true }); }
});

test('native refresh retains installations arriving while another context is discovering', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined; let release!: () => void; let started!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }); const began = new Promise<void>(resolve => { started = resolve; }); const errors: unknown[] = [];
  const roots = new Map<string, string>(); const first = 'https://github.com/example/first-suite'; const later = 'https://github.com/example/later-suite';
  try {
    hub = await createHub({ ...f, catalogSearch: async ({ query }) => [card(query, query === 'first-tool' ? first : later)],
      sourceFetcher: async input => { const repository = typeof input === 'string' ? input : input.repository; if (repository === first) { started(); await gate; } return { root: roots.get(repository)!, repository, revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined }; },
      onLibraryChanged: () => { void hub!.refreshNative().catch(error => errors.push(error)); },
    });
    await hub.configureSourceLookup(true);
    await hub.addProject(f.inactive); await hub.scan(null);
    roots.set(first, await f.install('first-tool', f.inactive)); await hub.refreshNative(); await began;
    roots.set(later, await f.install('later-tool', f.inactive)); const refreshed = await hub.refreshNative();
    assert.equal(refreshed.selectedProjectId, null); assert.equal(refreshed.packages.length, 0);
    release();
    await until(async () => { const stored = await f.metadata(); return stored.packageMembership['first-tool'] === packageId(first) && stored.packageMembership['later-tool'] === packageId(later); });
    assert.equal((await hub.scan()).selectedProjectId, null); assert.deepEqual(errors, []);
  } finally { release(); await hub?.dispose(); await rm(f.base, { recursive: true, force: true }); }
});


test('native handoff avoids a fourth inventory for the selected fixture project', async () => {
  const f = await fixture(); const hub = await createHub(f); const handoff = createSnapshotHandoff();
  try {
    await hub.addProject(f.inactive); const selected = await hub.addProject(f.active);
    for (const reuse of [false, true]) {
      f.contexts.length = 0;
      const version = handoff.invalidate(); const next = await hub.refreshNative();
      assert.equal(f.contexts.length, 3, 'Personal plus both saved projects are reconciled');
      if (reuse) handoff.publish(next, version);
      const snapshot = await hub.scan(selected.selectedProjectId, handoff.take(selected.selectedProjectId));
      assert.equal(snapshot.selectedProjectId, selected.selectedProjectId);
      assert.equal(f.contexts.length, reuse ? 3 : 4, 'renderer consumes the existing selected snapshot');
    }
  } finally { await hub.dispose(); await rm(f.base, { recursive: true, force: true }); }
});


test('candidate reuse stays behind queued work and rejects the snapshot that work supersedes', async () => {
  const f = await fixture(); const hub = await createHub(f);
  try {
    const selected = await hub.addProject(f.active); const candidate = await hub.refreshNative();
    let release!: () => void; let entered!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const began = new Promise<void>(resolve => { entered = resolve; });
    const inventory = f.agents.inventory;
    let blocked = true;
    f.agents.inventory = async (...args) => { if (blocked) { blocked = false; entered(); await gate; } return inventory(...args); };
    const queuedWork = hub.scan(null); await began;
    let completed = false;
    const read = hub.scan(selected.selectedProjectId, candidate).then(value => { completed = true; return value; });
    await delay(10); assert.equal(completed, false, 'candidate must wait for internal serial work');
    release(); await queuedWork; const result = await read;
    assert.notEqual(result, candidate, 'queued scan superseded the candidate');
    assert.equal(result.selectedProjectId, selected.selectedProjectId);
    const wrongProject = await hub.scan(null, result);
    assert.equal(wrongProject.selectedProjectId, null, 'candidate cannot rewind requested project context');
  } finally { await hub.dispose(); await rm(f.base, { recursive: true, force: true }); }
});
