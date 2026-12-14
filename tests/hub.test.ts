import assert from 'node:assert/strict';
import { cp, lstat, mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHub } from '../server/hub.js';
import type { AgentsAdapter } from '../server/agent-contract.js';
import type { Installation, Snapshot } from '../src/shared/types.js';

const skill = (name: string, body = '') => `---\nname: ${name}\ndescription: ${name}\n---\n${body}`;
async function fixture() {
  const base = await mkdtemp(join(tmpdir(), 'relay-hub-')); const home = join(base, 'home'); const dataDir = join(base, 'data'); const source = join(base, 'source'); const root = join(home, '.agents', 'skills'); await mkdir(root, { recursive: true }); await mkdir(join(source, 'one'), { recursive: true }); await mkdir(join(source, 'two'), { recursive: true }); await writeFile(join(source, 'one', 'SKILL.md'), skill('one')); await writeFile(join(source, 'two', 'SKILL.md'), skill('two'));
  const agents: AgentsAdapter = { inventory: async () => { const entries = await (await import('node:fs/promises')).readdir(root, { withFileTypes: true }); const installations: Installation[] = []; for (const entry of entries.filter(e => e.isDirectory())) { const path = join(root, entry.name, 'SKILL.md'); try { await readFile(path); installations.push({ id: entry.name, agent: 'codex', name: entry.name, description: entry.name, path, scope: 'user', enabled: true }); } catch {} } return { agents: [{ id: 'codex', name: 'Codex', available: true }], installations, warnings: [] }; }, modeTarget: (change) => ({ path: join(home, '.codex', 'config.toml'), scopeLabel: 'Codex', warnings: [] }), setMode: async change => { await mkdir(join(home, '.codex'), { recursive: true }); const before = await readFile(join(home, '.codex', 'config.toml'), 'utf8').catch(() => ''); await writeFile(join(home, '.codex', 'config.toml'), `${before}\n[[skills.config]]\npath = ${JSON.stringify(change.installation.path)}\nenabled = ${change.mode !== 'off'}\n`); } };
  const sourceFetcher = async () => { const stage = await mkdtemp(join(base, 'stage-')); await cp(source, stage, { recursive: true }); return { root: stage, repository: 'https://github.com/acme/skills', revision: 'a'.repeat(40), subpath: '', cleanup: () => rm(stage, { recursive: true, force: true }) }; };
  return { base, home, dataDir, source, root, agents, sourceFetcher };
}

test('installs only selected skills, blocks stale plans, and undoes safely', async () => {
  const f = await fixture(); try { const hub = await createHub({ ...f, sourceFetcher: f.sourceFetcher as never }); const plan = await hub.previewInstall({ url: 'https://github.com/acme/skills', agent: 'codex', scope: 'user' }); assert.equal(plan.items?.length, 2); const result = await hub.applyPlan(plan.id, [plan.items![0].id]); assert.ok(result.undoId); assert.equal((await f.agents.inventory()).installations.length, 1); await hub.undo(result.undoId!); assert.equal((await f.agents.inventory()).installations.length, 0); const stale = await hub.previewInstall({ url: 'https://github.com/acme/skills', agent: 'codex', scope: 'user' }); await mkdir(join(f.root, 'one')); await assert.rejects(hub.applyPlan(stale.id, [stale.items!.find(i => i.name === 'one')!.id]), /Select at least one nonconflicting|Files changed/); } finally { await rm(f.base, { recursive: true, force: true }); } });

test('a direct SKILL.md link selects its skill and never substitutes a nested skill', async () => {
  const f = await fixture();
  const nested = join(f.source, 'one', 'nested');
  await mkdir(nested);
  await writeFile(join(nested, 'SKILL.md'), skill('nested'));
  const hub = await createHub({
    ...f,
    sourceFetcher: async () => ({ ...await f.sourceFetcher(), subpath: 'one', directSkill: true }),
  });
  try {
    const url = 'https://github.com/acme/skills/blob/main/one/SKILL.md';
    const plan = await hub.previewInstall({ url, agent: 'codex', scope: 'user' });
    assert.deepEqual(plan.items?.map(item => item.name), ['one']);
    await hub.discardPlan(plan.id);
    await rm(join(f.source, 'one', 'SKILL.md'));
    await assert.rejects(hub.previewInstall({ url, agent: 'codex', scope: 'user' }), /No SKILL.md found/);
  } finally {
    await hub.dispose();
    await rm(f.base, { recursive: true, force: true });
  }
});

