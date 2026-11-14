import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createAgentsAdapter } from '../server/agents.js';
import { createHub } from '../server/hub.js';
import { watchNativeSkills } from '../server/native-watch.js';
import { startService } from '../server/service.js';
import type { OperationResult, ReviewPlan, Snapshot } from '../src/shared/types.js';

// Real native Codex CLI and Relay service; authored fixtures use OpenAI's documented plugin format.
const exec = promisify(execFile);
const base = await mkdtemp('/private/tmp/relay-codex-plugins-');
const codexHome = join(base, '.codex'); const claudeHome = join(base, '.claude'); const dataDir = join(base, 'relay');
const original = { CODEX_HOME: process.env.CODEX_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, RELAY_DATA_DIR: process.env.RELAY_DATA_DIR };
process.env.CODEX_HOME = codexHome; process.env.CLAUDE_CONFIG_DIR = claudeHome; process.env.RELAY_DATA_DIR = dataDir;
const command = process.env.RELAY_CODEX_COMMAND || '/opt/homebrew/bin/codex';
const receipts: unknown[] = []; const startedAt = new Date().toISOString();
const expectedPackages = ['relay-native-greeting', 'relay-native-empty'].map(name => createHash('sha256').update(`plugin:codex:${name}@relay-native-qa`).digest('hex').slice(0, 24));
let hub: Awaited<ReturnType<typeof createHub>> | undefined; let watcher: ReturnType<typeof watchNativeSkills> | undefined; let service: Awaited<ReturnType<typeof startService>> | undefined;
const client = new Client({ name: 'relay-native-plugin-verification', version: '0.1.0' });
const transport = new StdioClientTransport({ command: process.execPath, args: [resolve(process.env.RELAY_MCP_PATH || '.electron/mcp.cjs')], env: { PATH: process.env.PATH!, RELAY_DATA_DIR: dataDir }, stderr: 'pipe' });
const MCPCalls: string[] = [];
const call = async <T>(name: string, input: Record<string, unknown> = {}): Promise<T> => {
  const result = await client.callTool({ name, arguments: input });
  assert.notEqual(result.isError, true, `Relay MCP fixture tool ${name} failed.`);
  assert.ok(result.structuredContent, `Relay MCP fixture tool ${name} must return structured output.`);
  MCPCalls.push(name); return result.structuredContent as T;
};
let refresh: Promise<unknown> = Promise.resolve(); let closing = false;
const native = async (args: string[], cwd?: string) => {
  const started = Date.now();
  const result = await exec(command, args, { cwd, timeout: 30_000, maxBuffer: 2_000_000 });
  const value = JSON.parse(result.stdout); receipts.push({ command: ['codex', ...args], elapsedMs: Date.now() - started, result: value }); return value;
};
const readMetadata = async () => JSON.parse(await readFile(join(dataDir, 'library.json'), 'utf8'));
try {
  await Promise.all([mkdir(codexHome), mkdir(claudeHome), mkdir(dataDir)]);
  const marketplace = join(base, 'marketplace'); const sourceRoot = join(marketplace, 'plugins');
  await mkdir(join(marketplace, '.agents', 'plugins'), { recursive: true });
  for (const name of ['relay-native-greeting', 'relay-native-empty', 'relay-native-from-hub']) {
    const plugin = join(sourceRoot, name); await mkdir(plugin, { recursive: true });
    await mkdir(join(plugin, '.codex-plugin'));
    await writeFile(join(plugin, '.codex-plugin', 'plugin.json'), JSON.stringify({ name, version: '1.0.0', description: 'Isolated native Relay plugin test.' }));
    if (name !== 'relay-native-empty') {
      await mkdir(join(plugin, 'skills', 'relay-native-hello'), { recursive: true });
      await writeFile(join(plugin, 'skills', 'relay-native-hello', 'SKILL.md'), '---\nname: relay-native-hello\ndescription: Greeting for the isolated Relay native plugin test.\n---\nGreet the user.\n');
    }
  }
  await writeFile(join(marketplace, '.agents', 'plugins', 'marketplace.json'), JSON.stringify({ name: 'relay-native-qa', plugins: ['relay-native-greeting', 'relay-native-empty', 'relay-native-from-hub'].map(name => ({ name, source: { source: 'local', path: `./plugins/${name}` }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity' })) }));
  const agents = createAgentsAdapter({ home: homedir(), codexCommand: command, claudeCommand: '/nonexistent/relay-claude' });
  const changed = () => { if (!closing) refresh = refresh.then(() => hub!.refreshNative()).catch(error => { throw error; }); };
  hub = await createHub({ home: homedir(), dataDir, agents });
  service = await startService(dataDir, request => hub!.agentCall(request), changed);
  await client.connect(transport);
  const MCPTools = await client.listTools();
  assert.ok(MCPTools.tools.some(tool => tool.name === 'descriptions_configure'));
  assert.ok(MCPTools.tools.some(tool => tool.name === 'plugin_install_preview'));
  watcher = watchNativeSkills({ home: homedir(), codexHome, claudeConfigDir: claudeHome }, changed);
  const baseline = await hub.scan();
  assert.ok(!baseline.packages.some(pack => pack.name.endsWith('@relay-native-qa')));
  await native(['plugin', 'marketplace', 'add', marketplace, '--json'], marketplace);
  const emptyMarketSnapshot = await call<Snapshot>('library_list');
  assert.equal(emptyMarketSnapshot.marketplaces?.find(market => market.id === 'codex:relay-native-qa')?.installedPluginCount, 0, 'A newly registered marketplace must be visible before any plugin is installed.');
  for (const name of ['relay-native-greeting', 'relay-native-empty']) await native(['plugin', 'add', `${name}@relay-native-qa`, '--json'], marketplace);
  const installed = await native(['plugin', 'list', '--json'], marketplace);
  const deadline = Date.now() + 30_000;
  let observedBeforeReadAt: string | undefined;
  for (;;) {
    await refresh;
    const metadata = await readMetadata();
    // Plugin rows and their skills must share the exact native name@marketplace identity.
    const memberships = Object.values(metadata.packageMembership || {});
    if (expectedPackages.every(id => memberships.includes(id))) { observedBeforeReadAt = new Date().toISOString(); break; }
    assert.ok(Date.now() < deadline, 'Native watcher did not refresh plugin inventory.');
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const snapshot = await call<Snapshot>('library_list');
  assert.equal(snapshot.selectedProjectId, null, 'MCP reads must preserve the fixture Personal context.');
  const greeting = snapshot.packages.find(pack => pack.name === 'relay-native-greeting@relay-native-qa');
  const empty = snapshot.packages.find(pack => pack.name === 'relay-native-empty@relay-native-qa');
  assert.ok(greeting, 'Real native plugin installation must appear in Relay.'); assert.ok(empty, 'Native plugins with no skills must appear in Relay.');
  assert.equal(greeting.grouping, 'plugin'); assert.equal(empty.grouping, 'plugin');
  assert.equal(greeting.skillCount, 1); assert.equal(empty.skillCount, 0); assert.notEqual(greeting.id, empty.id);
  assert.ok(greeting.installations.every(item => item.pluginId === 'relay-native-greeting@relay-native-qa' && item.path.startsWith(base)));
  assert.ok(empty.installations.every(item => item.pluginId === 'relay-native-empty@relay-native-qa' && item.path.startsWith(base)));
  assert.ok(greeting.installations.some(item => item.path.endsWith('/SKILL.md')));
  assert.ok(empty.installations.every(item => !item.path.endsWith('/SKILL.md')));
  assert.equal(Object.keys((await readMetadata()).records).length, 0, 'Native plugin detection must not gain standalone update authority.');
  const beforeRelayConfig = await readFile(join(codexHome, 'config.toml'));
  const preview = await call<ReviewPlan>('plugin_install_preview', { pluginId: 'relay-native-from-hub@relay-native-qa' });
  assert.equal(preview.canApply, true); assert.deepEqual(await readFile(join(codexHome, 'config.toml')), beforeRelayConfig);
  const applied = await call<OperationResult>('plan_apply', { planId: preview.id }); assert.ok(applied.undoId);
  assert.equal(applied.snapshot.selectedProjectId, null);
  const relayPlugin = applied.snapshot.packages.find(pack => pack.name === 'relay-native-from-hub@relay-native-qa');
  assert.ok(relayPlugin); assert.equal(relayPlugin.skillCount, 1);
  const rootRow = relayPlugin.installations.find(item => item.scope === 'plugin')!;
  const removal = await call<ReviewPlan>('skill_action_preview', { installationId: rootRow.id, action: 'remove' });
  const removed = await call<OperationResult>('plan_apply', { planId: removal.id });
  assert.ok(!removed.snapshot.packages.some(pack => pack.name === relayPlugin.name));
  const restored = await call<OperationResult>('operation_undo', { operationId: removed.undoId! }); assert.ok(restored.snapshot.packages.some(pack => pack.name === relayPlugin.name));
  const undone = await call<OperationResult>('operation_undo', { operationId: applied.undoId! }); assert.ok(!undone.snapshot.packages.some(pack => pack.name === relayPlugin.name));
  assert.deepEqual(await readFile(join(codexHome, 'config.toml')), beforeRelayConfig);
  const vendorPreview = await call<ReviewPlan>('plugin_install_preview', { pluginId: 'appwrite@appwrite', marketplaceSource: 'https://github.com/appwrite/codex-plugin' });
  assert.match(vendorPreview.revision!, /^[a-f0-9]{40}$/); assert.deepEqual(await readFile(join(codexHome, 'config.toml')), beforeRelayConfig);
  const vendorApplied = await call<OperationResult>('plan_apply', { planId: vendorPreview.id });
  assert.equal(vendorApplied.snapshot.selectedProjectId, null);
  const vendorPlugin = vendorApplied.snapshot.packages.find(pack => pack.name === 'appwrite@appwrite'); assert.ok(vendorPlugin);
  assert.equal(vendorPlugin.grouping, 'plugin'); assert.ok(vendorPlugin.skillCount > 0);
  assert.ok(vendorPlugin.installations.every(item => item.path.startsWith(codexHome)));
  const vendorUndo = await call<OperationResult>('operation_undo', { operationId: vendorApplied.undoId! }); assert.ok(!vendorUndo.snapshot.packages.some(pack => pack.name === 'appwrite@appwrite'));
  assert.equal(vendorUndo.snapshot.selectedProjectId, null);
  assert.deepEqual(await readFile(join(codexHome, 'config.toml')), beforeRelayConfig);
  await assert.rejects(readFile(join(codexHome, '.tmp/marketplaces/appwrite/.agents/plugins/marketplace.json')), { code: 'ENOENT' });
  await writeFile(resolve('artifacts/codex-native-plugins-verification.json'), JSON.stringify({ startedAt, completedAt: new Date().toISOString(), observedBeforeReadAt, firstServiceReadAt: snapshot.scannedAt, fixture: base, nativeVersion: (await exec(command, ['--version'])).stdout.trim(), documentation: 'https://developers.openai.com/plugins/build/plugins', nativeInstalled: installed, receipts, plugins: [greeting, empty, relayPlugin, vendorPlugin], relayMCP: { sdk: '2.3.1', toolCount: MCPTools.tools.length, server: '.electron/mcp.cjs', calls: MCPCalls, personalContextPreserved: true, nativePluginPreviewApplyUndo: true }, vendorMarketplace: { source: 'https://github.com/appwrite/codex-plugin', revision: vendorPreview.revision, nativeInstall: true, installUndo: true, MCPToolsInvoked: 0 }, realNativeCLI: true, paidRequests: 0, personalPluginMutations: 0, nativeOutsideInstall: true, relayNativeInstall: true, relayRemoveUndo: true, relayInstallUndo: true, zeroSkillPluginsVisible: true, emptyRegisteredMarketplaceVisible: true }, null, 2) + '\n');
  console.log(JSON.stringify({ nativeOutsideInstall: true, relayNativeInstall: true, relayNativeRemoveUndo: true, relayNativeInstallUndo: true, vendorGitHubNativeInstallUndo: true, relayMCPNativePluginWorkflow: true, exactMarketplaceIdentity: true, zeroSkillPluginsVisible: true, fixture: base }));
} finally {
  closing = true; watcher?.close(); await client.close(); await refresh.catch(() => undefined); await service?.dispose(); await hub?.dispose();
  for (const [key, value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await rm(base, { recursive: true, force: true });
}
