import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { cp, lstat, mkdtemp, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createHub } from '../server/hub.js';
import { fingerprint } from '../server/files.js';
import { createAgentsAdapter } from '../server/agents.js';
import { createAccountPluginService } from '../server/account-plugins.js';
import type { AgentsAdapter } from '../server/agent-contract.js';
import type { Installation } from '../src/shared/types.js';

const skill = (name: string, body = '') => `---\nname: ${name}\ndescription: fixture ${name}\n---\n${body}`;

async function fixture() {
  const base = await mkdtemp('/private/tmp/relay-hub-safety-');
  const home = join(base, 'home'); const dataDir = join(base, 'data'); const source = join(base, 'source');
  const root = join(home, '.agents', 'skills'); await mkdir(root, { recursive: true });
  const original = { CODEX_HOME: process.env.CODEX_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  process.env.CODEX_HOME = join(home, '.codex'); process.env.CLAUDE_CONFIG_DIR = join(home, '.claude');
  const items: Installation[] = []; let scans = 0;
  const agents: AgentsAdapter = {
    inventory: async () => { scans++; return { agents: [], installations: items.map(item => ({ ...item })), warnings: [] }; },
    modeTarget: change => ({ path: join(home, change.installation.agent === 'codex' ? '.codex/config.toml' : '.claude/settings.json'), scopeLabel: 'Fixture settings', warnings: [] }),
    setMode: async () => { throw new Error('Unexpected native mode mutation'); },
  };
  async function add(name = 'one', agent: Installation['agent'] = 'codex', skillsRoot = root) {
    const path = join(skillsRoot, name, 'SKILL.md'); await mkdir(join(skillsRoot, name), { recursive: true }); await writeFile(path, skill(name));
    const item: Installation = { id: name, agent, name, description: name, path, scope: 'user', enabled: true }; items.push(item); return item;
  }
  const sourceFetcher = async () => {
    const stage = await mkdtemp(join(base, 'stage-')); await cp(source, stage, { recursive: true });
    return { root: stage, repository: 'https://github.com/fixture/skills', revision: 'a'.repeat(40), subpath: '', cleanup: () => rm(stage, { recursive: true, force: true }) };
  };
  return { base, home, dataDir, source, root, agents, items, add, sourceFetcher, get scans() { return scans; }, resetScans() { scans = 0; }, async cleanup() {
    for (const [key, value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(base, { recursive: true, force: true });
  } };
}

async function journal(dataDir: string) {
  const [id] = await readdir(join(dataDir, 'operations'));
  return JSON.parse(await readFile(join(dataDir, 'operations', id!, 'operation.json'), 'utf8'));
}

async function claudeFixture(f: Awaited<ReturnType<typeof fixture>>, before = { model: 'before' }) {
  const settings = join(process.env.CLAUDE_CONFIG_DIR!, 'settings.json');
  await f.add('one', 'claude', join(process.env.CLAUDE_CONFIG_DIR!, 'skills'));
  await writeFile(settings, JSON.stringify(before));
  let phase: 'none' | 'scan' | 'preflight' = 'none'; let versionCalls = 0;
  const agents = createAgentsAdapter({ home: f.home, codexSkills: async () => ({ data: [] }), codexInstalled: async () => ({ marketplaces: [], marketplaceLoadErrors: [] }), run: async (command, args) => {
    if (args[0] === '--version') {
      if (command === 'claude' && phase !== 'none' && ++versionCalls === (phase === 'scan' ? 1 : 2)) {
        phase = 'none'; await writeFile(settings, JSON.stringify({ model: 'foreign' }));
      }
      return { code: 0, stdout: 'fixture CLI version', stderr: '' };
    }
    return { code: 0, stdout: '[]', stderr: '' };
  } });
  const hub = await createHub({ ...f, agents });
  const snapshot = await hub.scan(); const item = snapshot.packages.flatMap(pack => pack.installations).find(item => item.agent === 'claude' && item.name === 'one')!;
  assert.ok(item);
  return { settings, agents, hub, item, editDuring(value: typeof phase) { phase = value; versionCalls = 0; } };
}

for (const throwsAfterWrite of [false, true]) test(`real Claude preflight foreign edit is preserved on ${throwsAfterWrite ? 'adapter failure' : 'write success'} with no whole-file undo`, async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    const c = await claudeFixture(f); hub = c.hub;
    if (throwsAfterWrite) { const write = c.agents.setMode.bind(c.agents); c.agents.setMode = async change => { await write(change); throw new Error('Fixture error after merged write'); }; }
    const plan = await hub.previewAction({ installationId: c.item.id, action: 'mode', mode: 'off' }); c.editDuring('preflight');
    await assert.rejects(hub.applyPlan(plan.id), /current configuration.*backup.*preserved.*new preview/i);
    assert.deepEqual(JSON.parse(await readFile(c.settings, 'utf8')), { model: 'foreign', skillOverrides: { one: 'off' } });
    const record = await journal(f.dataDir); assert.equal(record.complete, false); assert.equal(record.steps[0].preserve, true);
    assert.deepEqual(JSON.parse(await readFile(record.steps[0].backup, 'utf8')), { model: 'before' });
    await hub.dispose(); hub = await createHub({ ...f, agents: c.agents });
    await assert.rejects(hub.undo(record.id), /cannot be undone/);
    assert.equal(JSON.parse(await readFile(c.settings, 'utf8')).model, 'foreign');
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('only the selected Claude mode can be undone; pre-backup and post-completion edits remain protected', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    const c = await claudeFixture(f); hub = c.hub;
    const stale = await hub.previewAction({ installationId: c.item.id, action: 'mode', mode: 'off' }); c.editDuring('scan');
    await assert.rejects(hub.applyPlan(stale.id), /Files changed after review/);
    assert.deepEqual(JSON.parse(await readFile(c.settings, 'utf8')), { model: 'foreign' });
    const plan = await hub.previewAction({ installationId: c.item.id, action: 'mode', mode: 'off' });
    const result = await hub.applyPlan(plan.id); assert.ok(result.undoId);
    await hub.undo(result.undoId!); assert.deepEqual(JSON.parse(await readFile(c.settings, 'utf8')), { model: 'foreign' });
    const later = await hub.applyPlan((await hub.previewAction({ installationId: c.item.id, action: 'mode', mode: 'off' })).id);
    await writeFile(c.settings, JSON.stringify({ model: 'foreign-later', skillOverrides: { one: 'off' } }));
    await assert.rejects(hub.undo(later.undoId!), /Files changed/); assert.equal(JSON.parse(await readFile(c.settings, 'utf8')).model, 'foreign-later');
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('Codex mode ownership retains unrelated data within the selected entry and TOML comments', async () => {
  for (const extra of ['entry', 'comment'] as const) {
    const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
    try {
      const item = await f.add(); const settings = join(f.home, '.codex', 'config.toml'); await mkdir(join(f.home, '.codex'));
      const before = `# original\nmodel = "before"\n[[skills.config]]\npath = ${JSON.stringify(item.path)}\nenabled = true\n`;
      await writeFile(settings, before);
      f.agents.setMode = async () => { await writeFile(settings, `${before.replace('enabled = true', 'enabled = false')}${extra === 'entry' ? 'foreign = "keep"\n' : '# foreign comment\n'}`); };
      hub = await createHub(f);
      await assert.rejects(hub.applyPlan((await hub.previewAction({ installationId: item.id, action: 'mode', mode: 'off' })).id), /preserved/);
      assert.match(await readFile(settings, 'utf8'), /foreign/); assert.equal((await journal(f.dataDir)).steps[0].preserve, true);
    } finally { await hub?.dispose(); await f.cleanup(); }
  }
});

for (const location of ['project-codex', 'project-agents', 'custom-codex'] as const) test(`${location} aliases block inactive preview and aliases appearing before apply`, async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    const item = await f.add(); const project = join(f.base, 'project'); await mkdir(project);
    if (location === 'custom-codex') process.env.CODEX_HOME = join(f.base, 'custom-codex');
    const aliases = location === 'custom-codex' ? join(process.env.CODEX_HOME!, 'skills') : join(project, location === 'project-codex' ? '.codex' : '.agents', 'skills');
    await mkdir(aliases, { recursive: true });
    hub = await createHub(f); await hub.addProject(project); await hub.scan(null);
    const plan = await hub.previewAction({ installationId: item.id, action: 'remove' });
    const alias = join(aliases, 'alias'); await symlink(join(f.root, 'one'), alias, 'dir');
    await assert.rejects(hub.applyPlan(plan.id), /shared installation appeared/);
    await assert.rejects(hub.previewAction({ installationId: item.id, action: 'remove' }), /same directory/);
    assert.equal(await readFile(item.path, 'utf8'), skill('one')); assert.equal((await lstat(alias)).isSymbolicLink(), true);
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('validated custom roots and registered project Codex roots support their standalone actions', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    process.env.CODEX_HOME = join(f.base, 'custom-codex'); process.env.CLAUDE_CONFIG_DIR = join(f.base, 'custom-claude');
    const codex = await f.add('custom', 'codex', join(process.env.CODEX_HOME, 'skills'));
    const adapter = createAgentsAdapter({ home: f.home, codexSkills: async () => ({ data: [{ skills: [{ name: 'custom', path: codex.path, enabled: true }] }] }), codexInstalled: async () => ({ marketplaces: [], marketplaceLoadErrors: [] }), run: async (_command, args) => ({ code: 0, stdout: args[0] === '--version' ? 'fixture CLI version' : '[]', stderr: '' }) });
    hub = await createHub({ ...f, agents: adapter }); const snapshot = await hub.scan(); const native = snapshot.packages.flatMap(pack => pack.installations).find(item => item.path === codex.path)!; assert.ok(native);
    const mode = await hub.previewAction({ installationId: native.id, action: 'mode', mode: 'off' }); assert.equal(mode.canApply, true);
    assert.match(mode.scopeLabel, /custom-codex\/config.toml/); await hub.discardPlan(mode.id);
    const removed = await hub.applyPlan((await hub.previewAction({ installationId: native.id, action: 'remove' })).id); await hub.undo(removed.undoId!); assert.equal(await readFile(codex.path, 'utf8'), skill('custom'));
    await mkdir(join(f.source, 'new-skill'), { recursive: true }); await writeFile(join(f.source, 'new-skill', 'SKILL.md'), skill('new-skill'));
    const installed = await hub.applyPlan((await hub.previewInstall({ url: 'https://github.com/fixture/skills', agent: 'claude', scope: 'user' })).id);
    assert.equal(await readFile(join(process.env.CLAUDE_CONFIG_DIR, 'skills', 'new-skill', 'SKILL.md'), 'utf8'), skill('new-skill')); await hub.undo(installed.undoId!);
    await hub.dispose(); const project = join(f.base, 'project'); const item = await f.add('project', 'codex', join(project, '.codex', 'skills')); item.scope = 'project';
    hub = await createHub(f); await hub.addProject(project);
    const projectRemoval = await hub.applyPlan((await hub.previewAction({ installationId: item.id, action: 'remove' })).id); await hub.undo(projectRemoval.undoId!); assert.equal(await readFile(item.path, 'utf8'), skill('project'));
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('custom Claude modes use the same guarded root as inventory and undo', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    process.env.CLAUDE_CONFIG_DIR = join(f.base, 'custom-claude'); const c = await claudeFixture(f); hub = c.hub;
    const applied = await hub.applyPlan((await hub.previewAction({ installationId: c.item.id, action: 'mode', mode: 'off' })).id);
    assert.deepEqual(JSON.parse(await readFile(c.settings, 'utf8')), { model: 'before', skillOverrides: { one: 'off' } });
    await hub.undo(applied.undoId!); assert.deepEqual(JSON.parse(await readFile(c.settings, 'utf8')), { model: 'before' });
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('wrong, relative, filesystem and symlinked custom roots stay blocked, including a new symlink at apply', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    process.env.CODEX_HOME = join(f.base, 'custom-codex'); const outside = await f.add('outside', 'codex', join(f.base, 'wrong-root', 'skills')); const item = await f.add('inside', 'codex', join(process.env.CODEX_HOME, 'skills'));
    hub = await createHub(f); await assert.rejects(hub.previewAction({ installationId: outside.id, action: 'remove' }), /owned by its agent/);
    f.agents.modeTarget = () => ({ path: join(f.base, 'wrong-root', 'config.toml'), scopeLabel: 'Wrong root', warnings: [] }); await assert.rejects(hub.previewAction({ installationId: item.id, action: 'mode', mode: 'off' }), /escapes allowed root/);
    const removal = await hub.previewAction({ installationId: item.id, action: 'remove' }); const custom = process.env.CODEX_HOME;
    const moved = join(f.base, 'original-custom'); await cp(custom, moved, { recursive: true }); await rm(custom, { recursive: true }); await symlink(moved, custom, 'dir');
    await assert.rejects(hub.applyPlan(removal.id), /Symlinked path/); await assert.rejects(hub.previewAction({ installationId: item.id, action: 'remove' }), /Symlinked path/);
    assert.equal(await readFile(join(moved, 'skills', item.name, 'SKILL.md'), 'utf8'), skill(item.name));
    for (const root of ['relative', '/']) { process.env.CODEX_HOME = root; await assert.rejects(hub.previewAction({ installationId: item.id, action: 'remove' }), /absolute|filesystem root/); }
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('an invalid unrelated agent root does not bypass its fallback shared references or block safe actions', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    const item = await f.add(); process.env.CLAUDE_CONFIG_DIR = 'relative-invalid'; hub = await createHub(f);
    assert.equal((await hub.previewAction({ installationId: item.id, action: 'remove' })).canApply, true);
    const aliases = join(f.home, '.claude', 'skills'); await mkdir(aliases, { recursive: true }); await symlink(join(f.root, 'one'), join(aliases, 'alias'), 'dir');
    await assert.rejects(hub.previewAction({ installationId: item.id, action: 'remove' }), /same directory/);
    await assert.rejects(hub.previewInstall({ url: 'https://github.com/fixture/skills', agent: 'claude', scope: 'user' }), /absolute/);
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('three tracked update checks use two complete inventories and keep apply stale guards', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    for (const name of ['one', 'two', 'three']) { await mkdir(join(f.source, name), { recursive: true }); await writeFile(join(f.source, name, 'SKILL.md'), skill(name)); }
    hub = await createHub(f); const installed = await hub.previewInstall({ url: 'https://github.com/fixture/skills', agent: 'codex', scope: 'user' }); await hub.applyPlan(installed.id);
    for (const name of ['one', 'two', 'three']) f.items.push({ id: name, agent: 'codex', name, description: name, path: join(f.root, name, 'SKILL.md'), scope: 'user', enabled: true });
    f.resetScans(); const snapshot = await hub.checkUpdates(); assert.equal(f.scans, 2); assert.equal(snapshot.packages.flatMap(pack => pack.installations).length, 3);
    await writeFile(join(f.source, 'one', 'SKILL.md'), skill('one', 'upstream edit'));
    const update = await hub.previewAction({ installationId: 'one', action: 'update' }); assert.equal(update.canApply, true);
    await writeFile(join(f.root, 'one', 'local'), 'keep'); await assert.rejects(hub.applyPlan(update.id), /Files changed after review/); assert.equal(await readFile(join(f.root, 'one', 'local'), 'utf8'), 'keep');
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('custom-root tracked skills use the same guarded roots for automatic updates', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    process.env.CLAUDE_CONFIG_DIR = join(f.base, 'custom-claude');
    await mkdir(join(f.source, 'one'), { recursive: true }); await writeFile(join(f.source, 'one', 'SKILL.md'), skill('one'));
    hub = await createHub(f); await hub.applyPlan((await hub.previewInstall({ url: 'https://github.com/fixture/skills', agent: 'claude', scope: 'user' })).id);
    const path = join(process.env.CLAUDE_CONFIG_DIR, 'skills', 'one', 'SKILL.md'); f.items.push({ id: 'one', agent: 'claude', name: 'one', description: 'fixture', path, scope: 'user', enabled: true });
    await writeFile(join(f.source, 'one', 'SKILL.md'), skill('one', 'upstream edit')); await hub.configureUpdates({ mode: 'auto' });
    const result = await hub.runAutomaticUpdates(); const update = result.automaticUpdates!.lastRun!.results.find(item => item.installationId === 'one')!;
    assert.equal(update.status, 'updated'); assert.equal(await readFile(path, 'utf8'), skill('one', 'upstream edit')); assert.ok(update.undoId);
    await hub.undo(update.undoId!); assert.equal(await readFile(path, 'utf8'), skill('one'));
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('failed selected-only mode writes still roll back their own changes', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    const c = await claudeFixture(f); hub = c.hub; const write = c.agents.setMode.bind(c.agents);
    c.agents.setMode = async change => { await write(change); throw new Error('Fixture own write failed'); };
    await assert.rejects(hub.applyPlan((await hub.previewAction({ installationId: c.item.id, action: 'mode', mode: 'off' })).id), /Fixture own write failed/);
    assert.deepEqual(JSON.parse(await readFile(c.settings, 'utf8')), { model: 'before' });
    const record = await journal(f.dataDir); assert.equal(record.complete, false); assert.equal(record.steps[0].preserve, false);
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('original account service unknown outcome is journaled without undo, retry or compensating mutation', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    const pluginId = 'hello@fixture-market'; let installed = false; const calls: string[] = [];
    const hooks: Array<{ key: string; eventName: string }> = []; const ui = { privacyPolicyUrl: 'https://example.com/privacy', termsOfServiceUrl: 'https://example.com/terms' };
    const summary = () => ({ id: pluginId, name: 'hello', remotePluginId: 'plugins~BackendID', version: '1.0.0', localVersion: null, source: { type: 'remote' }, installed, enabled: true, availability: 'AVAILABLE', installPolicy: 'AVAILABLE', authPolicy: 'ON_USE', mustShowInstallationInterstitial: false, interface: ui });
    const accountPlugins = createAccountPluginService({ accountContext: async () => 'a'.repeat(64), openRpc: async () => ({ close() {}, async call(method) {
      calls.push(method);
      if (method === 'plugin/installed') return { marketplaceLoadErrors: [], marketplaces: [{ name: 'fixture-market', path: null, plugins: installed ? [summary()] : [] }] };
      if (method === 'plugin/read') return { plugin: { marketplaceName: 'fixture-market', marketplacePath: null, summary: summary(), description: 'Fixture account plugin', skills: [], hooks, apps: [], appTemplates: [], mcpServers: [], scheduledTasks: [] } };
      if (method === 'plugin/install') { installed = true; hooks.push({ key: 'foreign', eventName: 'SessionStart' }); return { appsNeedingAuth: [] }; }
      throw new Error(`Unexpected request ${method}`);
    } }) });
    hub = await createHub({ ...f, accountPlugins }); const plan = await hub.previewAccountPlugin({ pluginId });
    assert.equal(plan.accountDetails?.privacyPolicyUrl, ui.privacyPolicyUrl); assert.equal(plan.accountDetails?.termsOfServiceUrl, ui.termsOfServiceUrl); assert.equal(plan.items, undefined);
    await assert.rejects(hub.applyPlan(plan.id), /review was consumed.*Refresh.*new preview/i);
    const record = await journal(f.dataDir); assert.equal(record.accountPlugin.status, 'unknown'); assert.equal(record.complete, false); assert.deepEqual(record.steps, []); assert.equal(installed, true);
    await assert.rejects(hub.applyPlan(plan.id), /unavailable/); await assert.rejects(hub.undo(record.id), /cannot be undone/);
    assert.deepEqual(calls.filter(method => /plugin\/(install|uninstall)$/.test(method)), ['plugin/install']);
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('warm launch returns a read-only snapshot before inventory and refresh clears it', async () => {
  const f = await fixture();
  let hub;
  try {
    const item = await f.add();
    hub = await createHub({ ...f, cacheStartup: true });
    await hub.scan();
    await hub.dispose();
    f.resetScans();
    hub = await createHub({ ...f, cacheStartup: true });
    const cached = await hub.initialSnapshot();
    assert.equal(f.scans, 0);
    assert.equal(cached.cached, true);
    assert.equal(cached.packages[0].installations[0].enabled, null);
    assert.equal(cached.packages[0].installations[0].id, item.id);
    const live = await hub.scan();
    assert.equal(live.cached, undefined);
    assert.equal(live.packages[0].installations[0].enabled, true);
  } finally { await hub?.dispose(); await f.cleanup(); }
});

for (const phase of ['after-backup', 'after-replacement', 'during-undo', 'local-edit'] as const) {
  test('startup recovers exact standalone backups and preserves foreign edits: ' + phase, async () => {
    const f = await fixture();
    let hub;
    try {
      const item = await f.add();
      const target = dirname(item.path);
      const id = randomUUID();
      const dir = join(f.dataDir, 'operations', id);
      const backup = join(dir, '0');
      const original = await readFile(item.path, 'utf8');
      const before = await fingerprint(target);
      await mkdir(dir, { recursive: true });
      await rename(target, backup);
      await cp(backup, target, { recursive: true });
      await writeFile(item.path, skill(item.name, 'upstream change'));
      const plannedAfter = await fingerprint(target);
      const temporary = phase === 'after-backup' ? join(f.root, '.relay-' + randomUUID()) : undefined;
      if (phase === 'after-backup' || phase === 'during-undo') await rename(target, temporary || join(dir, '0.undone'));
      if (phase === 'local-edit') await writeFile(item.path, skill(item.name, 'local edit'));
      await writeFile(join(dir, 'operation.json'), JSON.stringify({
        id, standalone: true, kind: 'update', complete: phase === 'during-undo', undoPending: phase === 'during-undo',
        steps: [{ target, root: f.root, backup, before, after: phase === 'during-undo' ? plannedAfter : 'pending', plannedAfter, temporary }],
      }));
      hub = await createHub(f);
      const result = (await hub.initialSnapshot()).recovery?.[0];
      assert.equal(result?.status, phase === 'local-edit' ? 'needs-review' : 'restored');
      if (phase === 'local-edit') {
        assert.equal(await readFile(item.path, 'utf8'), skill(item.name, 'local edit'));
        assert.equal(await fingerprint(backup), before);
        assert.equal(hub.recoveryJournal(id), join(dir, 'operation.json'));
      } else {
        assert.equal(await readFile(item.path, 'utf8'), original);
        assert.equal((await journal(f.dataDir)).undone, true);
        if (temporary) {
          await assert.rejects(lstat(temporary), { code: 'ENOENT' });
          assert.equal(await fingerprint(join(dir, '0.staged')), plannedAfter);
        }
      }
    } finally { await hub?.dispose(); await f.cleanup(); }
  });
}