test('mode plans snapshot unknown config without exposing content and undo restores it', async () => {
  const f = await fixture(); try { await mkdir(join(f.root, 'one')); await mkdir(join(f.home, '.codex')); await writeFile(join(f.home, '.codex', 'config.toml'), '# unknown'); await writeFile(join(f.root, 'one', 'SKILL.md'), skill('one')); const hub = await createHub({ ...f, sourceFetcher: f.sourceFetcher as never }); const snapshot = await hub.scan(); const item = snapshot.packages[0].installations[0]; const plan = await hub.previewAction({ installationId: item.id, action: 'mode', mode: 'off' }); assert.equal(plan.changes, undefined); const applied = await hub.applyPlan(plan.id); assert.ok(applied.undoId); await hub.undo(applied.undoId!); assert.equal(await readFile(join(f.home, '.codex', 'config.toml'), 'utf8'), '# unknown'); } finally { await rm(f.base, { recursive: true, force: true }); } });

test('an exported plugin skill updates from its exact folder and undo excludes plugin configuration', async () => {
  const f = await fixture();
  await mkdir(join(f.source, '.claude-plugin'));
  await writeFile(join(f.source, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'suite', skills: ['./one', './two'] }));
  await writeFile(join(f.source, 'one', 'reference.md'), 'before');
  const hub = await installOne(f);
  try {
    await writeFile(join(f.source, 'one', 'reference.md'), 'after');
    await writeFile(join(f.source, 'two', 'reference.md'), 'wrong');
    const review = await hub.previewAction({ installationId: 'one', action: 'update' });
    const applied = await hub.applyPlan(review.id);
    assert.equal(await readFile(join(f.root, 'one', 'reference.md'), 'utf8'), 'after');
    await assert.rejects(lstat(join(f.root, 'two')), { code: 'ENOENT' });
    await hub.undo(applied.undoId!);
    assert.equal(await readFile(join(f.root, 'one', 'reference.md'), 'utf8'), 'before');
    await writeFile(join(f.source, 'one', '.mcp.json'), '{}');
    await assert.rejects(hub.previewAction({ installationId: 'one', action: 'update' }), /no longer contains|plugin configuration/);
    await assert.rejects(lstat(join(f.root, 'one', '.mcp.json')), { code: 'ENOENT' });
  } finally { await hub.dispose(); await rm(f.base, { recursive: true, force: true }); }
});

async function installOne(f: Awaited<ReturnType<typeof fixture>>) { const hub = await createHub({ ...f, sourceFetcher: f.sourceFetcher as never }); const plan = await hub.previewInstall({ url: 'https://github.com/acme/skills', agent: 'codex', scope: 'user' }); const one = plan.items!.find(item => item.name === 'one')!; await hub.applyPlan(plan.id, [one.id]); return hub; }
test('updates bundled files and undo restores all of them', async () => { const f = await fixture(); try { await writeFile(join(f.source, 'one', 'script.sh'), 'old'); const hub = await installOne(f); await writeFile(join(f.source, 'one', 'script.sh'), 'new'); const plan = await hub.previewAction({ installationId: 'one', action: 'update' }); const result = await hub.applyPlan(plan.id); assert.equal(await readFile(join(f.root, 'one', 'script.sh'), 'utf8'), 'new'); await hub.undo(result.undoId!); assert.equal(await readFile(join(f.root, 'one', 'script.sh'), 'utf8'), 'old'); } finally { await rm(f.base, { recursive: true, force: true }); } });
test('blocks update when local files were edited', async () => { const f = await fixture(); try { const hub = await installOne(f); await writeFile(join(f.root, 'one', 'local'), 'edit'); await writeFile(join(f.source, 'one', 'remote'), 'new'); const plan = await hub.previewAction({ installationId: 'one', action: 'update' }); assert.equal(plan.canApply, false); assert.equal(plan.localModified, true); } finally { await rm(f.base, { recursive: true, force: true }); } });
test('blocks undo after a local edit', async () => { const f = await fixture(); try { const hub = await installOne(f); const plan = await hub.previewAction({ installationId: 'one', action: 'remove' }); const result = await hub.applyPlan(plan.id); await writeFile(join(f.root, 'one'), 'replacement'); await assert.rejects(hub.undo(result.undoId!), /Files changed/); } finally { await rm(f.base, { recursive: true, force: true }); } });

