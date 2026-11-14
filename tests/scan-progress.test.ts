import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createHub } from '../server/hub.js';
import type { AgentInventory } from '../server/agent-contract.js';
import type { ScanPhase } from '../src/shared/types.js';

const empty = (): AgentInventory => ({ agents: [], installations: [], warnings: [] });
async function fixture(inventory: () => Promise<AgentInventory> = async () => empty()) {
  const base = await mkdtemp('/private/tmp/relay-progress-');
  const hub = await createHub({ home: join(base, 'home'), dataDir: join(base, 'data'), agents: { inventory, setMode: async () => {}, modeTarget: () => ({ scopeLabel: '', warnings: [] }) } });
  return { hub, close: async () => { await hub.dispose(); await rm(base, { recursive: true, force: true }); } };
}

test('scan progress advances only after real inventory work and reports phases in order', async () => {
  let entered!: () => void; let release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = await fixture(async () => { entered(); await gate; return empty(); });
  const phases: ScanPhase[] = [];
  try {
    const pending = f.hub.scan(null, undefined, phase => phases.push(phase));
    await started;
    assert.deepEqual(phases, ['agents']);
    release();
    const result = await pending;
    assert.deepEqual(phases, ['agents', 'sources', 'organizing']);
    assert.deepEqual(result.packages, []);
  } finally { release(); await f.close(); }
});

test('a cached handoff invents no progress and telemetry cannot break a successful scan', async () => {
  const f = await fixture();
  try {
    const result = await f.hub.scan(null, undefined, () => { throw new Error('Observer failed'); });
    const phases: ScanPhase[] = [];
    assert.equal(await f.hub.scan(null, result, phase => phases.push(phase)), result);
    assert.deepEqual(phases, []);
  } finally { await f.close(); }
});

test('failed scans stop progress without reporting later work or completion', async () => {
  const f = await fixture(async () => { throw new Error('Inventory unavailable'); });
  const phases: ScanPhase[] = [];
  try {
    await assert.rejects(f.hub.scan(null, undefined, phase => phases.push(phase)), /Inventory unavailable/);
    assert.deepEqual(phases, ['agents']);
  } finally { await f.close(); }
});

test('serialized scan observers remain attached to their own request', async () => {
  const f = await fixture(); const log: string[] = [];
  try {
    await Promise.all([f.hub.scan(null, undefined, phase => log.push(`first:${phase}`)), f.hub.scan(null, undefined, phase => log.push(`second:${phase}`))]);
    assert.deepEqual(log, ['first:agents', 'first:sources', 'first:organizing', 'second:agents', 'second:sources', 'second:organizing']);
  } finally { await f.close(); }
});
