import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve, join } from 'node:path';
import { promisify } from 'node:util';
import type { Snapshot } from '../src/shared/types.js';
import { newerVersion, parseAgentVersion } from '../server/agent-updates.js';

const run = promisify(execFile);
const proofPath = resolve('artifacts/real-codex-update.json');
const cli = resolve('release/Relay-darwin-arm64/Relay.app/Contents/Resources/app.asar.unpacked/.electron/cli.cjs');
const call = async (tool: string) => JSON.parse((await run(process.execPath, [cli, tool, '{}'], { timeout: 90_000, maxBuffer: 16_000_000 })).stdout) as Snapshot;
const snapshot = await call('library_list');
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const files = await Promise.all(snapshot.packages.flatMap(pack => pack.installations).filter(item => item.path.endsWith('/SKILL.md')).map(async item => ({ path: item.path, hash: hash(await readFile(item.path)), managed: item.scope === 'managed' || item.path.includes('/.system/') })));
const version = parseAgentVersion((await run('/opt/homebrew/bin/codex', ['--version'], { timeout: 20_000 })).stdout);
assert.ok(version);
const settings = await Promise.all([join(homedir(), '.codex/config.toml'), join(homedir(), '.claude/settings.json')].map(async path => ({ path, hash: hash(await readFile(path)) })));
if (process.argv[2] === '--before') {
  const updates = await call('agent_updates_check');
  const update = updates.agents.find(agent => agent.id === 'codex')?.update;
  assert.ok(update?.available && update.latestVersion && !update.disabledReason);
  await writeFile(proofPath, JSON.stringify({ before: { at: new Date().toISOString(), version, expectedVersion: update.latestVersion, files, settings, skillAutoUpdates: updates.automaticUpdates }, appliedBy: 'Relay browser review/apply' }, null, 2) + '\n');
  console.log(JSON.stringify({ phase: 'before', version, expectedVersion: update.latestVersion, skillFiles: files.length }));
} else {
  assert.equal(process.argv[2], '--after');
  const proof = JSON.parse(await readFile(proofPath, 'utf8'));
  assert.ok(newerVersion(version, proof.before.version));
  assert.equal(version, proof.before.expectedVersion);
  assert.equal(parseAgentVersion(snapshot.agents.find(agent => agent.id === 'codex')?.version || ''), version);
  const changes = proof.before.files.filter((file: { path: string; hash: string }) => !files.some(current => current.path === file.path && current.hash === file.hash));
  assert.ok(changes.every((file: { managed: boolean }) => file.managed), 'An existing user/plugin skill changed during the CLI update.');
  assert.deepEqual(settings, proof.before.settings);
  const update = (await call('agent_updates_check')).agents.find(agent => agent.id === 'codex')?.update;
  assert.equal(update?.currentVersion, version); assert.equal(update?.available, false);
  proof.after = { at: new Date().toISOString(), version, displayedVersion: version, updateAvailable: false, nativeSettingsUnchanged: true, unchangedSkillFiles: proof.before.files.length - changes.length, managedChanges: changes, skillAutoUpdates: snapshot.automaticUpdates };
  proof.passed = true;
  await writeFile(proofPath, JSON.stringify(proof, null, 2) + '\n');
  console.log(JSON.stringify({ phase: 'after', version, updateAvailable: false, settingsUnchanged: true, managedSkillChanges: changes.length }));
}