test('removes only a symlinked skill link and keeps its external target', async () => {
  const f = await fixture(); try {
    const external = join(f.base, 'external-skill'); await mkdir(external); await writeFile(join(external, 'SKILL.md'), skill('linked'));
    const linked = join(f.root, 'linked'); await symlink(external, linked, 'dir');
    const installation: Installation = { id: 'linked', agent: 'codex', name: 'linked', description: 'linked', path: join(linked, 'SKILL.md'), scope: 'user', enabled: true };
    const agents: AgentsAdapter = { inventory: async () => ({ agents: [{ id: 'codex', name: 'Codex', available: true }], installations: [installation], warnings: [] }), modeTarget: f.agents.modeTarget, setMode: f.agents.setMode };
    const hub = await createHub({ ...f, agents, sourceFetcher: f.sourceFetcher as never });
    const plan = await hub.previewAction({ installationId: 'linked', action: 'remove' });
    const result = await hub.applyPlan(plan.id);
    await assert.rejects(lstat(linked));
    assert.equal(await readFile(join(external, 'SKILL.md'), 'utf8'), skill('linked'));
    await hub.undo(result.undoId!);
    assert.equal(await readFile(join(linked, 'SKILL.md'), 'utf8'), skill('linked'));
  } finally { await rm(f.base, { recursive: true, force: true }); }
});

test('blocks removal when two inventory entries resolve to one canonical skill directory', async () => {
  const f = await fixture(); try {
    await mkdir(join(f.root, 'one')); await writeFile(join(f.root, 'one', 'SKILL.md'), skill('one'));
    await symlink(join(f.root, 'one'), join(f.root, 'alias'), 'dir');
    const entries: Installation[] = ['one', 'alias'].map(name => ({ id: name, agent: 'codex', name, description: name, path: join(f.root, name, 'SKILL.md'), scope: 'user', enabled: true }));
    const agents: AgentsAdapter = { inventory: async () => ({ agents: [{ id: 'codex', name: 'Codex', available: true }], installations: entries, warnings: [] }), modeTarget: f.agents.modeTarget, setMode: f.agents.setMode };
    const hub = await createHub({ ...f, agents, sourceFetcher: f.sourceFetcher as never });
    await assert.rejects(hub.previewAction({ installationId: 'one', action: 'remove' }), /same directory/);
    assert.equal(await readFile(join(f.root, 'one', 'SKILL.md'), 'utf8'), skill('one'));
  } finally { await rm(f.base, { recursive: true, force: true }); }
});

test('blocks an install when the reviewed staged skill changes before apply', async () => {
  const f = await fixture(); try {
    let stage = '';
    const sourceFetcher = async () => {
      stage = await mkdtemp(join(f.base, 'review-stage-')); await cp(f.source, stage, { recursive: true });
      return { root: stage, repository: 'https://github.com/acme/skills', revision: 'a'.repeat(40), subpath: '', cleanup: () => rm(stage, { recursive: true, force: true }) };
    };
    const hub = await createHub({ ...f, sourceFetcher: sourceFetcher as never });
    const plan = await hub.previewInstall({ url: 'https://github.com/acme/skills', agent: 'codex', scope: 'user' });
    await writeFile(join(stage, 'one', 'SKILL.md'), skill('one', 'changed after review'));
    const one = plan.items!.find(item => item.name === 'one')!;
    await assert.rejects(hub.applyPlan(plan.id, [one.id]), /downloaded source changed/i);
    await assert.rejects(readFile(join(f.root, 'one', 'SKILL.md')));
  } finally { await rm(f.base, { recursive: true, force: true }); }
});

