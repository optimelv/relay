import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHub } from '../server/hub.js';
import type { Installation } from '../src/shared/types.js';
import type { AgentsAdapter } from '../server/agent-contract.js';

const waitFor = async (check: () => boolean) => { const end = Date.now() + 4000; while (!check()) { if (Date.now() > end) throw new Error('Timed out'); await new Promise(resolve => setTimeout(resolve, 10)); } };
test('automatic descriptions cover unknown external installs and all projects without blocking plans or changing context', async () => {
  const base = await mkdtemp('/private/tmp/relay-description-hub-');
  const home = join(base, 'home'), project = join(base, 'project');
  const dataDir = join(base, 'data');
  await mkdir(project, { recursive: true });
  const items: Installation[] = [];
  async function external(id: string, agent: Installation['agent'], description: string, projectPath?: string) {
    const directory = join(projectPath || home, agent === 'codex' ? '.agents' : '.claude', 'skills', id);
    await mkdir(directory, { recursive: true });
    const path = join(directory, 'SKILL.md');
    await writeFile(path, `---\nname: ${id}\ndescription: ${description}\n---\nNative content stays here.\n`);
    items.push({ id, name: id, description, path, agent, scope: projectPath ? 'project' : 'user', projectPath, enabled: true });
  }
  await external('unknown-tidal', 'codex', 'Identify abrupt drops in ocean oxygen readings.');
  await external('unknown-minutes', 'claude', 'Build event timelines from scanned council minutes.', project);
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  const received: string[] = []; let changes = 0;
  const agents: AgentsAdapter = {
    inventory: async selected => ({ agents: [], installations: items.filter(item => !item.projectPath || item.projectPath === selected).map(item => ({ ...item })), warnings: [] }),
    modeTarget: () => { throw new Error('Unused'); }, setMode: async () => { throw new Error('Unused'); },
  };
  const hub = await createHub({ home, dataDir, agents, onLibraryChanged: () => { changes++; }, describeSkills: async (_provider, batch) => { received.push(...batch.map(item => item.name)); await gate; return batch.map(item => ({ id: item.id, text: 'Extract events from the supplied records.', topics: ['research'], tags: ['Research'] })); } });
  try {
    const initial = await hub.addProject(project); const projectId = initial.selectedProjectId!;
    assert.equal(initial.descriptions?.provider, 'off'); assert.deepEqual(received, []);
    const enabled = await hub.configureDescriptions({ provider: 'codex' });
    assert.equal(enabled.selectedProjectId, projectId); assert.ok(enabled.descriptions!.pending > 0);
    // Preview/apply/undo must continue while the model is waiting.
    const plan = await hub.previewAction({ installationId: 'unknown-tidal', action: 'remove' });
    const original = await readFile(items[0].path, 'utf8');
    const result = await hub.applyPlan(plan.id); await hub.undo(result.undoId!);
    assert.equal(await readFile(items[0].path, 'utf8'), original);
    release(); await waitFor(() => changes >= 2);
    const snapshot = await hub.scan();
    assert.equal(snapshot.selectedProjectId, projectId);
    assert.ok(snapshot.packages.every(pack => pack.organization?.topics.includes('research')));
    assert.ok(snapshot.packages.flatMap(pack => pack.installations).every(item => item.classification?.tags.includes('Research')));
    assert.deepEqual([...new Set(received)].sort(), ['unknown-minutes', 'unknown-tidal']);
    assert.ok(snapshot.packages.flatMap(pack => pack.installations).every(item => item.shortDescription?.text === 'Extract events from the supplied records.'));
    assert.equal(snapshot.packages.flatMap(pack => pack.installations).find(item => item.id === 'unknown-tidal')?.description, items[0].description);
    await external('unknown-glacier', 'claude', 'Compare glacier outlines between satellite images.');
    await hub.refreshNative(); await waitFor(() => changes >= 3);
    assert.equal(received.filter(name => name === 'unknown-glacier').length, 1);
    assert.equal(received.filter(name => name === 'unknown-minutes').length, 1);
    const called = await hub.agentCall({ tool: 'descriptions_configure', input: { provider: 'off' } }) as { descriptions: { provider: string } };
    assert.equal(called.descriptions.provider, 'off');
    assert.ok((await hub.scan()).packages.flatMap(pack => pack.installations).every(item => !item.shortDescription && !item.classification));
  } finally { release(); await hub.dispose(); await rm(base, { recursive: true, force: true }); }
});
