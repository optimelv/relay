import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createHub } from '../server/hub.js';
import { AccountPluginMutationError, accountPluginReviewFingerprint, type AccountPluginPin, type AccountPluginReview, type AccountPluginService, type AccountPluginState } from '../server/account-plugins.js';
import type { AgentsAdapter } from '../server/agent-contract.js';
import type { OperationResult, ReviewPlan } from '../src/shared/types.js';

const pluginId = 'fixture@fixture-market';
const installed: AccountPluginState = { pluginId, remotePluginId: 'remote-fixture', version: '1.0.0', enabled: true, localVersion: null };

async function fixture(initiallyInstalled = false) {
  const base = await mkdtemp('/private/tmp/relay-account-hub-');
  const home = join(base, 'home'); const dataDir = join(base, 'data'); const project = join(base, 'project');
  await Promise.all([mkdir(join(home, '.codex'), { recursive: true }), mkdir(project)]);
  const config = join(home, '.codex', 'config.toml'); await writeFile(config, '# preserved native configuration\n');
  let state: AccountPluginState | null = initiallyInstalled ? structuredClone(installed) : null;
  let applyError: Error | undefined; let undoError: Error | undefined;
  const applies: AccountPluginPin[] = []; const undos: Array<{ pin: AccountPluginPin; after: AccountPluginState | null }> = [];
  const previews: Array<{ action: string; pluginId: string }> = [];
  function pin(id: string, action: 'install' | 'remove'): AccountPluginPin {
    assert.equal(id, pluginId); previews.push({ action, pluginId: id });
    const review: AccountPluginReview = { description: 'Isolated account fixture', interface: null, skills: [{ name: 'fixture-skill', description: 'Fixture skill', path: null, enabled: true }], hooks: [], apps: [{ id: 'fixture-app', name: 'Fixture app' }], appTemplates: [], mcpServers: [], scheduledTasks: [], availability: 'AVAILABLE', installPolicy: 'AVAILABLE', authPolicy: 'ON_USE', installPolicySource: null, mustShowInstallationInterstitial: null, disabledReason: null, eligiblePlanTypes: null };
    return { accountContext: 'a'.repeat(64), action, pluginId: id, remotePluginId: installed.remotePluginId, marketplaceName: 'fixture-market', name: 'fixture', version: installed.version, beforeState: structuredClone(state), reviewFingerprint: accountPluginReviewFingerprint(review), review, view: { kind: action === 'install' ? 'plugin' : 'remove', title: `${action} fixture`, summary: 'Isolated account fixture', agent: 'codex', scopeLabel: 'Codex account', warnings: ['Authorization cannot be restored.'], canApply: true, command: action === 'install' ? 'plugin/install' : 'plugin/uninstall' } };
  }
  const accountPlugins: AccountPluginService = {
    previewInstall: async id => pin(id, 'install'), previewRemove: async id => pin(id, 'remove'),
    apply: async value => { applies.push(structuredClone(value)); if (applyError) throw applyError; state = value.action === 'install' ? structuredClone(installed) : null; return { after: structuredClone(state), appsNeedingAuth: value.action === 'install' ? ['fixture-app'] : [] }; },
    undo: async record => { undos.push(structuredClone(record)); if (undoError) throw undoError; assert.deepEqual(state, record.after); state = structuredClone(record.pin.beforeState); },
  };
  const agents: AgentsAdapter = {
    inventory: async () => ({ agents: [{ id: 'codex', name: 'Codex', available: true }], warnings: [], installations: state ? [
      { id: 'account-root', agent: 'codex', name: pluginId, description: 'Fixture account plugin', path: join(home, '.codex', 'plugins', 'cache', 'fixture-market', 'fixture'), scope: 'plugin', enabled: state.enabled, pluginId, remotePluginId: state.remotePluginId, pluginOrigin: 'account', localAvailable: false, version: state.version },
      { id: 'account-child', agent: 'codex', name: 'fixture-skill', description: '', path: join(home, 'cache', 'skills', 'fixture-skill', 'SKILL.md'), scope: 'user', enabled: true, pluginId, pluginOrigin: 'account', readOnlyReason: 'Plugin skills are managed by Codex.' },
    ] : [] }), modeTarget: () => ({ scopeLabel: 'unused', warnings: [] }), setMode: async () => { throw new Error('Account operations must not use local mode writes.'); },
  };
  const env = { home, dataDir, agents, accountPlugins };
  let hub = await createHub(env);
  return { base, home, dataDir, project, config, applies, undos, previews, get hub() { return hub; }, get state() { return state; }, failApply: (error?: Error) => { applyError = error; }, failUndo: (error?: Error) => { undoError = error; }, restart: async () => { await hub.dispose(); hub = await createHub(env); }, cleanup: async () => { await hub.dispose(); await rm(base, { recursive: true, force: true }); } };
}