test('creates an absent Claude project settings file and removes it on undo', async () => {
  const f = await fixture(); try {
    const project = join(f.base, 'project'); const skillPath = join(project, '.claude', 'skills', 'one', 'SKILL.md');
    await mkdir(join(project, '.claude', 'skills', 'one'), { recursive: true }); await writeFile(skillPath, skill('one'));
    const canonicalProject = await realpath(project); const settings = join(canonicalProject, '.claude', 'settings.local.json');
    const installation: Installation = { id: 'claude-one', agent: 'claude', name: 'one', description: 'one', path: skillPath, scope: 'project', projectPath: canonicalProject, enabled: true };
    const agents: AgentsAdapter = {
      inventory: async () => ({ agents: [{ id: 'claude', name: 'Claude Code', available: true }], installations: [installation], warnings: [] }),
      modeTarget: () => ({ path: settings, scopeLabel: 'Claude Code project settings', warnings: [] }),
      setMode: async () => { await mkdir(join(project, '.claude'), { recursive: true }); await writeFile(settings, '{"skillOverrides":{"one":"off"}}\n'); },
    };
    const hub = await createHub({ ...f, agents, sourceFetcher: f.sourceFetcher as never });
    const snapshot = await hub.addProject(project); const projectId = snapshot.projects[0]!.id;
    const plan = await hub.previewAction({ installationId: 'claude-one', action: 'mode', mode: 'off', settingScope: 'project-local', projectId });
    const result = await hub.applyPlan(plan.id); assert.equal(await readFile(settings, 'utf8'), '{"skillOverrides":{"one":"off"}}\n');
    await hub.undo(result.undoId!);
    await assert.rejects(readFile(settings));
  } finally { await rm(f.base, { recursive: true, force: true }); }
});

test('never adopts a Git-tree-invisible local change as an update baseline', async () => {
  const f = await fixture(); try {
    const hub = await installOne(f);
    await mkdir(join(f.root, 'one', 'local-empty-directory'));

    const firstCheck = await hub.previewAction({ installationId: 'one', action: 'update' });
    const secondCheck = await hub.previewAction({ installationId: 'one', action: 'update' });
    assert.equal(firstCheck.localModified, true);
    assert.equal(firstCheck.canApply, false);
    assert.equal(secondCheck.localModified, true);
    assert.equal(secondCheck.canApply, false);

    await writeFile(join(f.source, 'one', 'SKILL.md'), skill('one', 'new upstream content'));
    const changedUpstream = await hub.previewAction({ installationId: 'one', action: 'update' });
    assert.equal(changedUpstream.localModified, true);
    assert.equal(changedUpstream.canApply, false);
  } finally { await rm(f.base, { recursive: true, force: true }); }
});

test('verified project receipts allow a manual check without granting automatic update authority', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    const { createHash } = await import('node:crypto');
    const project = join(f.base, 'receipt-project'); await mkdir(project); const projectPath = await realpath(project);
    const items: Installation[] = [];
    const receipts: Record<string, unknown> = {};
    for (const name of ['verified', 'untrusted']) {
      const path = join(projectPath, '.claude', 'skills', name, 'SKILL.md'); const raw = skill(name, `unique ${name} fixture`);
      await mkdir(join(projectPath, '.claude', 'skills', name), { recursive: true }); await writeFile(path, raw);
      const computedHash = createHash('sha256').update('SKILL.md').update(raw).digest('hex');
      receipts[name] = { sourceType: 'github', source: 'fresh-owner/new-suite', skillPath: `skills/${name}/SKILL.md`, computedHash, ...(name === 'untrusted' ? { sourceUrl: 'https://user:secret@github.com/fresh-owner/new-suite' } : {}) };
      items.push({ id: name, agent: 'claude', name, description: name, path, scope: 'project', projectPath, enabled: true });
    }
    await writeFile(join(projectPath, 'skills-lock.json'), JSON.stringify({ version: 1, skills: receipts }));
    const globalPath = join(f.root, 'stale', 'SKILL.md'); await mkdir(join(f.root, 'stale')); await writeFile(globalPath, skill('stale', 'changed after installation'));
    const globalItem: Installation = { id: 'stale', agent: 'codex', name: 'stale', description: 'stale', path: globalPath, scope: 'user', enabled: true };
    await writeFile(join(f.home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: { stale: { sourceType: 'github', source: 'old-owner/stale-suite', skillPath: 'skills/stale/SKILL.md', skillFolderHash: 'f'.repeat(40) } } }));
    const agents: AgentsAdapter = { inventory: async selected => ({ agents: [], installations: [globalItem, ...(selected === projectPath ? items : [])].map(item => ({ ...item })), warnings: [] }), modeTarget: f.agents.modeTarget, setMode: f.agents.setMode };
    let fetches = 0;
    hub = await createHub({ ...f, agents, sourceFetcher: async input => {
      fetches++;
      assert.equal(typeof input === 'string' ? input : input.repository, 'https://github.com/fresh-owner/new-suite');
      throw new Error('Upstream unavailable in this fixture');
    } });
    const snapshot = await hub.addProject(projectPath);
    const find = (id: string) => snapshot.packages.find(pack => pack.installations.some(item => item.id === id))!;
    assert.equal(find('verified').source, 'https://github.com/fresh-owner/new-suite');
    assert.equal(find('verified').grouping, 'repository'); assert.equal(find('verified').updateState, 'unknown');
    assert.equal(find('untrusted').source, undefined); assert.equal(find('stale').source, undefined);
    assert.ok(snapshot.packages.flatMap(pack => pack.installations).every(item => item.source === undefined));
    assert.deepEqual(JSON.parse(await readFile(join(f.dataDir, 'library.json'), 'utf8')).records, {});
    const projectId = snapshot.projects[0]!.id;
    await assert.rejects(hub.previewAction({ installationId: 'verified', action: 'update', projectId }), /Upstream unavailable/);
    for (const installationId of ['untrusted', 'stale']) {
      await assert.rejects(hub.previewAction({ installationId, action: 'update', projectId }), /source is unknown/i);
    }
    assert.equal(fetches, 1);
    assert.deepEqual(JSON.parse(await readFile(join(f.dataDir, 'library.json'), 'utf8')).records, {});
  } finally { await hub?.dispose(); await rm(f.base, { recursive: true, force: true }); }
});

