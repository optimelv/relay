import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createAgentsAdapter } from '../server/agents.js';
import { createHub } from '../server/hub.js';
import { codexAccountContext, codexCredentialStorage } from '../server/codex-installed.js';
import { accountPluginReviewFingerprint, type AccountPluginPin, type AccountPluginReview, type AccountPluginService } from '../server/account-plugins.js';
import type { Snapshot } from '../src/shared/types.js';

const pluginId = 'kit@account-market';
const auth = (account = 'workspace-a', user = 'user-a', expiry = 1) => ({ tokens: { account_id: account, id_token: `header.${Buffer.from(JSON.stringify({ sub: user, exp: expiry, 'https://api.openai.com/auth': { chatgpt_account_id: account } })).toString('base64url')}.signature`, access_token: `not-persisted-${expiry}` } });
const accountRows = (snapshot: Snapshot) => snapshot.packages.flatMap(pkg => pkg.installations).filter(item => item.pluginOrigin === 'account');

async function fixture() {
  const base = await mkdtemp('/private/tmp/relay-stable-account-');
  const home = join(base, 'home'); const root = join(home, '.codex'); const dataDir = join(base, 'relay');
  await mkdir(root, { recursive: true }); await writeFile(join(root, 'auth.json'), JSON.stringify(auth()));
  const originalRoot = process.env.CODEX_HOME; process.env.CODEX_HOME = root;
  let failure: 'none' | 'timeout' | 'malformed' | 'partial' | 'skills' = 'none'; let installed = true;
  let writes = 0; let undoWrites = 0; let authStorage: unknown = 'file';
  const adapter = createAgentsAdapter({ home, codexAuthStorage: async () => authStorage,
    run: async (command, args) => ({ code: 0, stderr: '', stdout: args[0] === '--version' ? '1.0.0' : command === 'claude' ? '[]' : args[1] === 'marketplace' ? '{"marketplaces":[]}' : '{"installed":[]}' }),
    codexSkills: async cwd => failure === 'skills' ? { data: [{ skills: null }] } : { data: [{ skills: installed ? [{ name: cwd ? 'project-skill' : 'personal-skill', path: join(cwd || home, 'skill', 'SKILL.md'), enabled: true, scope: 'user', pluginId }] : [] }] },
    codexInstalled: async () => {
      if (failure === 'timeout') throw new Error('fixture timeout');
      if (failure === 'malformed') return {};
      return { marketplaces: [{ name: 'account-market', path: null, plugins: installed ? [{ id: pluginId, name: 'kit', installed: true, enabled: true, source: { type: 'remote' }, version: '1.0.0', remotePluginId: 'remote-kit', interface: null }] : [] }, ...(failure === 'partial' ? [{ name: 'broken' }] : [])], marketplaceLoadErrors: [] };
    },
  });
  const review: AccountPluginReview = { description: 'Fixture', interface: null, skills: [], hooks: [], apps: [], appTemplates: [], mcpServers: [], scheduledTasks: [], availability: 'AVAILABLE', installPolicy: 'AVAILABLE', authPolicy: 'ON_USE', installPolicySource: null, mustShowInstallationInterstitial: null, disabledReason: null, eligiblePlanTypes: null };
  const pin = async (action: 'install' | 'remove'): Promise<AccountPluginPin> => ({ accountContext: (await codexAccountContext(root, 'file'))!, action, pluginId, remotePluginId: 'remote-kit', marketplaceName: 'account-market', name: 'kit', version: '1.0.0', beforeState: installed ? { pluginId, remotePluginId: 'remote-kit', version: '1.0.0', enabled: true, localVersion: null } : null, review, reviewFingerprint: accountPluginReviewFingerprint(review), view: { kind: action === 'remove' ? 'remove' : 'plugin', title: 'Fixture', summary: '', agent: 'codex', scopeLabel: 'Fixture', warnings: [], canApply: true } });
  const accountPlugins: AccountPluginService = { previewInstall: async () => pin('install'), previewRemove: async () => pin('remove'), apply: async value => { writes++; installed = value.action === 'install'; return { after: installed ? { pluginId, remotePluginId: 'remote-kit', version: '1.0.0', enabled: true, localVersion: null } : null, appsNeedingAuth: [] }; }, undo: async value => { undoWrites++; installed = Boolean(value.pin.beforeState); } };
  const env = { home, dataDir, agents: adapter, accountPlugins, updatePollMs: 0 };
  let hub = await createHub(env);
  return { base, home, root, dataDir, adapter, get hub() { return hub; }, get writes() { return writes; }, get undoWrites() { return undoWrites; }, fail: (value: typeof failure) => { failure = value; }, storage: (value: unknown) => { authStorage = value; }, remove: () => { installed = false; }, restart: async () => { await hub.dispose(); hub = await createHub(env); }, cleanup: async () => { await hub.dispose(); if (originalRoot === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = originalRoot; await rm(base, { recursive: true, force: true }); } };
}

for (const failure of ['timeout', 'malformed', 'partial', 'skills'] as const) test(`confirmed account metadata survives ${failure} and recovers without duplicate rows`, async () => {
  const f = await fixture(); try {
    const fresh = await f.hub.scan(); assert.equal(fresh.codexAccountInventory?.status, 'fresh'); assert.equal(accountRows(fresh).length, 2);
    f.fail(failure); const stale = await f.hub.scan(); assert.deepEqual(stale.codexAccountInventory, { status: 'stale', confirmedAt: fresh.codexAccountInventory!.confirmedAt });
    assert.deepEqual(accountRows(stale).map(item => item.id), accountRows(fresh).map(item => item.id));
    assert.ok(accountRows(stale).every(item => item.enabled === null && item.mode === undefined && item.staleAt === fresh.codexAccountInventory!.confirmedAt && item.readOnlyReason));
    assert.equal(stale.marketplaces?.[0]?.staleAt, fresh.codexAccountInventory!.confirmedAt);
    await assert.rejects(f.hub.previewAction({ installationId: accountRows(stale)[0]!.id, action: 'remove' }), /stale|confirmed/i);
    await assert.rejects(f.hub.previewAccountPlugin({ pluginId }), /confirmed/i);
    await assert.rejects(f.hub.agentCall({ tool: 'skill_action_preview', input: { installationId: accountRows(stale)[0]!.id, action: 'mode', mode: 'off', settingScope: 'user' } }), /stale|confirmed/i);
    assert.equal(f.writes, 0);
    f.fail('none'); const recovered = await f.hub.scan(); assert.equal(recovered.codexAccountInventory?.status, 'fresh'); assert.equal(accountRows(recovered).length, 2); assert.ok(accountRows(recovered).every(item => !item.staleAt));
  } finally { await f.cleanup(); }
});

test('actual remote removals replace confirmed metadata, including persisted restart state', async () => {
  const f = await fixture(); try {
    await f.hub.scan(); f.remove(); const empty = await f.hub.scan(); assert.equal(empty.codexAccountInventory?.status, 'fresh'); assert.deepEqual(accountRows(empty), []); assert.equal(empty.marketplaces?.[0]?.installedPluginCount, 0);
    f.fail('timeout'); await f.restart(); const staleEmpty = await f.hub.scan(); assert.equal(staleEmpty.codexAccountInventory?.status, 'stale'); assert.deepEqual(accountRows(staleEmpty), []);
    const saved = await readFile(join(f.dataDir, 'codex-account-inventory.json'), 'utf8'); assert.equal(saved.includes('not-persisted'), false); assert.equal(saved.includes('id_token'), false); assert.equal(saved.includes('SKILL.md'), false);
  } finally { await f.cleanup(); }
});

test('first unconfirmed response is unavailable; a confirmed snapshot survives restart', async () => {
  const f = await fixture(); try {
    f.fail('partial'); assert.equal((await f.hub.scan()).codexAccountInventory?.status, 'unavailable'); assert.deepEqual(accountRows(await f.hub.scan()), []);
    f.fail('none'); const good = await f.hub.scan(); f.fail('timeout'); await f.restart(); const stale = await f.hub.scan(); assert.equal(stale.codexAccountInventory?.status, 'stale'); assert.equal(stale.codexAccountInventory?.confirmedAt, good.codexAccountInventory?.confirmedAt); assert.equal(accountRows(stale).length, 2);
  } finally { await f.cleanup(); }
});

test('cache stays isolated by project and is discarded on account or root changes', async () => {
  const f = await fixture(); try {
    const personal = await f.hub.scan(); const projectPath = join(f.base, 'project'); await mkdir(projectPath); f.fail('timeout'); const unknownProject = await f.hub.addProject(projectPath); assert.equal(unknownProject.codexAccountInventory?.status, 'unavailable');
    f.fail('none'); const project = await f.hub.scan(unknownProject.selectedProjectId); assert.ok(accountRows(project).some(item => item.name === 'project-skill'));
    f.fail('timeout'); const stalePersonal = await f.hub.scan(null); assert.ok(accountRows(stalePersonal).some(item => item.name === 'personal-skill')); assert.equal(stalePersonal.codexAccountInventory?.confirmedAt, personal.codexAccountInventory?.confirmedAt);
    await f.restart(); const staleProject = await f.hub.scan(project.selectedProjectId); assert.equal(staleProject.codexAccountInventory?.status, 'stale'); assert.ok(accountRows(staleProject).some(item => item.name === 'project-skill')); assert.equal(staleProject.codexAccountInventory?.confirmedAt, project.codexAccountInventory?.confirmedAt);
    await writeFile(join(f.root, 'auth.json'), JSON.stringify(auth('workspace-a', 'user-b'))); const otherUser = await f.hub.scan(); assert.equal(otherUser.codexAccountInventory?.status, 'unavailable'); assert.deepEqual(accountRows(otherUser), []);
    await writeFile(join(f.root, 'auth.json'), JSON.stringify(auth())); assert.equal((await f.hub.scan()).codexAccountInventory?.status, 'unavailable', 'Switching back must not resurrect invalidated account snapshots');
    f.fail('none'); await f.hub.scan(); const otherRoot = join(f.base, 'other-codex'); await mkdir(otherRoot); await writeFile(join(otherRoot, 'auth.json'), JSON.stringify(auth())); process.env.CODEX_HOME = otherRoot; f.fail('timeout'); assert.equal((await f.hub.scan()).codexAccountInventory?.status, 'unavailable');
  } finally { await f.cleanup(); }
});

test('prepared account plans and durable undo cannot write while inventory is stale; recovery restores actions', async () => {
  const f = await fixture(); try {
    const good = await f.hub.scan(); const root = accountRows(good).find(item => item.scope === 'plugin')!;
    const oldPlan = await f.hub.previewAction({ installationId: root.id, action: 'remove' });
    f.fail('timeout'); await assert.rejects(f.hub.applyPlan(oldPlan.id), /confirmed/i); assert.equal(f.writes, 0);
    await assert.rejects(f.hub.agentCall({ tool: 'plan_apply', input: { planId: oldPlan.id } }), /confirmed/i); assert.equal(f.writes, 0);
    f.fail('none'); const result = await f.hub.applyPlan(oldPlan.id); assert.equal(f.writes, 1); assert.ok(result.undoId);
    f.fail('timeout'); await f.restart(); await assert.rejects(f.hub.undo(result.undoId!), /confirmed/i); assert.equal(f.undoWrites, 0);
    await assert.rejects(f.hub.agentCall({ tool: 'operation_undo', input: { operationId: result.undoId! } }), /confirmed/i); assert.equal(f.undoWrites, 0);
    f.fail('none'); await f.hub.undo(result.undoId!); assert.equal(f.undoWrites, 1); assert.equal(accountRows(await f.hub.scan()).length, 2);
  } finally { await f.cleanup(); }
});

test('account binding survives token refresh but changes for user, workspace and root; unreadable identity fails closed', async () => {
  const f = await fixture(); try {
    const first = await codexAccountContext(f.root, 'file'); assert.match(first!, /^[a-f0-9]{64}$/);
    for (const storage of ['keyring', 'auto', 'ephemeral', undefined, null, 'unknown']) assert.equal(await codexAccountContext(f.root, storage), undefined, 'A non-file native store must not use a stale file identity');
    await writeFile(join(f.root, 'auth.json'), JSON.stringify(auth('workspace-a', 'user-a', 2))); assert.equal(await codexAccountContext(f.root, 'file'), first);
    await writeFile(join(f.root, 'auth.json'), JSON.stringify(auth('workspace-b'))); assert.notEqual(await codexAccountContext(f.root, 'file'), first);
    await writeFile(join(f.root, 'auth.json'), JSON.stringify({ tokens: { account_id: 'workspace-a' } })); assert.equal(await codexAccountContext(f.root, 'file'), undefined);
    await writeFile(join(f.root, 'auth.json'), '{broken'); assert.equal(await codexAccountContext(f.root, 'file'), undefined);
  } finally { await f.cleanup(); }
});

test('malformed persisted metadata is ignored and never authorizes stale writes', async () => {
  const f = await fixture(); try {
    await f.hub.scan(); await writeFile(join(f.dataDir, 'codex-account-inventory.json'), JSON.stringify({ version: 1, context: await codexAccountContext(f.root, 'file'), inventories: { unexpected: { installations: [{ agent: 'claude' }] } } }));
    f.fail('timeout'); await f.restart(); const unavailable = await f.hub.scan(); assert.equal(unavailable.codexAccountInventory?.status, 'unavailable'); assert.deepEqual(accountRows(unavailable), []); assert.match(unavailable.warnings.join(' '), /could not be validated/);
  } finally { await f.cleanup(); }
});

test('native credential requirements override base configuration; malformed authority never implies file storage', () => {
  const file = { config: { cli_auth_credentials_store: 'file' } };
  assert.equal(codexCredentialStorage(file, { requirements: null }), 'file');
  for (const mode of ['file', 'keyring', 'auto', 'ephemeral']) assert.equal(codexCredentialStorage(file, { requirements: { cliAuthCredentialsStore: mode } }), mode);
  for (const invalid of [undefined, {}, { requirements: {} }, { requirements: { cliAuthCredentialsStore: 'unknown' } }]) assert.equal(codexCredentialStorage(file, invalid), undefined);
  assert.equal(codexCredentialStorage({ config: {} }, { requirements: null }), undefined);
  assert.equal(codexCredentialStorage(undefined, { requirements: null }), undefined);
});

for (const storage of ['keyring', 'auto', 'ephemeral', undefined]) test(`native ${storage} credential storage cannot reuse a leftover auth.json account snapshot`, async () => {
  const f = await fixture(); try {
    const good = await f.hub.scan(); assert.equal(good.codexAccountInventory?.status, 'fresh');
    f.storage(storage); f.fail('timeout'); const unverified = await f.hub.scan(); assert.equal(unverified.codexAccountInventory?.status, 'unavailable'); assert.deepEqual(accountRows(unverified), []);
    f.storage('file'); await f.restart(); assert.equal((await f.hub.scan()).codexAccountInventory?.status, 'unavailable');
    f.fail('none'); assert.equal((await f.hub.scan()).codexAccountInventory?.status, 'fresh');
  } finally { await f.cleanup(); }
});