async function journal(dataDir: string, id?: string) {
  const ids = await readdir(join(dataDir, 'operations'));
  return JSON.parse(await readFile(join(dataDir, 'operations', id || ids[0]!, 'operation.json'), 'utf8'));
}

test('account previews have zero native writes; install and durable undo use exact account identities without file backups', async () => {
  const f = await fixture(); try {
    const beforeConfig = await readFile(f.config); const beforeMetadata = await readFile(join(f.dataDir, 'library.json')).catch(() => null);
    const plan = await f.hub.previewAccountPlugin({ pluginId });
    assert.equal(plan.kind, 'plugin'); assert.equal(plan.items, undefined); assert.equal(f.applies.length, 0); assert.equal(f.state, null);
    await assert.rejects(f.hub.applyPlan(plan.id, ['fixture-skill']), /complete package|individual skills/i); assert.equal(f.applies.length, 0);
    assert.deepEqual(await readFile(f.config), beforeConfig);
    assert.deepEqual(await readFile(join(f.dataDir, 'library.json')).catch(() => null), beforeMetadata);
    await assert.rejects(readdir(join(f.dataDir, 'operations')), { code: 'ENOENT' });
    const result = await f.hub.applyPlan(plan.id); assert.ok(result.undoId); assert.deepEqual(f.state, installed); assert.match(result.message, /Connect fixture-app in Codex/);
    assert.equal(f.applies[0]!.pluginId, pluginId); assert.equal(f.applies[0]!.remotePluginId, installed.remotePluginId);
    const record = await journal(f.dataDir, result.undoId); assert.equal(record.complete, true); assert.deepEqual(record.steps, []); assert.equal(record.accountPlugin.status, 'confirmed'); assert.deepEqual(record.accountPlugin.after, installed);
    assert.deepEqual((await readdir(join(f.dataDir, 'operations', result.undoId))).sort(), ['operation.json']);
    await assert.rejects(f.hub.applyPlan(plan.id), /unavailable|consumed/i);
    await f.restart(); await f.hub.undo(result.undoId); assert.equal(f.state, null); assert.equal(f.undos.length, 1);
    assert.deepEqual(await readFile(f.config), beforeConfig); assert.deepEqual(JSON.parse(await readFile(join(f.dataDir, 'library.json'), 'utf8')).records, {});
  } finally { await f.cleanup(); }
});

test('account root removal restores its durable before-state; individual plugin children remain read-only', async () => {
  const f = await fixture(true); try {
    await f.hub.scan(); await assert.rejects(f.hub.previewAction({ installationId: 'account-child', action: 'remove' }), /plugin|managed|read.only/i);
    assert.equal(f.previews.length, 0);
    const plan = await f.hub.previewAction({ installationId: 'account-root', action: 'remove' });
    assert.equal(plan.kind, 'remove'); assert.equal(f.applies.length, 0);
    const result = await f.hub.applyPlan(plan.id); assert.ok(result.undoId); assert.equal(f.state, null);
    assert.equal(f.applies[0]!.action, 'remove'); assert.deepEqual((await journal(f.dataDir, result.undoId)).steps, []);
    await f.restart(); await f.hub.undo(result.undoId); assert.deepEqual(f.state, installed);
  } finally { await f.cleanup(); }
});

