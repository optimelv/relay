import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AccountPluginMutationError, accountPluginDisclosure, createAccountPluginService, validateAccountPluginUndo, type AccountPluginRpc } from '../server/account-plugins.js';

function fixture(marketplaceName = 'openai-curated-remote') {
  let accountContext: string | undefined = 'a'.repeat(64);
  let storage: unknown = 'file';
  let managedStorage: unknown = null;
  const pluginId = `hello@${marketplaceName}`; let installed = false; let enabled = true; let remotePluginId = 'plugins~BackendID'; let version = '1.0.0'; let unavailable = false; let missingMarket = false; let loadError = false; let mutationError = false; let ambiguous = false; let otherChanged = false; let localVersion: string | null = null; let otherRemoteCache: string | null = null; let localCache = '1'; let onMutation: (() => void) | undefined;
  const calls: Array<{ session: number; method: string; params: Record<string, unknown> }> = []; let sessions = 0; let closes = 0;
  const metadata = { description: 'Review me', skills: [{ name: 'hello', description: 'Skill content', path: null as string | null, enabled: true, interface: { iconSmall: null as string | null, iconLarge: null as string | null, iconSmallUrl: 'https://example.com/skill.png' } }], hooks: [] as { key: string; eventName: string }[], apps: [{ id: 'app-id', name: 'My app' }], appTemplates: [{ templateId: 'template-id', name: 'Template', canonicalConnectorId: 'connector-id', materializedAppIds: [] as string[], reason: 'NO_ACTIVE_WORKSPACE' as string | null }], mcpServers: ['external-tool'], scheduledTasks: [{ key: 'daily', name: 'Daily', prompt: 'Run', schedule: {} }], interface: { privacyPolicyUrl: 'https://example.com/privacy', termsOfServiceUrl: 'https://example.com/terms', capabilities: ['read'], developerName: 'Developer', logo: null as string | null, composerIcon: null as string | null, logoDark: null as string | null, screenshots: [] as string[], logoUrl: 'https://example.com/logo.png' } };
  let requiredDisclosure = false;
  const summary = () => ({ id: pluginId, name: 'hello', remotePluginId, version, localVersion, source: { type: 'remote' }, installed: false, enabled, availability: unavailable ? 'DISABLED_BY_ADMIN' : 'AVAILABLE', installPolicy: 'AVAILABLE', authPolicy: 'ON_USE', mustShowInstallationInterstitial: requiredDisclosure, interface: metadata.interface });
  const openRpc = async (): Promise<AccountPluginRpc> => {
    const session = ++sessions;
    return { close: () => { closes++; }, async call(method, params) {
      calls.push({ session, method, params });
      if (method === 'config/read') return { config: { cli_auth_credentials_store: storage } };
      if (method === 'configRequirements/read') return { requirements: { cliAuthCredentialsStore: managedStorage } };
      if (method === 'plugin/installed') return { marketplaceLoadErrors: loadError ? [{ message: 'SECRET' }] : [], marketplaces: [{ name: 'local', path: '/fixture/local', plugins: [{ id: 'other@local', name: 'other', installed: true, enabled: true, version: otherChanged ? '2' : '1', localVersion: localCache, remotePluginId: null, source: { type: 'local' } }] }, ...missingMarket ? [] : [{ name: marketplaceName, path: null, plugins: installed ? [{ ...summary(), installed: true, remotePluginId: ambiguous ? 'plugins~different' : remotePluginId }] : [] }], { name: 'another-remote', path: null, plugins: [{ id: 'remote-other@another-remote', name: 'remote-other', installed: true, enabled: true, version: '1', localVersion: otherRemoteCache, remotePluginId: 'plugins~OtherBackend', source: { type: 'remote' } }] }] };
      if (method === 'plugin/read') return { plugin: { marketplaceName, marketplacePath: null, summary: summary(), ...metadata } };
      if (method === 'plugin/install' || method === 'plugin/uninstall') {
        if (mutationError) throw new Error('SECRET credential response');
        installed = method === 'plugin/install'; onMutation?.(); return method === 'plugin/install' ? { appsNeedingAuth: [{ id: 'app-id', name: 'My app' }] } : {};
      }
      throw new Error('Unexpected method');
    } };
  };
  const service = createAccountPluginService({ openRpc, accountContext: async () => accountContext });
  return { service, openRpc, calls, metadata, pluginId, setManagedStorage(value: unknown) { managedStorage = value; }, setStorage(value: unknown) { storage = value; }, setAccountContext(value: string | undefined) { accountContext = value; }, restart() { return createAccountPluginService({ openRpc, accountContext: async () => accountContext }); }, requireDisclosure() { requiredDisclosure = true; }, setInstalled(value: boolean) { installed = value; }, setEnabled(value: boolean) { enabled = value; }, setRemote(value: string) { remotePluginId = value; }, setVersion(value: string) { version = value; }, setUnavailable() { unavailable = true; }, setMissingMarket() { missingMarket = true; }, setLoadError() { loadError = true; }, setMutationError() { mutationError = true; }, setAmbiguous() { ambiguous = true; }, changeOther() { otherChanged = true; }, setLocalVersion(value: string | null) { localVersion = value; }, setRemoteCache(value: string | null) { otherRemoteCache = value; }, setLocalCache(value: string) { localCache = value; }, onMutation(callback: () => void) { onMutation = callback; }, get sessions() { return sessions; }, get closes() { return closes; } };
}

