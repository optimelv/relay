import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgentsAdapter } from '../server/agents.js';
import { createHub } from '../server/hub.js';
import { watchNativeSkills } from '../server/native-watch.js';
import type { Installation, Snapshot } from '../src/shared/types.js';

// Local native discovery only: no model turn, account credentials, Relay install action or per-step scan.
assert.equal(process.platform, 'darwin', 'This proof requires the installed macOS native CLIs.');
const output = resolve(process.argv.find(arg => arg.endsWith('.json')) || 'artifacts/watcher-recovery-2026-10-24/external-watch-smoke.json');
const originalWatch = fs.watch;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const deadlineMs = 45_000;
const sourceRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const evidence: Record<string, unknown> = {
  startedAt: new Date().toISOString(), fixture: true, personalNativeWrites: false, paidModelTurns: 0,
  discovery: { codex: 'Installed Codex app-server skills/list', claude: 'Installed Claude Code CLI availability and native local skill inventory' },
  refreshPath: 'Production watchNativeSkills callback -> production hub.refreshNative() -> returned Snapshot',
  scenarios: [], deadlineMs,
  sourceSha256: Object.fromEntries(await Promise.all(['server/native-watch.ts', 'server/hub.ts', 'server/agents.ts', 'scripts/watcher-recovery-smoke.ts'].map(async path => [path, hash(await readFile(join(sourceRoot, path), 'utf8'))]))),
  bounds: ['Descriptions provider stays off; generated topics, tags and short descriptions are not tested.', 'Native plugin manifests, browser UI and packaged app are outside this script.'],
};