for (const unknown of [false, true]) test(`account ${unknown ? 'uncertain mutation' : 'validation failure'} consumes its plan and never offers file undo`, async () => {
  const f = await fixture(); try {
    f.failApply(unknown ? new AccountPluginMutationError('Fixture uncertain outcome') : new Error('Fixture stale review'));
    const plan = await f.hub.previewAccountPlugin({ pluginId }); await assert.rejects(f.hub.applyPlan(plan.id), /Fixture/);
    const record = await journal(f.dataDir); assert.equal(record.complete, false); assert.deepEqual(record.steps, []); assert.equal(record.accountPlugin.status, unknown ? 'unknown' : 'failed');
    await assert.rejects(f.hub.applyPlan(plan.id), /unavailable|consumed/i); assert.equal(f.applies.length, 1); assert.equal(f.undos.length, 0);
    await assert.rejects(f.hub.undo(record.id), /cannot|unknown|confirmed/i);
  } finally { await f.cleanup(); }
});

test('undo validation failure can be reviewed and retried; uncertain undo blocks blind repeated mutation across restart', async () => {
  const f = await fixture(); try {
    const applied = await f.hub.applyPlan((await f.hub.previewAccountPlugin({ pluginId })).id); assert.ok(applied.undoId);
    f.failUndo(new Error('Fixture state changed')); await assert.rejects(f.hub.undo(applied.undoId), /Fixture/);
    f.failUndo(new AccountPluginMutationError('Fixture undo uncertain')); await assert.rejects(f.hub.undo(applied.undoId), /Fixture/);
    await f.restart(); f.failUndo(); await assert.rejects(f.hub.undo(applied.undoId), /uncertain|unknown|pending|confirm|cannot/i); assert.equal(f.undos.length, 2);
  } finally { await f.cleanup(); }
});

test('persisted undo intent blocks a second inverse request after an interrupted process', async () => {
  const f = await fixture(); try {
    const applied = await f.hub.applyPlan((await f.hub.previewAccountPlugin({ pluginId })).id); assert.ok(applied.undoId);
    const record = await journal(f.dataDir, applied.undoId); record.accountPlugin.undoStatus = 'intent';
    await writeFile(join(f.dataDir, 'operations', applied.undoId, 'operation.json'), JSON.stringify(record));
    await f.restart(); await assert.rejects(f.hub.undo(applied.undoId), /uncertain|unknown|pending|confirm|cannot|interrupted/i);
    assert.equal(f.undos.length, 0); assert.deepEqual(f.state, installed);
  } finally { await f.cleanup(); }
});

test('malformed persisted account action is rejected before undo intent or provider mutation', async () => {
  const f = await fixture(); try {
    const applied = await f.hub.applyPlan((await f.hub.previewAccountPlugin({ pluginId })).id); assert.ok(applied.undoId);
    const record = await journal(f.dataDir, applied.undoId); record.accountPlugin.pin.action = 'instal';
    const path = join(f.dataDir, 'operations', applied.undoId, 'operation.json'); const corrupted = JSON.stringify(record);
    await writeFile(path, corrupted); await f.restart();
    await assert.rejects(f.hub.undo(applied.undoId), /invalid|receipt|action|record/i);
    assert.equal(f.undos.length, 0); assert.deepEqual(f.state, installed);
    assert.equal(await readFile(path, 'utf8'), corrupted, 'Invalid receipts must remain preserved without undo intent or completion.');
    const after = await journal(f.dataDir, applied.undoId); assert.equal(after.undone, undefined); assert.equal(after.accountPlugin.undoStatus, undefined);
  } finally { await f.cleanup(); }
});

test('agent account preview, apply and undo preserve the GUI project context', async () => {
  const f = await fixture(); try {
    const gui = await f.hub.addProject(f.project); assert.ok(gui.selectedProjectId);
    const plan = await f.hub.agentCall({ tool: 'account_plugin_install_preview', input: { pluginId } }) as ReviewPlan;
    assert.equal((await f.hub.scan()).selectedProjectId, gui.selectedProjectId);
    const applied = await f.hub.agentCall({ tool: 'plan_apply', input: { planId: plan.id } }) as OperationResult; assert.ok(applied.undoId);
    assert.equal((await f.hub.scan()).selectedProjectId, gui.selectedProjectId);
    await f.hub.agentCall({ tool: 'operation_undo', input: { operationId: applied.undoId } });
    assert.equal((await f.hub.scan()).selectedProjectId, gui.selectedProjectId); assert.equal(f.state, null);
  } finally { await f.cleanup(); }
});
