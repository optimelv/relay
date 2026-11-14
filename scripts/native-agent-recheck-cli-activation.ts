import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { createAgentsAdapter } from '../server/agents.js';
import { callRelay } from '../server/client.js';
import { fingerprint } from '../server/files.js';
import type { Installation, Snapshot } from '../src/shared/types.js';

// Read-only replay; autoStart:false prevents a stopped service from being restarted by this check.
const output = resolve('artifacts/native-cli-update-activation.json');
const proof = JSON.parse(await readFile(output, 'utf8'));
const baseline = proof.nativeBaseline;
proof.startupCheck ||= { passed: proof.passed, error: proof.error, completedAt: proof.completedAt };
const settled: Record<string, unknown> = { startedAt: new Date().toISOString(), modelRequests: 0, restartedDaemon: false, upgradedAgentPrograms: false, nativeWrites: false, passed: false };
const run = promisify(execFile);
const personal = homedir();
const data = join(personal, 'Library/Application Support/Relay');
const expectedPID = proof.currentDaemon.pid;
const expectedCommand = `${proof.packagedBinary} --relay-headless`;
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'XDG_STATE_HOME']) delete process.env[key];
const contracts = (items: Installation[]) => items.map(({ id, path, agent, scope, pluginId, mode, enabled }) => ({ id, path, agent, scope, pluginId, mode, enabled })).sort((a, b) => a.id.localeCompare(b.id));
async function daemon() {
  const pids = [...new Set((await run('lsof', ['-nP', '-t', join(data, 'relay.sock')])).stdout.trim().split(/\s+/))];
  assert.deepEqual(pids, [String(expectedPID)], 'Personal socket owner changed.');
  const owner = Number((await run('ps', ['-p', String(expectedPID), '-o', 'uid='])).stdout.trim());
  const command = (await run('ps', ['-p', String(expectedPID), '-o', 'command='])).stdout.trim();
  assert.equal(owner, process.getuid!());
  assert.equal(command, expectedCommand, 'Packaged daemon command changed.');
  return { pid: expectedPID, owner, command };
}
try {
  settled.daemon = await daemon();
  const adapter = createAgentsAdapter({ home: personal, codexCommand: '/opt/homebrew/bin/codex', claudeCommand: '/opt/homebrew/bin/claude' });
  const metadata = JSON.parse(await readFile(join(data, 'library.json'), 'utf8'));
  const savedMetadata = JSON.parse(await readFile(join(proof.backup.path, 'library.json'), 'utf8'));
  assert.deepEqual(metadata.projects, savedMetadata.projects, 'Registered contexts changed since activation.');
  const all = new Map<string, Installation>();
  for (const context of [undefined, ...savedMetadata.projects.map((project: { path: string }) => project.path)]) {
    for (const item of (await adapter.inventory(context)).installations) all.set(item.id, item);
  }
  assert.equal(sha(JSON.stringify(contracts([...all.values()]))), sha(JSON.stringify(baseline.installations)), 'Native installation contracts changed.');
  for (const item of baseline.skillHashes) assert.equal(sha(await readFile(item.path)), item.sha256, `Native skill changed: ${item.path}`);
  for (const item of baseline.payloadHashes) assert.equal(await fingerprint(item.path), item.fingerprint, `Native payload changed: ${item.path}`);
  for (const item of baseline.settings) {
    const bytes = await readFile(item.path).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
    assert.equal(bytes ? sha(bytes) : 'absent', item.sha256, `Native settings changed: ${item.path}`);
  }
  assert.deepEqual(metadata.records, savedMetadata.records, 'Tracked source records changed.');
  assert.equal(sha(JSON.stringify(metadata.records)), baseline.sourceRecordsSHA256);
  assert.equal(Object.keys(metadata.records).length, baseline.sourceRecordsCount);
  const snapshot = await callRelay({ tool: 'library_list', input: {} }, { dataDir: data, autoStart: false }) as Snapshot;
  assert.equal(snapshot.automaticUpdates?.mode, 'off');
  assert.deepEqual(snapshot.automaticUpdates?.overrides, {});
  const cpuSamples: Array<{ at: string; percent: number; processAge: string }> = [];
  for (let pass = 0; pass < 3; pass++) {
    await new Promise(resolveWait => setTimeout(resolveWait, 3000));
    await daemon();
    const percent = Number((await run('ps', ['-p', String(expectedPID), '-o', '%cpu='])).stdout.trim());
    const processAge = (await run('ps', ['-p', String(expectedPID), '-o', 'etime='])).stdout.trim();
    assert.ok(Number.isFinite(percent) && percent < 20, `Settled service CPU is ${percent}%; activation remains failed.`);
    cpuSamples.push({ at: new Date().toISOString(), percent, processAge });
  }
  const finalMetadata = JSON.parse(await readFile(join(data, 'library.json'), 'utf8'));
  assert.equal(finalMetadata.automaticUpdates.mode, 'off');
  assert.deepEqual(finalMetadata.automaticUpdates.overrides, {});
  assert.deepEqual(finalMetadata.records, savedMetadata.records);
  settled.checks = { contextsChecked: savedMetadata.projects.length + 1, nativeContractsUnchanged: all.size, nativeSkillHashesUnchanged: baseline.skillHashes.length, nativePayloadFingerprintsUnchanged: baseline.payloadHashes.length, nativeSettingsUnchanged: baseline.settings.length, sourceRecordsUnchanged: baseline.sourceRecordsCount, globalPolicy: 'off', overridesEmpty: true, cpuSamples, personalPackages: snapshot.packages.length };
  settled.passed = true;
  proof.passed = true;
  delete proof.error;
} catch (error) {
  settled.error = error instanceof Error ? error.message : String(error);
  proof.passed = false;
  proof.error = settled.error;
  process.exitCode = 1;
} finally {
  settled.completedAt = new Date().toISOString();
  proof.settledVerification = settled;
  await writeFile(output, JSON.stringify(proof, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify({ passed: proof.passed, startupCheck: proof.startupCheck, settledVerification: settled }));
}
