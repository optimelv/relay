import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createHub } from '../server/hub.js';
import type { AgentUpdate } from '../src/shared/types.js';

async function fixture() {
  const base = await mkdtemp('/private/tmp/relay-agent-cache-'); const home = join(base, 'home'); const dataDir = join(base, 'data'); const project = join(base, 'project');
  const skill = join(home, '.agents', 'skills', 'fixture', 'SKILL.md');
  await mkdir(join(home, '.agents', 'skills', 'fixture'), { recursive: true }); await writeFile(skill, '---\nname: fixture\ndescription: Fixture\n---\n'); await mkdir(project);
  let inventoryCalls = 0; let checks = 0; let nativeAvailable = false;
  let update: AgentUpdate = { currentVersion: '0.162.1', latestVersion: '0.162.1', method: 'npm', available: false };
  const updater = { status: () => ({ codex: structuredClone(update) }), check: async () => { checks++; return updater.status(); }, preview: async () => { throw Error('read-only fixture'); }, apply: async () => { throw Error('read-only fixture'); } };
  const hub = await createHub({ home, dataDir, agentUpdater: updater, agents: {
    inventory: async () => { inventoryCalls++; return { agents: [{ id: 'codex', name: 'Codex', available: nativeAvailable, version: update.currentVersion || '0.160.0', error: nativeAvailable ? undefined : 'Native skill listing unavailable' }, { id: 'claude', name: 'Claude', available: true, version: '2.1.296' }], installations: [{ id: 'fixture', agent: 'codex', name: 'fixture', description: '', path: skill, scope: 'user', enabled: true }], warnings: [] }; },
    modeTarget: () => ({ scopeLabel: 'fixture', warnings: [] }), setMode: async () => { throw Error('read-only fixture'); },
  } });
  return { hub, project, restoreNativeInventory: () => { nativeAvailable = true; }, metadata: join(dataDir, 'library.json'), get inventoryCalls() { return inventoryCalls; }, get checks() { return checks; }, set update(value: AgentUpdate) { update = value; }, close: async () => { await hub.dispose(); await rm(base, { recursive: true, force: true }); } };
}

test('cached CLI checks preserve library, metadata, off policy and GUI project without another inventory', async () => {
  const f = await fixture();
  try {
    const before = await f.hub.addProject(f.project); const calls = f.inventoryCalls;
    const metadata = await readFile(f.metadata); const info = await stat(f.metadata);
    for (const check of [() => f.hub.checkAgentUpdates(), () => f.hub.agentCall({ tool: 'agent_updates_check', input: {} })]) {
      const next = await check() as typeof before;
      assert.equal(next.selectedProjectId, before.selectedProjectId); assert.equal(next.scannedAt, before.scannedAt);
      assert.equal(next.packages, before.packages); assert.equal(next.projects, before.projects); assert.equal(next.collections, before.collections);
      assert.deepEqual(next.automaticUpdates, { mode: 'off', overrides: {} });
      assert.equal(next.agents[0]!.version, '0.162.1'); assert.equal(next.agents[0]!.available, false); assert.equal(next.agents[0]!.error, 'Native skill listing unavailable');
      assert.equal(next.agents[1], before.agents[1]);
    }
    assert.equal(f.checks, 2); assert.equal(f.inventoryCalls, calls);
    assert.deepEqual(await readFile(f.metadata), metadata); assert.equal((await stat(f.metadata)).ino, info.ino);
  } finally { await f.close(); }
});

test('CLI version checks report repairs but native readiness recovers only after an inventory', async () => {
  const f = await fixture();
  try {
    await f.hub.scan(); const calls = f.inventoryCalls;
    assert.equal((await f.hub.checkAgentUpdates()).agents[0]!.version, '0.162.1');
    assert.equal((await f.hub.runAutomaticUpdates()).agents[0]!.version, '0.162.1');
    f.update = { currentVersion: '', latestVersion: '0.162.1', method: 'npm', available: true, needsRepair: true };
    const broken = (await f.hub.checkAgentUpdates()).agents[0]!;
    assert.equal(broken.available, false); assert.equal(broken.version, undefined); assert.match(broken.error!, /needs repair/); assert.equal(broken.update?.needsRepair, true);
    const retainedFailure = (await f.hub.runAutomaticUpdates()).agents[0]!;
    assert.equal(retainedFailure.available, false); assert.equal(retainedFailure.version, undefined); assert.equal(retainedFailure.error, broken.error);
    f.update = { currentVersion: '', method: 'unknown', available: false, disabledReason: 'Installed CLI version could not be verified.' };
    assert.equal((await f.hub.checkAgentUpdates()).agents[0]!.error, 'Installed CLI version could not be verified.');
    f.update = { currentVersion: '0.163.0', method: 'npm', available: false };
    const repaired = (await f.hub.checkAgentUpdates()).agents[0]!;
    assert.equal(repaired.available, false); assert.equal(repaired.version, '0.163.0'); assert.equal(repaired.error, 'Refresh the library to confirm the agent connection.');
    assert.equal(f.inventoryCalls, calls);
    f.restoreNativeInventory();
    const confirmed = (await f.hub.scan()).agents[0]!;
    assert.equal(confirmed.available, true); assert.equal(confirmed.error, undefined); assert.equal(confirmed.version, '0.163.0');
  } finally { await f.close(); }
});

test('CLI check scans once when no library snapshot exists, then reuses that snapshot', async () => {
  const f = await fixture();
  try {
    const first = await f.hub.checkAgentUpdates(); assert.equal(f.inventoryCalls, 1); assert.equal(first.agents[0]!.version, '0.162.1');
    const second = await f.hub.checkAgentUpdates(); assert.equal(f.inventoryCalls, 1); assert.equal(second.packages, first.packages); assert.equal(second.scannedAt, first.scannedAt);
  } finally { await f.close(); }
});
