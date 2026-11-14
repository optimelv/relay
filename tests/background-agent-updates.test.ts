import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createHub } from '../server/hub.js';
import type { AgentUpdater } from '../server/agent-updates.js';
import type { AgentId, AgentUpdate, Snapshot } from '../src/shared/types.js';

async function fixture(agent: AgentId) {
  const base = await mkdtemp('/private/tmp/relay-background-update-');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let calls = 0; let failure = false; let notified = 0; let checks = 0; let inventoryGate: Promise<void> | undefined; let inventoryFailure = false; let inventoryRead: (() => void) | undefined; let cliUnavailable = false; let adapterUnavailable = false;
  let finished!: () => void; const completion = new Promise<void>(resolve => { finished = resolve; });
  const versions = { codex: '0.160.0', claude: '2.1.295' };
  const target = agent === 'codex' ? '0.162.1' : '2.1.296';
  const status = (): Partial<Record<AgentId, AgentUpdate>> => ({ [agent]: { currentVersion: cliUnavailable ? '' : versions[agent], latestVersion: target, available: !cliUnavailable && versions[agent] !== target, method: 'npm' } });
  const updater: AgentUpdater = {
    status, check: async () => { checks++; return status(); },
    preview: async id => ({ pin: { runtime: { agent: id, command: '/fixture/bin/' + id, resolvedPath: '/fixture/bin/' + id, currentVersion: versions[id], signature: 'fixture', method: 'npm', channel: 'latest' }, latestVersion: target }, view: { kind: 'agent-update', title: 'Update ' + id, summary: 'Fixture only', agent: id, scopeLabel: '/fixture/bin/' + id, canApply: true, latestVersion: target, warnings: [] } }),
    apply: async pin => { calls++; await gate; if (failure) throw new Error('Fixture updater failed'); versions[pin.runtime.agent] = pin.latestVersion; return `${agent} updated to ${target}`; },
  };
  const hub = await createHub({ home: base, dataDir: join(base, 'data'), agentUpdater: updater, onLibraryChanged: () => { if (++notified >= 2) finished(); }, agents: {
    inventory: async () => { inventoryRead?.(); await inventoryGate; if (inventoryFailure) throw new Error('Fixture inventory failed'); return ({ agents: (['codex', 'claude'] as const).map(id => ({ id, name: id, available: !(id === agent && adapterUnavailable), version: versions[id], ...(id === agent && adapterUnavailable ? { error: 'Native skill listing unavailable' } : {}) })), installations: [], warnings: [] }); },
    modeTarget: () => ({ scopeLabel: 'fixture', warnings: [] }), setMode: async () => {},
  } });
  return { hub, release, target, completion, breakCli: () => { cliUnavailable = true; failure = true; }, failNativeListing: () => { adapterUnavailable = true; }, get calls() { return calls; }, get notified() { return notified; }, get checks() { return checks; }, blockInventory: (gate: Promise<void>) => { inventoryGate = gate; }, failInventory: () => { inventoryFailure = true; }, observeInventory: (callback: () => void) => { inventoryRead = callback; }, fail: () => { failure = true; }, close: async () => { release(); await hub.dispose(); await rm(base, { recursive: true, force: true }); } };
}
for (const agent of ['codex', 'claude'] as const) test(`${agent} background update returns immediately, permits reads, blocks duplicate writes, and drains on quit`, async () => {
  const f = await fixture(agent);
  try {
    const plan = await f.hub.previewAgentUpdate(agent);
    const started = await Promise.race([f.hub.applyPlan(plan.id, undefined, true), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Background request waited for updater')), 1000))]);
    assert.equal(started.snapshot.agents.find(a => a.id === agent)?.updateJob?.status, 'running');
    assert.equal(f.calls, 1);
    await f.hub.checkAgentUpdates(true); assert.equal(f.checks, 0, 'a concurrent check must not overwrite updater state');
    const during = await f.hub.scan();
    assert.equal(during.agents.find(a => a.id === agent)?.updateJob?.status, 'running');
    assert.equal((await f.hub.createCollection('Still usable')).collections.length, 1);
    await assert.rejects(f.hub.applyPlan(plan.id, undefined, true), /CLI update is running/);
    await assert.rejects(f.hub.previewAgentUpdate(agent), /CLI update is running/);
    let closed = false; const drain = f.hub.dispose().then(() => { closed = true; });
    await new Promise(resolve => setTimeout(resolve, 10)); assert.equal(closed, false);
    f.release(); await drain;
    const finished = await f.hub.scan();
    const state = finished.agents.find(a => a.id === agent)!;
    assert.equal(state.updateJob?.status, 'completed'); assert.equal(state.version, f.target); assert.equal(state.update?.available, false);
    assert.equal(started.snapshot.agents.find(a => a.id === agent)?.updateJob?.status, 'running', 'returned snapshots must not mutate');
    assert.ok(f.notified >= 2);
  } finally { await f.close(); }
});
test('background CLI failure is observable through MCP after renderer disconnect, with no automatic retry', async () => {
  const f = await fixture('claude');
  try {
    const plan = await f.hub.previewAgentUpdate('claude'); f.fail();
    await f.hub.agentCall({ tool: 'plan_apply', input: { planId: plan.id, background: true } });
    f.release(); await f.hub.dispose();
    const snapshot = await f.hub.agentCall({ tool: 'library_list', input: {} }) as Snapshot;
    assert.equal(snapshot.agents.find(a => a.id === 'claude')?.updateJob?.status, 'failed');
    assert.match(snapshot.agents.find(a => a.id === 'claude')?.updateJob?.message || '', /Fixture updater failed/);
    assert.equal(f.calls, 1);
    await assert.rejects(f.hub.applyPlan(plan.id, undefined, true), /Relay is closing/);
  } finally { await f.close(); }
});

test('Quit rejects a queued background update before it starts', async () => {
  const f = await fixture('codex');
  let unblock!: () => void;
  try {
    await f.hub.scan(); const plan = await f.hub.previewAgentUpdate('codex');
    f.blockInventory(new Promise<void>(resolve => { unblock = resolve; }));
    const scan = f.hub.scan();
    const queued = f.hub.applyPlan(plan.id, [], true);
    const rejected = assert.rejects(queued, /Relay is closing/);
    const drain = f.hub.dispose(); unblock();
    await scan; await rejected; await drain;
    assert.equal(f.calls, 0);
  } finally { unblock?.(); await f.close(); }
});

test('Quit cancels a background start awaiting its first inventory', async () => {
  const f = await fixture('codex'); let unblock!: () => void;
  try {
    const plan = await f.hub.previewAgentUpdate('codex');
    f.blockInventory(new Promise<void>(resolve => { unblock = resolve; }));
    const entered = new Promise<void>(resolve => f.observeInventory(resolve));
    const rejected = assert.rejects(f.hub.applyPlan(plan.id, [], true), /Relay is closing/);
    await entered; const drain = f.hub.dispose(); unblock();
    await rejected; await drain; assert.equal(f.calls, 0);
  } finally { unblock?.(); await f.close(); }
});
test('verified CLI version and finished job survive a failed completion inventory', async () => {
  const f = await fixture('codex');
  try {
    const plan = await f.hub.previewAgentUpdate('codex');
    await f.hub.applyPlan(plan.id, [], true); f.failInventory();
    f.release(); await f.hub.dispose();
    const snapshot = await f.hub.checkAgentUpdates();
    assert.equal(snapshot.agents.find(a => a.id === 'codex')?.version, f.target);
    assert.equal(snapshot.agents.find(a => a.id === 'codex')?.updateJob?.status, 'completed');
    assert.ok(snapshot.warnings.some(warning => warning.includes('library refresh failed')));
  } finally { await f.close(); }
});

test('a first MCP background job remains readable across native checks and direct scheduler calls', async () => {
  const f = await fixture('codex');
  try {
    const plan = await f.hub.agentCall({ tool: 'agent_update_preview', input: { agent: 'codex' } }) as { id: string };
    await f.hub.agentCall({ tool: 'plan_apply', input: { planId: plan.id, background: true } });
    const checked = await f.hub.agentCall({ tool: 'agent_updates_check', input: { force: true } }) as Snapshot;
    assert.equal(checked.agents.find(a => a.id === 'codex')?.updateJob?.status, 'running');
    assert.equal(f.checks, 0);
    const policy = await f.hub.runAutomaticUpdates();
    assert.equal(policy.agents.find(a => a.id === 'codex')?.updateJob?.status, 'running');
    assert.equal(f.calls, 1);
  } finally { await f.close(); }
});

test('version checks cannot hide a failing native skill connection', async () => {
  const f = await fixture('codex');
  try {
    f.failNativeListing(); await f.hub.scan();
    const checked = await f.hub.checkAgentUpdates(); const agent = checked.agents.find(a => a.id === 'codex')!;
    assert.equal(agent.version, '0.160.0'); assert.equal(agent.available, false); assert.equal(agent.error, 'Native skill listing unavailable');
  } finally { await f.close(); }
});
test('foreground CLI updates preserve the other agent when the completion scan fails', async () => {
  const f = await fixture('codex');
  try {
    await f.hub.scan(); const plan = await f.hub.previewAgentUpdate('codex'); f.failInventory(); f.release();
    const result = await f.hub.applyPlan(plan.id);
    assert.equal(result.snapshot.agents.find(a => a.id === 'codex')?.version, f.target);
    assert.equal(result.snapshot.agents.find(a => a.id === 'claude')?.version, '2.1.295');
    assert.equal(result.snapshot.agents.find(a => a.id === 'claude')?.available, true);
  } finally { await f.close(); }
});
test('a first foreground CLI update does not mutate without an initial recoverable inventory', async () => {
  const f = await fixture('codex');
  try {
    const plan = await f.hub.previewAgentUpdate('codex'); f.failInventory(); f.release();
    await assert.rejects(f.hub.applyPlan(plan.id), /Fixture inventory failed/); assert.equal(f.calls, 0);
  } finally { await f.close(); }
});
test('failed background verification cannot retain an old healthy CLI when the completion scan also fails', async () => {
  const f = await fixture('codex');
  try {
    const plan = await f.hub.previewAgentUpdate('codex'); await f.hub.applyPlan(plan.id, [], true);
    f.failInventory(); f.breakCli(); f.release(); await f.completion;
    const snapshot = await f.hub.runAutomaticUpdates(); const agent = snapshot.agents.find(a => a.id === 'codex')!;
    assert.equal(agent.updateJob?.status, 'failed'); assert.equal(agent.version, undefined); assert.equal(agent.available, false);
    assert.equal(snapshot.agents.find(a => a.id === 'claude')?.version, '2.1.295');
  } finally { await f.close(); }
});
