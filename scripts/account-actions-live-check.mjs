import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// Read-only native evidence for mutations performed through Relay's real UI/CLI/MCP.
const [phase, expected = 'absent'] = process.argv.slice(2);
const target = 'superpowers@openai-curated-remote';
const receipt = resolve('artifacts/account-actions-live-verification.json');
const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
const child = spawn('/opt/homebrew/bin/codex', ['app-server', '--stdio'], { detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
const pending = new Map(); let sequence = 0; let buffer = '';
const fail = error => { for (const item of pending.values()) { clearTimeout(item.timer); item.reject(error); } pending.clear(); };
child.on('error', fail); child.on('close', () => fail(new Error('Native probe closed.')));
child.stdin.on('error', fail); child.stderr.on('data', () => {});
child.stdout.on('data', chunk => {
  buffer += chunk;
  if (buffer.length > 8_000_000) return fail(new Error('Native output limit exceeded.'));
  for (;;) {
    const end = buffer.indexOf('\n'); if (end < 0) break;
    const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
    let message; try { message = JSON.parse(line); } catch { continue; }
    const item = pending.get(message.id); if (!item) continue;
    pending.delete(message.id); clearTimeout(item.timer);
    message.error ? item.reject(new Error(`Native ${item.method} failed (${message.error.code}).`)) : item.resolve(message.result);
  }
});
const call = (method, params) => new Promise((resolveResult, reject) => {
  const id = ++sequence;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Native ${method} timed out.`)); }, 45_000);
  pending.set(id, { method, resolve: resolveResult, reject, timer });
  child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
});
try {
  assert.ok(phase); assert.ok(['installed', 'absent'].includes(expected));
  await call('initialize', { clientInfo: { name: 'relay-account-actions-readonly-check', version: '0.1.0' }, capabilities: { experimentalApi: true } });
  child.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n');
  const result = await call('plugin/installed', { cwds: [] });
  assert.deepEqual(result.marketplaceLoadErrors, []);
  const installed = result.marketplaces.flatMap(market => market.plugins.filter(plugin => plugin.installed).map(plugin => ({ id: plugin.id, remotePluginId: plugin.remotePluginId || null, enabled: plugin.enabled, version: plugin.version, localVersion: plugin.localVersion || null }))).sort((a,b) => a.id.localeCompare(b.id));
  const targetRow = installed.find(plugin => plugin.id === target) || null;
  assert.equal(Boolean(targetRow), expected === 'installed');
  const configHash = createHash('sha256').update(await readFile(join(codexHome, 'config.toml'))).digest('hex');
  const cacheExists = await access(join(codexHome, 'plugins/cache/openai-curated-remote/superpowers')).then(() => true, () => false);
  let state;
  if (phase === 'baseline') {
    assert.equal(await access(receipt).then(() => true, () => false), false, 'Preserve the prior receipt.');
    assert.equal(cacheExists, false);
    state = { target, nativeWritesFromProbe: 0, baseline: { installed, configHash, cacheExists }, observations: [] };
  } else {
    state = JSON.parse(await readFile(receipt, 'utf8'));
    assert.deepEqual(installed.filter(plugin => plugin.id !== target), state.baseline.installed, 'Unrelated native installations changed.');
    if (phase === 'final') {
      assert.equal(cacheExists, false);
      // Native/desktop configuration may change concurrently. Record byte
      // inequality explicitly; never overwrite that file to manufacture equality.
      state.configurationByteEqualityVerified = configHash === state.baseline.configHash;
    }
  }
  const skills = await call('skills/list', { cwds: [homedir()], forceReload: true });
  const targetSkills = skills.data.flatMap(item => item.skills).filter(skill => skill.pluginId === target).map(skill => skill.name);
  // An account installation can precede local skill materialization. Report that
  // separately rather than treating a remote account root as local skill files.
  if (expected === 'absent') assert.deepEqual(targetSkills, []);
  const observation = { phase, expected, observedAt: new Date().toISOString(), nativeCount: installed.length, target: targetRow, targetSkills, configMatchesBaseline: configHash === state.baseline.configHash, cacheExists, unrelatedInstallationsUnchanged: true };
  state.observations.push(observation);
  await writeFile(receipt, JSON.stringify(state, null, 2) + '\n');
  console.log(JSON.stringify(observation, null, 2));
} finally {
  fail(new Error('Probe finished.'));
  try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  child.stdin.destroy(); child.stdout.destroy(); child.stderr.destroy();
}
