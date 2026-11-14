import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createAccountPluginService } from '../server/account-plugins.js';
import { createHub } from '../server/hub.js';
import { startService } from '../server/service.js';
import type { AgentsAdapter } from '../server/agent-contract.js';
import type { OperationResult, ReviewPlan, Snapshot } from '../src/shared/types.js';

const fixture = await mkdtemp('/private/tmp/relay-account-transport-');
const home = join(fixture, 'home'); const dataDir = join(fixture, 'relay');
const pluginId = 'fixture@fixture-market'; const remotePluginId = 'plugins~FixtureBackend';
await mkdir(join(home, '.codex'), { recursive: true });
const config = join(home, '.codex', 'config.toml'); await writeFile(config, '# isolated fixture\n');
let installed = false; const nativeMutations: Array<{ method: string; params: Record<string, unknown> }> = [];
const summary = () => ({ id: pluginId, name: 'fixture', remotePluginId, version: '1.0.0', localVersion: null, source: { type: 'remote' }, installed, enabled: true, availability: 'AVAILABLE', installPolicy: 'AVAILABLE', authPolicy: 'ON_USE', interface: null });
const accountPlugins = createAccountPluginService({ accountContext: async () => 'a'.repeat(64), openRpc: async () => ({ close: () => undefined, call: async (method, params) => {
  if (method === 'plugin/installed') return { marketplaceLoadErrors: [], marketplaces: [{ name: 'fixture-market', path: null, plugins: installed ? [summary()] : [] }] };
  if (method === 'plugin/read') return { plugin: { marketplaceName: 'fixture-market', marketplacePath: null, summary: summary(), description: 'Fixture account plugin', skills: [], hooks: [], apps: [{ id: 'fixture-app', name: 'Fixture app' }], appTemplates: [], mcpServers: [], scheduledTasks: [] } };
  assert.ok(method === 'plugin/install' || method === 'plugin/uninstall');
  if (method === 'plugin/install') { assert.equal(params.pluginName, remotePluginId); assert.equal(params.remoteMarketplaceName, 'fixture-market'); }
  else assert.equal(params.pluginId, remotePluginId);
  nativeMutations.push({ method, params }); installed = method === 'plugin/install';
  return installed ? { appsNeedingAuth: [{ id: 'fixture-app', name: 'Fixture app' }] } : {};
} }) });
const agents: AgentsAdapter = {
  inventory: async () => ({ agents: [{ id: 'codex', name: 'Codex', available: true }], warnings: [], installations: installed ? [{ id: 'fixture-account-root', agent: 'codex', name: pluginId, description: 'Fixture account plugin', path: join(home, '.codex', 'plugins', 'cache', 'fixture-market', 'fixture'), scope: 'plugin', enabled: true, pluginId, pluginOrigin: 'account', remotePluginId, localAvailable: false, version: '1.0.0' }] : [] }),
  modeTarget: () => ({ scopeLabel: 'unused', warnings: [] }), setMode: async () => { throw new Error('Unexpected local write'); },
};
const hub = await createHub({ home, dataDir, agents, accountPlugins });
const service = await startService(dataDir, request => hub.agentCall(request), () => undefined);
const env = { PATH: process.env.PATH!, RELAY_DATA_DIR: dataDir, HOME: home, CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude') };
const client = new Client({ name: 'relay-account-fixture-verification', version: '0.1.0' });
const transport = new StdioClientTransport({ command: process.execPath, args: [resolve('.electron/mcp.cjs')], env, stderr: 'pipe' });
const cli = async <T>(name: string, input: Record<string, unknown> = {}): Promise<T> => {
  const result = await promisify(execFile)(process.execPath, [resolve('.electron/cli.cjs'), name, JSON.stringify(input)], { env, timeout: 20_000 });
  return JSON.parse(result.stdout) as T;
};
const mcp = async <T>(name: string, input: Record<string, unknown> = {}): Promise<T> => {
  const result = await client.callTool({ name, arguments: input });
  assert.notEqual(result.isError, true, JSON.stringify(result.content)); assert.ok(result.structuredContent);
  return result.structuredContent as T;
};
try {
  await client.connect(transport);
  const tools = await client.listTools(); assert.ok(tools.tools.some(tool => tool.name === 'descriptions_configure'));
  assert.ok(tools.tools.some(tool => tool.name === 'account_plugin_install_preview'));
  const cliTools = await cli<Array<{ name: string }>>('tools'); assert.deepEqual(cliTools.map(tool => tool.name).sort(), tools.tools.map(tool => tool.name).sort());
  assert.ok(cliTools.some(tool => tool.name === 'account_plugin_install_preview'));
  const checks = [];
  for (const [name, call] of [['SDK stdio → built MCP → Unix service', mcp], ['built CLI → Unix service', cli]] as const) {
    const writesBefore = nativeMutations.length;
    const plan = await call<ReviewPlan>('account_plugin_install_preview', { pluginId });
    assert.equal(plan.kind, 'plugin'); assert.equal(nativeMutations.length, writesBefore);
    const applied = await call<OperationResult>('plan_apply', { planId: plan.id }); assert.ok(applied.undoId); assert.equal(installed, true);
    const record = JSON.parse(await readFile(join(dataDir, 'operations', applied.undoId, 'operation.json'), 'utf8'));
    assert.equal(record.accountPlugin.status, 'confirmed'); assert.deepEqual(record.steps, []);
    const snapshot = await call<Snapshot>('library_list'); assert.ok(snapshot.packages.flatMap(pack => pack.installations).some(item => item.id === 'fixture-account-root'));
    const removal = await call<ReviewPlan>('skill_action_preview', { installationId: 'fixture-account-root', action: 'remove' });
    const removed = await call<OperationResult>('plan_apply', { planId: removal.id }); assert.ok(removed.undoId); assert.equal(installed, false);
    await call('operation_undo', { operationId: removed.undoId }); assert.equal(installed, true);
    await call('operation_undo', { operationId: applied.undoId }); assert.equal(installed, false);
    assert.equal(nativeMutations.length, writesBefore + 4);
    checks.push({ transport: name, readOnlyPreview: true, install: true, removal: true, removalUndo: true, installUndo: true, structuredResults: true });
  }
  assert.equal(await readFile(config, 'utf8'), '# isolated fixture\n');
  console.log(JSON.stringify({ fixture: 'isolated /private/tmp directory; mock Codex account RPC; no account authentication or mutations', toolCount: tools.tools.length, exactBackendIdentities: true, nativeFilesPreserved: true, checks }, null, 2));
} finally {
  await client.close(); service.stop(); await hub.dispose(); await service.dispose(); await rm(fixture, { recursive: true, force: true });
}
