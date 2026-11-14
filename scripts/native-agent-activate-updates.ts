import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createAgentsAdapter } from '../server/agents.js';
import { fingerprint } from '../server/files.js';
import type { Installation, Snapshot } from '../src/shared/types.js';

// Explicit activation only; no policy changes, model turns or native skill writes.
assert.equal(process.argv[2], '--activate', 'Run only after the new package has completed: --activate');
assert.equal(process.platform, 'darwin');
const run = promisify(execFile);
const root = resolve('.');
const personal = homedir();
const data = join(personal, 'Library/Application Support/Relay');
const appRoot = join(root, 'release/Relay-darwin-arm64/Relay.app/Contents');
const binary = join(appRoot, 'MacOS/Relay');
const cli = join(appRoot, 'Resources/app.asar.unpacked/.electron/cli.cjs');
const mcp = join(appRoot, 'Resources/app.asar.unpacked/.electron/mcp.cjs');
const env = { ...process.env };
for (const key of ['RELAY_DATA_DIR', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'XDG_STATE_HOME', 'ELECTRON_RUN_AS_NODE', 'RELAY_DEV_URL']) delete env[key];
for (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'XDG_STATE_HOME']) delete process.env[key];
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const output = join(root, 'artifacts/native-cli-update-activation.json');
const proof: Record<string, unknown> = { startedAt: new Date().toISOString(), packagedBinary: binary, policyChangedByTest: false, modelRequests: 0, passed: false };
const call = async (): Promise<Snapshot> => JSON.parse((await run(process.execPath, [cli, 'library_list', '{}'], { env, cwd: root, timeout: 90_000, maxBuffer: 16 * 1024 * 1024 })).stdout);
const contracts = (items: Installation[]) => items.map(({ id, path, agent, scope, pluginId, mode, enabled }) => ({ id, path, agent, scope, pluginId, mode, enabled })).sort((a, b) => a.id.localeCompare(b.id));
const socketPID = async () => {
  const pids = [...new Set((await run('lsof', ['-nP', '-t', join(data, 'relay.sock')])).stdout.trim().split(/\s+/))];
  assert.equal(pids.length, 1, 'Personal socket ownership is ambiguous; no process was stopped.');
  assert.match(pids[0], /^\d+$/);
  return Number(pids[0]);
};
const validatePID = async (pid: number) => {
  const owner = Number((await run('ps', ['-p', String(pid), '-o', 'uid='])).stdout.trim());
  const command = (await run('ps', ['-p', String(pid), '-o', 'command='])).stdout.trim();
  assert.equal(owner, process.getuid!());
  assert.equal(command, `${binary} --relay-headless`, 'Unexpected daemon arguments; no process was stopped.');
  return { pid, owner, command };
};
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false; throw error; } };
const pause = (ms: number) => new Promise(resolveWait => setTimeout(resolveWait, ms));
let client: Client | undefined;
try {
  const oldPID = await socketPID();
  proof.previousDaemon = await validatePID(oldPID);
  const before = await call();
  const backup = await mkdtemp('/private/tmp/relay-auto-update-activation-backup-');
  const savedFiles = [];
  for (const name of ['library.json', 'package-identity-cache.json']) {
    const bytes = await readFile(join(data, name));
    await writeFile(join(backup, name), bytes, { mode: 0o600 });
    savedFiles.push({ name, bytes: bytes.length, sha256: sha(bytes) });
  }
  proof.backup = { path: backup, files: savedFiles };
  const metadataBefore = JSON.parse(await readFile(join(backup, 'library.json'), 'utf8'));
  const recordsBefore = metadataBefore.records;
  const adapters = createAgentsAdapter({ home: personal, codexCommand: '/opt/homebrew/bin/codex', claudeCommand: '/opt/homebrew/bin/claude' });
  const inventory = async () => {
    const all = new Map<string, Installation>();
    for (const path of [undefined, ...metadataBefore.projects.map((project: { path: string }) => project.path)]) {
      for (const item of (await adapters.inventory(path)).installations) all.set(item.id, item);
    }
    return [...all.values()];
  };
  const nativeBefore = await inventory();
  const nativeContract = contracts(nativeBefore);
  const skillHashes: Array<{ path: string; sha256: string }> = [];
  const payloadHashes: Array<{ path: string; fingerprint: string }> = [];
  for (const path of new Set(nativeBefore.filter(item => item.path.endsWith('/SKILL.md')).map(item => item.path))) {
    skillHashes.push({ path, sha256: sha(await readFile(path)) });
    payloadHashes.push({ path: join(path, '..'), fingerprint: await fingerprint(join(path, '..')) });
  }
  const settings = [];
  for (const path of [join(personal, '.codex/config.toml'), join(personal, '.claude/settings.json')]) {
    const bytes = await readFile(path).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
    settings.push({ path, sha256: bytes ? sha(bytes) : 'absent' });
  }
  proof.nativeBaseline = { installations: nativeContract, skillHashes, payloadHashes, settings, sourceRecordsCount: Object.keys(recordsBefore).length, sourceRecordsSHA256: sha(JSON.stringify(recordsBefore)) };
  // Revalidate the same current socket owner immediately before signaling it.
  assert.equal(await socketPID(), oldPID);
  await validatePID(oldPID);
  process.kill(oldPID, 'SIGTERM');
  const deadline = Date.now() + 45_000;
  while (alive(oldPID) && Date.now() < deadline) await pause(100);
  let forcedStop = false;
  if (alive(oldPID)) {
    await validatePID(oldPID);
    process.kill(oldPID, 'SIGKILL'); forcedStop = true;
    const killDeadline = Date.now() + 5000;
    while (alive(oldPID) && Date.now() < killDeadline) await pause(100);
  }
  assert.equal(alive(oldPID), false, 'Owned old daemon did not exit; activation stopped.');
  proof.shutdown = { oldPID, signal: 'SIGTERM', forcedStop, actualExitVerified: true };
  const started = Date.now();
  const after = await call();
  const newPID = await socketPID();
  assert.notEqual(newPID, oldPID);
  proof.currentDaemon = await validatePID(newPID);
  proof.restartElapsedMs = Date.now() - started;
  assert.equal(after.automaticUpdates?.mode, 'off');
  assert.deepEqual(after.automaticUpdates?.overrides, {});
  assert.deepEqual(contracts(after.packages.flatMap(pack => pack.installations)), contracts(before.packages.flatMap(pack => pack.installations)), 'Personal installation contracts changed.');
  assert.deepEqual(contracts(await inventory()), nativeContract, 'Native installation contracts changed.');
  for (const item of skillHashes) assert.equal(sha(await readFile(item.path)), item.sha256, `Native skill changed: ${item.path}`);
  for (const item of payloadHashes) assert.equal(await fingerprint(item.path), item.fingerprint, `Native payload changed: ${item.path}`);
  for (const item of settings) {
    const bytes = await readFile(item.path).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
    assert.equal(bytes ? sha(bytes) : 'absent', item.sha256, 'Native settings changed.');
  }
  assert.deepEqual(JSON.parse(await readFile(join(data, 'library.json'), 'utf8')).records, recordsBefore, 'Tracked source records changed.');
  client = new Client({ name: 'relay-update-activation-verification', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [mcp], env: Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === 'string')), stderr: 'pipe' });
  await client.connect(transport);
  const tools = await client.listTools();
  assert.ok(tools.tools.some(tool => tool.name === 'descriptions_configure'));
  const updateRun = tools.tools.find(tool => tool.name === 'updates_run');
  assert.ok(tools.tools.some(tool => tool.name === 'updates_configure'));
  assert.ok(tools.tools.some(tool => tool.name === 'agent_updates_check'));
  assert.ok(tools.tools.some(tool => tool.name === 'agent_update_preview'));
  assert.equal(updateRun?.annotations?.destructiveHint, true);
  assert.equal(updateRun?.annotations?.openWorldHint, true);
  proof.mcp = { path: mcp, toolCount: tools.tools.length, names: tools.tools.map(tool => tool.name), updatesRunDestructive: true, updatesRunOpenWorld: true };
  await client.close(); client = undefined;
  const cpuSamples = [];
  for (let pass = 0; pass < 3; pass++) {
    await pause(3000);
    cpuSamples.push(Number((await run('ps', ['-p', String(newPID), '-o', '%cpu='])).stdout.trim()));
  }
  assert.ok(cpuSamples.at(-1)! < 20, 'The activated service is still busy; inspect CPU before reporting success.');
  const final = await call();
  assert.equal(final.automaticUpdates?.mode, 'off'); assert.deepEqual(final.automaticUpdates?.overrides, {});
  assert.deepEqual(JSON.parse(await readFile(join(data, 'library.json'), 'utf8')).records, recordsBefore);
  proof.checks = { globalPolicy: 'off', overridesEmpty: true, nativeContractsUnchanged: true, nativeSkillsUnchanged: skillHashes.length, nativePayloadsUnchanged: payloadHashes.length, nativeSettingsUnchanged: true, sourceRecordsUnchanged: true, idleCPUPercent: cpuSamples, personalPackages: final.packages.length };
  proof.passed = true;
} catch (error) { proof.error = error instanceof Error ? error.message : String(error); process.exitCode = 1; }
finally {
  await client?.close();
  proof.completedAt = new Date().toISOString();
  await mkdir(join(root, 'artifacts'), { recursive: true });
  await writeFile(output, JSON.stringify(proof, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify({ passed: proof.passed, oldDaemon: proof.previousDaemon, newDaemon: proof.currentDaemon, shutdown: proof.shutdown, checks: proof.checks, backup: proof.backup, error: proof.error }));
}