test('no-argument source checks return while discovery runs, then group copied skills without native writes', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined; let stoppingHub: typeof hub; let release!: () => void; let releaseStop: (() => void) | undefined;
  try {
    for (const name of ['one', 'two']) {
      await writeFile(join(f.source, name, 'SKILL.md'), skill(name, 'Docs: https://github.com/acme/skills'));
      await cp(join(f.source, name), join(f.root, name), { recursive: true });
    }
    const before = await Promise.all(['one', 'two'].map(name => readFile(join(f.root, name, 'SKILL.md'))));
    let started!: () => void; const began = new Promise<void>(resolve => { started = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    hub = await createHub({ ...f, sourceFetcher: async () => { started(); await gate; return f.sourceFetcher(); } });
    await hub.configureSourceLookup(true);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const checked = await Promise.race([
      hub.agentCall({ tool: 'sources_check', input: {} }),
      new Promise<never>((_resolve, reject) => { timeout = setTimeout(() => reject(new Error('Source check waited for the network fixture')), 1000); }),
    ]).finally(() => { if (timeout) clearTimeout(timeout); }) as Snapshot & { sourceDiscovery?: string };
    assert.equal(checked.sourceDiscovery, 'running'); assert.equal(checked.packages.length, 2); await began;
    release();
    const cache = join(f.dataDir, 'package-identity-cache.json'); const deadline = Date.now() + 2000;
    while (Date.now() < deadline) { try { await readFile(cache); break; } catch { await new Promise(resolve => setTimeout(resolve, 10)); } }
    const complete = await hub.scan(); assert.equal(complete.packages.length, 1); assert.equal(complete.packages[0]!.skillCount, 2);
    assert.deepEqual(await Promise.all(['one', 'two'].map(name => readFile(join(f.root, name, 'SKILL.md')))), before);
    assert.deepEqual(JSON.parse(await readFile(join(f.dataDir, 'library.json'), 'utf8')).records, {});
    await hub.dispose(); hub = undefined;
    let stopStarted!: () => void; const stoppingBegan = new Promise<void>(resolve => { stopStarted = resolve; });
    const stopGate = new Promise<void>(resolve => { releaseStop = resolve; });
    stoppingHub = await createHub({ ...f, dataDir: join(f.base, 'stop-data'), sourceFetcher: async () => { stopStarted(); await stopGate; return f.sourceFetcher(); } });
    await stoppingHub.configureSourceLookup(true);
    await stoppingHub.agentCall({ tool: 'sources_check', input: {} }); await stoppingBegan;
    let disposed = false; const disposing = stoppingHub.dispose().then(() => { disposed = true; });
    await new Promise(resolve => setTimeout(resolve, 20)); assert.equal(disposed, false);
    releaseStop!(); await disposing; stoppingHub = undefined;
    assert.deepEqual(await Promise.all(['one', 'two'].map(name => readFile(join(f.root, name, 'SKILL.md')))), before);
  } finally { release?.(); releaseStop?.(); await hub?.dispose(); await stoppingHub?.dispose(); await rm(f.base, { recursive: true, force: true }); }
});
