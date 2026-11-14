import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// Explicit external native install test. Relay is only observed through its persisted watcher state.
const phase = process.argv[2];
assert.ok(['prepare', 'install', 'observe', 'remove'].includes(phase), 'Use prepare, install, observe, or remove.');
const target = 'superpowers@openai-curated-remote';
const artifact = resolve('artifacts/account-plugin-test-superpowers.json');
const dataDir = process.env.RELAY_DATA_DIR || join(homedir(), 'Library', 'Application Support', 'Relay');
const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
const cacheRoot = join(codexHome, 'plugins', 'cache', 'openai-curated-remote', 'superpowers');
const packageId = createHash('sha256').update(`plugin:codex:${target}`).digest('hex').slice(0, 24);
const exists = path => access(path).then(() => true, () => false);
const configHash = async () => createHash('sha256').update(await readFile(join(codexHome, 'config.toml'))).digest('hex');
const save = state => writeFile(artifact, JSON.stringify(state, null, 2) + '\n');
async function openNative() {
  const child = spawn(process.env.RELAY_CODEX_COMMAND || '/opt/homebrew/bin/codex', ['app-server', '--stdio'], { detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let sequence = 0; let buffer = ''; const pending = new Map();
  const rejectPending = error => { for (const item of pending.values()) { clearTimeout(item.timer); item.reject(error); } pending.clear(); };
  child.on('error', rejectPending); child.on('close', () => rejectPending(new Error('Native app-server closed.')));
  child.stderr.on('data', () => {}); child.stdin.on('error', rejectPending);
  child.stdout.on('data', chunk => {
    buffer += chunk; if (buffer.length > 8_000_000) return rejectPending(new Error('Native output limit exceeded.'));
    for (;;) {
      const newline = buffer.indexOf('\n'); if (newline < 0) break;
      const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
      let message; try { message = JSON.parse(line); } catch { continue; }
      const item = pending.get(message.id); if (!item) continue;
      clearTimeout(item.timer); pending.delete(message.id);
      // Native diagnostics may contain response bodies; never persist or print them.
      message.error ? item.reject(new Error(`Native ${item.method} failed (${message.error.code}).`)) : item.resolve(message.result);
    }
  });
  const request = (method, params) => new Promise((resolveResult, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Native ${method} timed out.`)); }, 45_000);
    pending.set(id, { method, resolve: resolveResult, reject, timer });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  const close = () => { rejectPending(new Error('Probe closed.')); try { process.kill(-child.pid, 'SIGTERM'); } catch {} };
  try {
    await request('initialize', { clientInfo: { name: 'relay-account-plugin-smoke', version: '0.1.0' }, capabilities: { experimentalApi: true } });
    child.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n');
    return { call: request, close };
  } catch (error) { close(); throw error; }
}
let native; let lastInstalledRows = [];
const call = (method, params) => native.call(method, params);
// A fresh process avoids stale installed-state cache after account mutations.
const restartNative = async () => { native?.close(); native = await openNative(); };
const installed = async () => {
  const result = await call('plugin/installed', { cwds: [] });
  assert.deepEqual(result.marketplaceLoadErrors, [], 'Native inventory must be complete before mutation.');
  lastInstalledRows = result.marketplaces.flatMap(market => market.plugins.filter(plugin => plugin.installed));
  return lastInstalledRows.map(plugin => ({ id: plugin.id, enabled: plugin.enabled, version: plugin.version, localVersion: plugin.localVersion })).sort((a, b) => a.id.localeCompare(b.id));
};
const safeDetail = async () => {
  const { plugin } = await call('plugin/read', { remoteMarketplaceName: 'openai-curated-remote', pluginName: 'superpowers' });
  assert.equal(plugin.summary.id, target); assert.equal(plugin.summary.source.type, 'remote');
  assert.ok(typeof plugin.summary.remotePluginId === 'string' && plugin.summary.remotePluginId.length > 0);
  assert.equal(plugin.summary.availability, 'AVAILABLE'); assert.equal(plugin.hooks.length, 0);
  assert.equal(plugin.apps.length, 0); assert.equal(plugin.mcpServers.length, 0); assert.equal(plugin.scheduledTasks?.length || 0, 0);
  return { id: target, remotePluginId: plugin.summary.remotePluginId, developer: plugin.summary.interface?.developerName, website: plugin.summary.interface?.websiteUrl, skills: plugin.skills.map(skill => ({ name: skill.name, path: skill.path })), hooks: 0, apps: 0, mcpServers: 0, scheduledTasks: 0 };
};
const targetSkills = async () => {
  const result = await call('skills/list', { cwds: [homedir()], forceReload: true });
  return result.data.flatMap(item => item.skills).filter(skill => skill.pluginId === target).map(skill => ({ name: skill.name, path: skill.path, pluginId: skill.pluginId }));
};
const waitForRelay = async () => {
  const deadline = Date.now() + 90_000;
  for (;;) {
    const metadata = JSON.parse(await readFile(join(dataDir, 'library.json'), 'utf8'));
    const observed = Object.values(metadata.packageMembership || {}).includes(packageId);
    if (observed) return new Date().toISOString();
    assert.ok(Date.now() < deadline, 'Relay watcher did not observe target installation within 90 seconds.');
    await new Promise(resolveResult => setTimeout(resolveResult, 250));
  }
};
const observeInstall = async state => {
  state.afterInstall = await installed();
  const actual = lastInstalledRows.find(plugin => plugin.remotePluginId === state.detail.remotePluginId);
  assert.ok(actual, 'Fresh native inventory must confirm the exact backend plugin identity.');
  assert.equal(actual.id, target); state.nativeTargetIdentity = { id: actual.id, remotePluginId: actual.remotePluginId };
  assert.deepEqual(state.afterInstall.filter(plugin => plugin.id !== target), state.before);
  state.nativeAccountWrites = 1; state.phase = 'installed'; state.installedConfirmedAt = new Date().toISOString();
  state.afterInstallCacheExists = await exists(cacheRoot); await save(state);
  state.relayObservedInstallationBeforeLibraryReadAt = await waitForRelay(); await save(state);
  state.nativeTargetSkills = await targetSkills(); await save(state);
};
try {
  await restartNative();
  if (phase === 'prepare') {
    assert.equal(await exists(artifact), false, 'Preserve the durable prior test receipt; remove/archive it deliberately before another run.');
    const before = await installed(); assert.ok(!before.some(plugin => plugin.id === target), 'Never test-remove a pre-existing account plugin.');
    assert.equal(await exists(cacheRoot), false, 'Preserve a pre-existing target cache.');
    const detail = await safeDetail();
    await save({ target, packageId, dataDir, phase: 'prepared', preparedAt: new Date().toISOString(), before, beforeConfigHash: await configHash(), beforeCacheExists: false, detail, license: { name: 'MIT', source: 'https://github.com/obra/superpowers/blob/main/LICENSE' }, paidModelRequests: 0, nativeAccountWrites: 0 });
  } else {
    const state = JSON.parse(await readFile(artifact, 'utf8'));
    assert.equal(state.target, target); assert.equal(state.dataDir, dataDir);
    assert.ok(!state.before.some(plugin => plugin.id === target));
    if (phase === 'install') {
      assert.ok(['prepared', 'install-requested'].includes(state.phase)); assert.equal(await exists(cacheRoot), false);
      const current = await installed(); assert.deepEqual(current, state.before, 'Account plugins changed since preparation.');
      const relayBefore = JSON.parse(await readFile(join(dataDir, 'library.json'), 'utf8'));
      assert.equal(Object.values(relayBefore.packageMembership || {}).includes(packageId), false, 'A stale membership cannot prove new automatic discovery.');
      state.detail = await safeDetail();
      state.phase = 'install-requested'; state.installRequestedAt = new Date().toISOString(); await save(state);
      // Remote requests use the backend ID even though the field is named pluginName.
      const result = await call('plugin/install', { remoteMarketplaceName: 'openai-curated-remote', pluginName: state.detail.remotePluginId, installAttemptId: randomUUID() });
      assert.equal(result.appsNeedingAuth.length, 0);
      state.nativeAccountWrites++; state.phase = 'install-succeeded'; state.installSucceededAt = new Date().toISOString(); await save(state);
      await restartNative();
      await observeInstall(state);
    } else if (phase === 'observe') {
      assert.ok(['install-requested', 'install-succeeded', 'installed'].includes(state.phase));
      await observeInstall(state);
    } else {
      assert.ok(['install-requested', 'install-succeeded', 'installed', 'remove-requested', 'remove-succeeded'].includes(state.phase), 'Only this test-created target can be removed.');
      const current = await installed();
      if (current.some(plugin => plugin.id === target)) {
        state.phase = 'remove-requested'; state.removeRequestedAt = new Date().toISOString(); await save(state);
        await call('plugin/uninstall', { pluginId: state.detail.remotePluginId }); state.nativeAccountWrites++;
        state.phase = 'remove-succeeded'; await save(state); await restartNative();
      }
      state.afterRemove = await installed(); assert.deepEqual(state.afterRemove, state.before, 'Native installed account state must return to the exact prior set.');
      state.nativeTargetSkillsAfterRemove = await targetSkills(); assert.deepEqual(state.nativeTargetSkillsAfterRemove, []);
      state.afterRemoveCacheExists = await exists(cacheRoot); assert.equal(state.afterRemoveCacheExists, false);
      state.afterRemoveConfigHash = await configHash(); state.configBytesRestored = state.afterRemoveConfigHash === state.beforeConfigHash;
      // Membership persists for collection recovery; live UI must prove disappearance.
      state.relayRemovalRequiresUIObservation = true; state.phase = 'removed'; state.removedAt = new Date().toISOString(); await save(state);
    }
  }
  console.log(JSON.stringify({ phase, target, artifact, completed: true }));
} finally {
  native?.close();
}
