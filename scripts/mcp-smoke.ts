import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createAgentsAdapter } from '../server/agents.js';
import { createHub } from '../server/hub.js';
import { startService } from '../server/service.js';
import { createSkillsCatalog } from '../server/catalog.js';
import type { Snapshot, ReviewPlan, OperationResult } from '../src/shared/types.js';

const fixture = await mkdtemp('/private/tmp/relay-mcp-');
process.env.CODEX_HOME = join(fixture, '.codex');
process.env.CLAUDE_CONFIG_DIR = join(fixture, '.claude');
const dataDir = join(fixture, 'relay');
await Promise.all([mkdir(process.env.CODEX_HOME), mkdir(process.env.CLAUDE_CONFIG_DIR)]);
const hub = await createHub({ home: fixture, dataDir, describeSkills: async (_provider, items) => items.map(item => ({ id: item.id, text: 'Fixture summary only.', topics: ['research'], tags: ['Research'] })), agents: createAgentsAdapter({ home: fixture }) });
const catalog = createSkillsCatalog();
let changed = 0;
const service = await startService(dataDir, async request => {
  const { tool, input } = request as { tool: string; input: { query: string } };
  return tool === 'catalog_search' ? catalog.searchSkills(input) : hub.agentCall(request);
}, () => changed++);
const client = new Client({ name: 'relay-native-verification', version: '0.1.0' });
const transport = new StdioClientTransport({ command: process.execPath, args: [resolve(process.env.RELAY_MCP_PATH || '.electron/mcp.cjs')], env: { PATH: process.env.PATH!, RELAY_DATA_DIR: dataDir }, stderr: 'pipe' });
const call = async <T>(name: string, input: Record<string, unknown> = {}): Promise<T> => {
  const result = await client.callTool({ name, arguments: input });
  assert.notEqual(result.isError, true, JSON.stringify(result.content));
  return result.structuredContent as T;
};
try {
  await client.connect(transport);
  const tools = await client.listTools();
  assert.ok(tools.tools.some(tool => tool.name === 'descriptions_configure'));
  assert.equal(tools.tools.find(tool => tool.name === 'plan_discard')?.annotations?.destructiveHint, false);
  const automaticTool = tools.tools.find(tool => tool.name === 'updates_run');
  assert.equal(automaticTool?.annotations?.destructiveHint, true);
  assert.equal(automaticTool?.annotations?.openWorldHint, true);
  assert.equal(tools.tools.find(tool => tool.name === 'agent_updates_check')?.annotations?.openWorldHint, true);
  assert.equal(tools.tools.find(tool => tool.name === 'plan_apply')?.annotations?.openWorldHint, true);
  assert.ok(tools.tools.some(tool => tool.name === 'sources_check'));
  const before = await call<Snapshot>('library_list');
  assert.ok(before.agents.every(agent => agent.available));
  assert.equal(before.automaticUpdates?.mode, 'off');
  assert.equal(before.descriptions?.provider, 'off');
  assert.equal(tools.tools.find(tool => tool.name === 'descriptions_configure')?.annotations?.openWorldHint, true);
  assert.equal((await call<Snapshot>('descriptions_configure', { provider: 'codex' })).descriptions?.provider, 'codex');
  assert.equal((await call<Snapshot>('descriptions_configure', { provider: 'off' })).descriptions?.provider, 'off');
  const automatic = await call<Snapshot>('sources_check');
  assert.deepEqual(automatic.packages.flatMap(pack => pack.installations.map(item => item.id)).sort(), before.packages.flatMap(pack => pack.installations.map(item => item.id)).sort());
  const found = await call<{ results: Array<{ source: string; skillId: string }> }>('catalog_search', { query: 'break-ui', limit: 5 });
  assert.ok(found.results.some(item => item.source === 'emilkowalski/skills' && item.skillId === 'break-ui'));
  const results = [];
  for (const agent of ['codex', 'claude'] as const) {
    const plan = await call<ReviewPlan>('skill_install_preview', { url: 'https://github.com/emilkowalski/skills/tree/main/skills/break-ui', agent, scope: 'project', projectPath: fixture });
    const applied = await call<OperationResult>('plan_apply', { planId: plan.id, itemIds: [plan.items![0].id] });
    const skill = applied.snapshot.packages.flatMap(pack => pack.installations).find(item => item.agent === agent && item.name === 'break-ui' && item.path.startsWith(fixture));
    assert.ok(skill);
    assert.match(await readFile(skill.path, 'utf8'), /name: break-ui/);
    const nativeBytes = await readFile(skill.path);
    const configured = await call<Snapshot>('updates_configure', { mode: 'check', installationId: skill.id, projectPath: fixture });
    assert.equal(configured.automaticUpdates?.mode, 'off');
    assert.equal(configured.automaticUpdates?.overrides[skill.id], 'check');
    const checked = await call<Snapshot>('updates_run', { projectPath: fixture });
    const check = checked.automaticUpdates?.lastRun?.results.find(result => result.installationId === skill.id);
    assert.ok(check && ['current', 'available'].includes(check.status), 'MCP check mode must check the exact tracked installation.');
    assert.deepEqual(await readFile(skill.path), nativeBytes, 'MCP check mode must preserve native files.');
    const inherited = await call<Snapshot>('updates_configure', { mode: 'inherit', installationId: skill.id, projectPath: fixture });
    assert.equal(inherited.automaticUpdates?.overrides[skill.id], undefined);
    const mode = await call<ReviewPlan>('skill_action_preview', { installationId: skill.id, action: 'mode', mode: 'off', settingScope: agent === 'codex' ? 'user' : 'project-local', projectPath: fixture });
    const disabled = await call<OperationResult>('plan_apply', { planId: mode.id });
    assert.equal(disabled.snapshot.packages.flatMap(pack => pack.installations).find(item => item.id === skill.id)?.enabled, false, `${agent} off mode must be reflected in native inventory`);
    await call('operation_undo', { operationId: disabled.undoId, projectPath: fixture });
    await call('operation_undo', { operationId: applied.undoId, projectPath: fixture });
    await assert.rejects(readFile(skill.path));
    results.push({ agent, mcpInstall: true, nativeDiscovery: true, defaultUpdatesOff: true, perInstallationCheckOnly: true, inheritedOffRestored: true, modeAndUndo: true, installUndo: true });
  }
  assert.ok(changed >= 8);
  console.log(JSON.stringify({ sdk: '2.3.1', toolCount: tools.tools.length, automaticSourcesWithoutCandidates: true, catalogSearch: true, results }));
} finally {
  await client.close(); service.stop(); await hub.dispose(); await service.dispose(); await rm(fixture, { recursive: true, force: true });
}