test('native effective non-file storage never trusts an obsolete auth.json for apply or restart undo', async () => {
  const root = await mkdtemp('/private/tmp/relay-auth-storage-'); const original = process.env.CODEX_HOME;
  process.env.CODEX_HOME = root;
  try {
    const claims = { sub: 'obsolete-user-a', 'https://api.openai.com/auth': { chatgpt_account_id: 'workspace-a' } };
    await writeFile(join(root, 'auth.json'), JSON.stringify({ tokens: { account_id: 'workspace-a', id_token: `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature` } }));
    // A user TOML cannot override the effective native/managed credential store.
    await writeFile(join(root, 'config.toml'), 'cli_auth_credentials_store = "file"\n');
    for (const mode of ['keyring', 'auto', 'ephemeral', undefined, null, 'unrecognized']) {
      const f = fixture(); const service = createAccountPluginService({ openRpc: f.openRpc });
      const pin = await service.previewInstall(f.pluginId);
      f.setStorage(mode);
      await assert.rejects(service.apply(pin), /identity cannot be confirmed/);
      assert.equal(f.calls.filter(call => /plugin\/(install|uninstall)$/.test(call.method)).length, 0);
      await assert.rejects(service.previewInstall(f.pluginId), /identity cannot be confirmed/);
      f.setStorage('file'); const applied = await service.apply(pin);
      f.setStorage(mode);
      const restarted = createAccountPluginService({ openRpc: f.openRpc });
      await assert.rejects(restarted.undo(JSON.parse(JSON.stringify({ pin, after: applied.after }))), /identity cannot be confirmed/);
      assert.equal(f.calls.filter(call => call.method === 'plugin/uninstall').length, 0);
      assert.ok(f.calls.some(call => call.method === 'config/read'));
      f.setStorage('file'); f.setManagedStorage(mode);
      if (mode !== null) await assert.rejects(restarted.undo(JSON.parse(JSON.stringify({ pin, after: applied.after }))), /identity cannot be confirmed/);
      assert.equal(f.calls.filter(call => call.method === 'plugin/uninstall').length, 0);
      assert.ok(f.calls.some(call => call.method === 'configRequirements/read'));
    }
  } finally { if (original === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = original; await rm(root, { recursive: true, force: true }); }
});

test('account preview is read-only, review includes native effects, install and undo use exact backend identity', async () => {
  const f = fixture(); const pin = await f.service.previewInstall(f.pluginId);
  assert.equal(pin.beforeState, null); assert.equal(pin.remotePluginId, 'plugins~BackendID'); assert.equal(pin.review.scheduledTasks.length, 1); assert.equal(pin.review.interface?.privacyPolicyUrl, 'https://example.com/privacy');
  assert.ok(pin.view.warnings.some(warning => warning.includes('Account connections'))); assert.ok(f.calls.every(call => call.method !== 'plugin/install'));
  const result = await f.service.apply(pin); assert.equal(result.after?.remotePluginId, pin.remotePluginId); assert.deepEqual(result.appsNeedingAuth, ['My app']);
  const install = f.calls.find(call => call.method === 'plugin/install')!;
  assert.equal(install.params.pluginName, pin.remotePluginId); assert.equal(install.params.remoteMarketplaceName, pin.marketplaceName);
  assert.notEqual(install.session, f.calls.at(-1)?.session);
  await f.service.undo({ pin, after: result.after });
  assert.deepEqual(f.calls.find(call => call.method === 'plugin/uninstall')!.params, { pluginId: pin.remotePluginId });
  assert.equal(f.closes, f.sessions);
});

test('account and root changes block reviewed writes and persisted undo before any mutation', async () => {
  for (const next of ['b'.repeat(64), undefined]) {
    const f = fixture(); const pin = await f.service.previewInstall(f.pluginId);
    f.setAccountContext(next);
    await assert.rejects(f.service.apply(pin), /identity.*changed|identity cannot be confirmed/);
    assert.equal(f.calls.filter(call => /plugin\/(install|uninstall)$/.test(call.method)).length, 0);

    const installed = fixture(); const reviewed = await installed.service.previewInstall(installed.pluginId);
    const applied = await installed.service.apply(reviewed);
    const receipt = JSON.parse(JSON.stringify({ pin: reviewed, after: applied.after }));
    installed.setAccountContext(next);
    await assert.rejects(installed.restart().undo(receipt), /identity.*changed|identity cannot be confirmed/);
    assert.equal(installed.calls.filter(call => call.method === 'plugin/uninstall').length, 0);
  }
});

test('missing identity blocks preview and legacy unbound undo receipts fail before native reads', async () => {
  const f = fixture(); f.setAccountContext(undefined);
  await assert.rejects(f.service.previewInstall(f.pluginId), /identity cannot be confirmed/);
  assert.equal(f.calls.length, 0);
  f.setAccountContext('a'.repeat(64));
  const pin = await f.service.previewInstall(f.pluginId); const applied = await f.service.apply(pin);
  const receipt = JSON.parse(JSON.stringify({ pin, after: applied.after })); delete receipt.pin.accountContext;
  const calls = f.calls.length;
  await assert.rejects(f.restart().undo(receipt), /receipt is invalid/);
  assert.equal(f.calls.length, calls);
  await f.restart().undo(JSON.parse(JSON.stringify({ pin, after: applied.after })));
  assert.equal(f.calls.filter(call => call.method === 'plugin/uninstall').length, 1);
});

test('account switching during a mutation yields unknown outcome and exactly one request', async () => {
  const f = fixture(); const pin = await f.service.previewInstall(f.pluginId);
  f.onMutation(() => f.setAccountContext('b'.repeat(64)));
  await assert.rejects(f.service.apply(pin), AccountPluginMutationError);
  assert.equal(f.calls.filter(call => /plugin\/(install|uninstall)$/.test(call.method)).length, 1);
});

test('remove preview ignores unreliable read.summary.installed and compensating undo reinstalls only exact target', async () => {
  const f = fixture('company-market'); f.setInstalled(true);
  const pin = await f.service.previewRemove(f.pluginId); assert.ok(pin.beforeState);
  const result = await f.service.apply(pin); assert.equal(result.after, null); await f.service.undo({ pin, after: null });
  assert.deepEqual(f.calls.filter(call => /plugin\/(install|uninstall)$/.test(call.method)).map(call => [call.method, call.params.pluginId || call.params.pluginName]), [['plugin/uninstall', 'plugins~BackendID'], ['plugin/install', 'plugins~BackendID']]);
});

test('changed metadata, terms, version, policy, identity and installed target block apply before any write', async () => {
  for (const change of ['metadata', 'version', 'identity', 'installed', 'policy', 'terms'] as const) {
    const f = fixture(); const pin = await f.service.previewInstall(f.pluginId);
    if (change === 'metadata') f.metadata.hooks.push({ key: 'shell', eventName: 'SessionStart' });
    if (change === 'terms') f.metadata.interface.termsOfServiceUrl = 'https://example.com/new-terms';
    if (change === 'version') f.setVersion('2.0.0');
    if (change === 'identity') f.setRemote('plugins~new');
    if (change === 'installed') f.setInstalled(true);
    if (change === 'policy') f.setUnavailable();
    await assert.rejects(f.service.apply(pin), /changed after review/);
    assert.ok(f.calls.every(call => !/plugin\/(install|uninstall)$/.test(call.method)));
  }
});

test('incomplete remote inventory and unavailable metadata fail closed without exposing raw diagnostics', async () => {
  for (const change of ['missing', 'load', 'unavailable', 'malformed'] as const) {
    const f = fixture(); if (change === 'missing') f.setMissingMarket(); if (change === 'load') f.setLoadError(); if (change === 'unavailable') f.setUnavailable(); if (change === 'malformed') f.metadata.apps[0]!.id = '';
    await assert.rejects(f.service.previewInstall(f.pluginId), error => error instanceof Error && !error.message.includes('SECRET'));
    assert.ok(f.calls.every(call => !/plugin\/(install|uninstall)$/.test(call.method)));
  }
});

test('mutation failures are explicitly unknown, sanitized and never retried', async () => {
  const f = fixture(); const pin = await f.service.previewInstall(f.pluginId); f.setMutationError();
  await assert.rejects(f.service.apply(pin), error => error instanceof AccountPluginMutationError && error.outcomeUnknown && !error.message.includes('SECRET'));
  assert.equal(f.calls.filter(call => call.method === 'plugin/install').length, 1); assert.equal(f.closes, f.sessions);
});

test('ambiguous native postmutation identity yields unknown receipt and no second write', async () => {
  const f = fixture(); const pin = await f.service.previewInstall(f.pluginId); f.setAmbiguous();
  await assert.rejects(f.service.apply(pin), AccountPluginMutationError); assert.equal(f.calls.filter(call => call.method === 'plugin/install').length, 1);
});

test('declarations changed during a native request yield unknown outcome without compensating writes', async () => {
  for (const action of ['install', 'remove'] as const) for (const change of ['hooks', 'terms', 'required-disclosure'] as const) {
    const f = fixture(); f.setInstalled(action === 'remove');
    const pin = action === 'install' ? await f.service.previewInstall(f.pluginId) : await f.service.previewRemove(f.pluginId);
    f.onMutation(() => {
      if (change === 'hooks') f.metadata.hooks.push({ key: 'command', eventName: 'SessionStart' });
      if (change === 'terms') f.metadata.interface.termsOfServiceUrl = 'https://example.com/new-terms';
      if (change === 'required-disclosure') f.requireDisclosure();
    });
    await assert.rejects(f.service.apply(pin), error => error instanceof AccountPluginMutationError && error.outcomeUnknown);
    assert.equal(f.calls.filter(call => /plugin\/(install|uninstall)$/.test(call.method)).length, 1);
  }
});

test('required native disclosures retain safe document URLs but block install and removal compensation', async () => {
  for (const action of ['install', 'remove'] as const) for (const invalid of [undefined, '', 'http://example.com/terms', 'javascript:alert(1)', 'https://user:password@example.com/terms', `https://example.com/${'x'.repeat(2048)}`]) {
    const f = fixture(); f.requireDisclosure(); f.setInstalled(action === 'remove');
    if (invalid !== undefined) f.metadata.interface.termsOfServiceUrl = invalid;
    const pin = action === 'install' ? await f.service.previewInstall(f.pluginId) : await f.service.previewRemove(f.pluginId);
    assert.equal(pin.view.canApply, false);
    const disclosure = accountPluginDisclosure(pin.review);
    assert.equal(disclosure.privacyPolicyUrl, 'https://example.com/privacy');
    assert.equal(disclosure.termsOfServiceUrl, invalid === undefined ? 'https://example.com/terms' : undefined);
    assert.equal(disclosure.requiresInstallationDisclosure, true);
    assert.ok(pin.view.warnings.some(warning => warning.includes(invalid === undefined ? 'native installation disclosure' : 'documents are unavailable')));
    await assert.rejects(f.service.apply(pin), /disclosure/);
    assert.ok(f.calls.every(call => !/plugin\/(install|uninstall)$/.test(call.method)));
  }
});

test('disabled removals, unavailable policies and duplicate installs are blocked during preview', async () => {
  const f = fixture(); f.setInstalled(true); f.setEnabled(false);
  await assert.rejects(f.service.previewRemove(f.pluginId), /cannot restore/); await assert.rejects(f.service.previewInstall(f.pluginId), /already installed/);
  const unavailable = fixture(); unavailable.setUnavailable(); await assert.rejects(unavailable.service.previewInstall(unavailable.pluginId), /policy/);
});

test('undo blocks changed version, identity, metadata or user-disabled target and preserves other plugins', async () => {
  for (const change of ['version', 'identity', 'metadata', 'disabled', 'removed'] as const) {
    const f = fixture(); const pin = await f.service.previewInstall(f.pluginId); const result = await f.service.apply(pin);
    if (change === 'version') f.setVersion('2.0.0'); if (change === 'identity') f.setRemote('plugins~new'); if (change === 'metadata') f.metadata.mcpServers.push('new'); if (change === 'disabled') f.setEnabled(false); if (change === 'removed') f.setInstalled(false);
    await assert.rejects(f.service.undo({ pin, after: result.after }), /changed after review/);
    assert.equal(f.calls.filter(call => call.method === 'plugin/uninstall').length, 0);
  }
  const f = fixture(); const pin = await f.service.previewInstall(f.pluginId); const result = await f.service.apply(pin); f.changeOther();
  await f.service.undo({ pin, after: result.after });
  assert.equal(f.calls.filter(call => call.method === 'plugin/uninstall').length, 1);
});

test('removal undo blocks reinstall when current catalogue version changed', async () => {
  const f = fixture(); f.setInstalled(true); const pin = await f.service.previewRemove(f.pluginId); await f.service.apply(pin); f.setVersion('2.0.0');
  await assert.rejects(f.service.undo({ pin, after: null }), /changed after review/); assert.equal(f.calls.filter(call => call.method === 'plugin/install').length, 0);
});


test('materialized local assets, skill bindings, template authorization and remote cache do not block undo', async () => {
  const f = fixture(); const pin = await f.service.previewInstall(f.pluginId);
  f.onMutation(() => {
    Object.assign(f.metadata.interface, { logo: '/cache/logo.png', composerIcon: '/cache/icon.png', logoDark: '/cache/dark.png', screenshots: ['/cache/screen.png'] });
    Object.assign(f.metadata.skills[0]!, { path: '/cache/skills/hello/SKILL.md', enabled: false });
    Object.assign(f.metadata.skills[0]!.interface, { iconSmall: '/cache/small.png', iconLarge: '/cache/large.png' });
    Object.assign(f.metadata.appTemplates[0]!, { materializedAppIds: ['authorized-app'], reason: null });
    f.setLocalVersion('1.0.0'); f.setRemoteCache('1');
  });
  const result = await f.service.apply(pin);
  assert.equal(result.after?.localVersion, '1.0.0');
  f.setLocalVersion('refreshed-cache'); f.setRemoteCache('refreshed-cache');
  await f.service.undo({ pin, after: result.after });
  assert.equal(f.calls.filter(call => call.method === 'plugin/uninstall').length, 1);
});

test('removal undo restores authoritative account state despite a different materialization cache version', async () => {
  const f = fixture(); f.setInstalled(true); f.setLocalVersion('old-cache');
  const pin = await f.service.previewRemove(f.pluginId); await f.service.apply(pin);
  f.onMutation(() => f.setLocalVersion('new-cache'));
  await f.service.undo({ pin, after: null });
  assert.equal(f.calls.filter(call => call.method === 'plugin/install').length, 1);
});

test('declared capabilities, remote URLs, skill descriptions and template identities remain pinned', async () => {
  for (const field of ['capabilities', 'developer', 'remoteLogo', 'skill', 'skillIcon', 'template', 'app'] as const) {
    const f = fixture(); const pin = await f.service.previewInstall(f.pluginId); const result = await f.service.apply(pin);
    if (field === 'capabilities') f.metadata.interface.capabilities.push('write');
    if (field === 'developer') f.metadata.interface.developerName = 'Other';
    if (field === 'remoteLogo') f.metadata.interface.logoUrl = 'https://example.com/changed.png';
    if (field === 'skill') f.metadata.skills[0]!.description = 'Changed instructions';
    if (field === 'skillIcon') f.metadata.skills[0]!.interface.iconSmallUrl = 'https://example.com/changed.png';
    if (field === 'template') f.metadata.appTemplates[0]!.canonicalConnectorId = 'other-connector';
    if (field === 'app') f.metadata.apps[0]!.id = 'other-app';
    await assert.rejects(f.service.undo({ pin, after: result.after }), /changed after review|receipt is invalid/);
    assert.equal(f.calls.filter(call => call.method === 'plugin/uninstall').length, 0);
  }
});

test('configured local plugin cache version changes during mutation remain a protected side effect', async () => {
  const f = fixture(); const pin = await f.service.previewInstall(f.pluginId);
  f.onMutation(() => f.setLocalCache('2'));
  await assert.rejects(f.service.apply(pin), AccountPluginMutationError);
});

test('corrupt persisted undo actions, target identities, states and fingerprints are rejected without native reads', async () => {
  const f = fixture(); const pin = await f.service.previewInstall(f.pluginId); const result = await f.service.apply(pin);
  const receipt = { pin, after: result.after }; validateAccountPluginUndo(receipt);
  for (const corrupt of [
    (record: typeof receipt) => { (record.pin as { action: string }).action = 'instal'; },
    (record: typeof receipt) => { record.pin.name = 'other'; },
    (record: typeof receipt) => { record.pin.marketplaceName = 'other'; },
    (record: typeof receipt) => { record.pin.remotePluginId = 'plugins~Other'; },
    (record: typeof receipt) => { record.pin.beforeState = record.after; },
    (record: typeof receipt) => { record.after!.pluginId = 'other@openai-curated-remote'; },
    (record: typeof receipt) => { record.after!.version = '2'; },
    (record: typeof receipt) => { record.after!.enabled = false; },
    (record: typeof receipt) => { record.pin.reviewFingerprint = 'invalid'; },
  ]) {
    const record = structuredClone(receipt); corrupt(record); const beforeCalls = f.calls.length;
    assert.throws(() => validateAccountPluginUndo(record), /receipt is invalid/);
    await assert.rejects(f.service.undo(record), /receipt is invalid/);
    assert.equal(f.calls.length, beforeCalls);
  }
  const corruptPin = structuredClone(pin); (corruptPin as { action: string }).action = 'instal';
  const beforeCalls = f.calls.length; await assert.rejects(f.service.apply(corruptPin), /receipt is invalid/); assert.equal(f.calls.length, beforeCalls);
});