async function scenario(forceEmfile: boolean) {
  const base = await mkdtemp('/private/tmp/relay-watcher-recovery-');
  const home = join(base, 'home'), dataDir = join(base, 'relay');
  const environment = { HOME: home, CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude'), XDG_STATE_HOME: join(base, 'state'), DISABLE_TELEMETRY: '1' };
  const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
  const suffix = randomUUID().slice(0, 8);
  const cases = (['codex', 'claude'] as const).map(agent => ({
    agent, name: `unfamiliar-${agent}-${suffix}`, description: `Compare pottery isotope ratios for the ${agent} fixture.`,
    path: join(home, agent === 'codex' ? '.agents' : '.claude', 'skills', `external-${agent}-${suffix}`, 'SKILL.md'),
  }));
  type Observation = { event: number; eventAt: number; completedAt: string; snapshot: Snapshot; hashes: Record<string, string | null> };
  let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  let watcher: ReturnType<typeof watchNativeSkills> | undefined;
  let latest: Snapshot | undefined, observation: Observation | undefined, failure: unknown;
  let pending = Promise.resolve(), events = 0, startupScans = 0, refreshes = 0;
  let watchAttempts = 0, watchHandlesReturned = 0;
  const registrationErrors: Record<string, number> = {};
  const expectedBytes = new Map<string, string>();
  const phases: Array<Record<string, unknown>> = [];
  const result: Record<string, unknown> = { mode: forceEmfile ? 'forced-EMFILE' : 'native-fs.watch', base, phases, status: 'running' };
  (evidence.scenarios as unknown[]).push(result);
  const find = (item: typeof cases[number]) => latest?.packages.flatMap(pack => pack.installations).find(value => value.agent === item.agent && value.path === item.path);
  function changed() {
    const event = ++events, eventAt = Date.now();
    pending = pending.then(async () => {
      if (!hub) return;
      const snapshot = await hub.refreshNative(); refreshes++;
      const hashes = Object.fromEntries(await Promise.all(cases.map(async item => [item.path, await readFile(item.path, 'utf8').then(hash).catch(() => null)])));
      latest = snapshot; observation = { event, eventAt, completedAt: new Date().toISOString(), snapshot, hashes };
    }).catch(error => { failure = error; });
  }
  async function open() {
    hub = await createHub({
      home, dataDir, agents: createAgentsAdapter({ home, codexCommand: process.env.RELAY_CODEX_COMMAND || '/opt/homebrew/bin/codex', claudeCommand: process.env.RELAY_CLAUDE_COMMAND || '/opt/homebrew/bin/claude' }),
      catalogSearch: async () => [], repositorySearch: async () => [], historyLookup: async () => undefined,
    });
    // Match ordinary service startup; every assertion after startup consumes only watcher-returned snapshots.
    latest = await hub.scan(); startupScans++;
    assert.ok(latest.agents.every(agent => agent.available), `Both installed native CLIs must be available: ${JSON.stringify(latest.agents)}`);
    assert.ok(latest.packages.flatMap(pack => pack.installations).every(item => item.path.startsWith(`${base}/`)), 'Inventory escaped its disposable home.');
    assert.equal(latest.descriptions?.provider, 'off');
    watcher = watchNativeSkills({ home, codexHome: environment.CODEX_HOME, claudeConfigDir: environment.CLAUDE_CONFIG_DIR, stateHome: environment.XDG_STATE_HOME }, changed);
  }
  async function external(item: typeof cases[number], body = '# Disposable external skill\nNo commands or hooks.\n') {
    const text = `---\nname: ${item.name}\ndescription: ${JSON.stringify(item.description)}\n---\n${body}`;
    await mkdir(dirname(item.path), { recursive: true }); await writeFile(item.path, text); expectedBytes.set(item.path, text);
  }
  async function until(label: string, mutationAt: number, check: () => boolean) {
    const end = Date.now() + deadlineMs;
    while (!(observation && observation.eventAt >= mutationAt && check())) {
      if (failure) throw failure;
      assert.ok(Date.now() < end, `${result.mode}: ${label} did not arrive automatically within ${deadlineMs}ms; events=${events}, refreshes=${refreshes}`);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await pending;
    if (failure) throw failure;
    const installations = cases.map(item => find(item)).filter((item): item is Installation => Boolean(item));
    assert.ok(latest?.packages.filter(pack => pack.installations.some(item => cases.some(test => test.path === item.path))).every(pack => !pack.source), 'Unfamiliar local fixtures must not acquire fabricated repository provenance.');
    for (const item of cases) if (find(item)) assert.equal(await readFile(item.path, 'utf8'), expectedBytes.get(item.path), 'Relay changed externally installed skill bytes.');
    phases.push({ label, elapsedMs: Date.now() - mutationAt, watcherEvent: observation!.event, callbackAt: new Date(observation!.eventAt).toISOString(), snapshotAt: latest!.scannedAt, installations: installations.map(({ agent, id, name, description, path }) => ({ agent, id, name, description, path })), hashes: observation!.hashes });
    console.log(JSON.stringify({ mode: result.mode, phase: label, elapsedMs: Date.now() - mutationAt }));
  }
  async function removeAll() { for (const item of cases) { await rm(dirname(item.path), { recursive: true }); expectedBytes.delete(item.path); } }
  try {
    Object.assign(process.env, environment);
    await mkdir(environment.CODEX_HOME, { recursive: true }); await mkdir(environment.CLAUDE_CONFIG_DIR, { recursive: true });
    fs.watch = ((...args: Parameters<typeof fs.watch>) => {
      watchAttempts++;
      try {
        if (forceEmfile) throw Object.assign(new Error('Deterministic smoke fixture: watcher resource exhaustion'), { code: 'EMFILE' });
        const native = Reflect.apply(originalWatch, fs, args);
        watchHandlesReturned++; native.on('error', error => { const code = (error as NodeJS.ErrnoException).code || error.name; registrationErrors[code] = (registrationErrors[code] || 0) + 1; });
        return native;
      } catch (error) { const code = (error as NodeJS.ErrnoException).code || 'unknown'; registrationErrors[code] = (registrationErrors[code] || 0) + 1; throw error; }
    }) as typeof fs.watch;
    syncBuiltinESMExports();
    await open(); result.agents = latest!.agents;
    assert.ok(cases.every(item => !find(item)), 'Fresh skills must be absent at startup.');
    let at = Date.now(); for (const item of cases) await external(item);
    await until('external first install', at, () => cases.every(item => find(item)?.description === item.description));
    const ids = cases.map(item => find(item)!.id);
    at = Date.now();
    for (const item of cases) { item.description = `Repair clipped ${item.agent} dialogue and remove electrical hum from recordings.`; await external(item); }
    await until('external frontmatter edits', at, () => cases.every(item => find(item)?.description === item.description));
    assert.deepEqual(cases.map(item => find(item)!.id), ids, 'Editing metadata must retain installation identity.');
    const beforeBody = cases.map(item => ({ id: find(item)!.id, description: find(item)!.description }));
    at = Date.now(); for (const item of cases) await external(item, '# Body-only revision\nChanged bytes associate the automatic watcher callback with this external revision.\n');
    await until('external body-only edits', at, () => cases.every(item => observation!.hashes[item.path] === hash(expectedBytes.get(item.path)!)));
    assert.deepEqual(cases.map(item => ({ id: find(item)!.id, description: find(item)!.description })), beforeBody);
    at = Date.now(); await removeAll();
    await until('external removal', at, () => cases.every(item => !find(item)));
    at = Date.now(); for (const item of cases) await external(item);
    await until('external reinstall', at, () => cases.every(item => find(item)?.description === item.description));
    watcher!.close(); watcher = undefined; await pending; await hub!.dispose(); hub = undefined; await pending;
    await open();
    assert.deepEqual(cases.map(item => find(item)!.id), ids, 'Ordinary restart must retain both externally installed skills.');
    result.restartPreservedInstallations = cases.map(item => ({ agent: item.agent, id: find(item)!.id }));
    at = Date.now();
    for (const item of cases) { item.description = `Calculate workshop subscription break-even sales after ${item.agent} restart.`; await external(item); }
    await until('external edits after watcher and hub restart', at, () => cases.every(item => find(item)?.description === item.description));
    at = Date.now(); await removeAll();
    await until('external removal after restart', at, () => cases.every(item => !find(item)));
    const metadata = JSON.parse(await readFile(join(dataDir, 'library.json'), 'utf8'));
    assert.equal(Object.keys(metadata.records).length, 0); assert.equal(metadata.packageGroups.length, 0);
    assert.equal(startupScans, 2, 'Only ordinary startup scans are permitted.');
    assert.ok(watchAttempts > 0, 'The production watcher did not attempt to register fs.watch.');
    if (forceEmfile) { assert.equal(watchHandlesReturned, 0); assert.ok(registrationErrors.EMFILE > 0); }
    Object.assign(result, { status: 'passed', watcherEvents: events, automaticNativeRefreshes: refreshes, startupScans, perStepManualScans: 0, nativeBytesPreserved: true, relayInstallRecords: 0, manualGroups: 0 });
  } catch (error) {
    result.status = 'failed'; result.error = error instanceof Error ? error.message : String(error); throw error;
  } finally {
    watcher?.close(); await pending; await hub?.dispose(); await pending;
    fs.watch = originalWatch; syncBuiltinESMExports();
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(base, { recursive: true, force: true });
    Object.assign(result, { watchAttempts, watchHandlesReturned, registrationErrors, fixtureRemoved: !fs.existsSync(base) });
  }
}

try {
  await scenario(false);
  await scenario(true);
  evidence.status = 'passed';
} catch (error) {
  evidence.status = 'failed'; evidence.error = error instanceof Error ? error.message : String(error); process.exitCode = 1;
} finally {
  evidence.completedAt = new Date().toISOString();
  await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify({ status: evidence.status, output, error: evidence.error }));
}
