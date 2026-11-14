import assert from 'node:assert/strict';
import test from 'node:test';
import { visibleAgents, agentView } from '../src/lib/agent-preferences.js';
import type { Snapshot } from '../src/shared/types.js';

test('agent preferences reject broken, empty and unsupported stored selections', () => {
  for (const value of [null, [], 'claude', ['unknown'], {}]) assert.deepEqual(visibleAgents(value), ['codex', 'claude']);
  assert.deepEqual(visibleAgents(['claude', 'claude', 'unknown']), ['claude']);
});

test('visible agent view scopes shared libraries, integrations and versions without changing native inventory', () => {
  const snapshot = { codexAccountInventory: { status: 'stale' }, agents: [{ id: 'codex' }, { id: 'claude' }], marketplaces: [{ agent: 'codex' }, { agent: 'claude' }], packages: [{ id: 'shared', installations: [{ id: 'a', agent: 'codex' }, { id: 'b', agent: 'claude' }] }, { id: 'only-codex', installations: [{ id: 'c', agent: 'codex' }] }] } as Snapshot;
  const view = agentView(snapshot, ['claude'])!;
  assert.deepEqual(view.agents.map(item => item.id), ['claude']);
  assert.deepEqual(view.packages.map(item => item.id), ['shared']);
  assert.deepEqual(view.packages[0].installations.map(item => item.id), ['b']);
  assert.equal(view.marketplaces?.length, 1);
  assert.equal(view.codexAccountInventory, undefined);
  assert.equal(snapshot.codexAccountInventory?.status, 'stale');
  assert.equal(snapshot.packages[0].installations.length, 2);
  assert.equal(snapshot.packages.length, 2);
  assert.equal(agentView(null, ['codex']), null);
});
