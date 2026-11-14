import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { access, readdir, realpath, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// Read-only comparison. Never persist raw native configuration or skill instructions.
const exec = promisify(execFile);
const run = async (command, args) => (await exec(command, args, { timeout: 60000, maxBuffer: 16 * 1024 * 1024 })).stdout;
const parse = text => { try { return JSON.parse(text); } catch { return JSON.parse(text.slice(text.lastIndexOf('\n[') + 1)); } };
const canonical = path => realpath(path).catch(() => resolve(path));
async function nativeCodexInventory() {
  return new Promise((resolveResult, reject) => {
    const child = spawn('/opt/homebrew/bin/codex', ['app-server', '--stdio'], { detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let buffer = ''; let settled = false; const result = {}; const pending = new Set([2,3]);
    const finish = (error, value) => { if (settled) return; settled = true; clearTimeout(timer); try { process.kill(-child.pid, 'SIGTERM'); } catch {} error ? reject(error) : resolveResult(value); };
    const timer = setTimeout(() => finish(new Error('Native Codex skills inventory timed out')), 15000);
    child.on('error', error => finish(error)); child.on('close', () => finish(new Error('Native Codex skills inventory closed'))); child.stderr.on('data', () => {});
    child.stdin.on('error', error => finish(error));
    child.stdout.on('data', chunk => { buffer += chunk; if (buffer.length > 2_000_000) return finish(new Error('Native inventory too large')); for (;;) { const newline = buffer.indexOf('\n'); if (newline < 0) break; const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1); let message; try { message = JSON.parse(line); } catch { continue; } if (message.id === 1) { if (message.error) return finish(new Error('Codex initialization failed')); child.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n'); child.stdin.write(JSON.stringify({ id: 2, method: 'skills/list', params: { cwds: [homedir()], forceReload: true } }) + '\n'); child.stdin.write(JSON.stringify({ id: 3, method: 'plugin/installed', params: { cwds: [homedir()] } }) + '\n'); } if (message.id === 2 || message.id === 3) { if (message.error) return finish(new Error('Codex native inventory failed')); result[message.id === 2 ? 'skills' : 'installed'] = message.result; pending.delete(message.id); if (!pending.size) return finish(undefined, result); } } });
    child.stdin.write(JSON.stringify({ id: 1, method: 'initialize', params: { clientInfo: { name: 'relay-read-only-qa', version: '0.1.0' }, capabilities: { experimentalApi: true } } }) + '\n');
  });
}
async function directSkills(root) {
  const found = [];
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const path = join(root, entry.name, 'SKILL.md');
    try { await access(path); found.push(path); } catch {}
  }
  return found;
}
const snapshot = parse(await run(process.execPath, ['.electron/cli.cjs', 'library_list', '{}']));
await writeFile('artifacts/recognition-personal-rows.json', JSON.stringify({ at: new Date().toISOString(), agents: snapshot.agents, packages: snapshot.packages.map(pack => ({ name: pack.name, grouping: pack.grouping, source: pack.source, sourceCandidates: pack.sourceCandidates, installations: pack.installations.map(item => ({ id: item.id, agent: item.agent, name: item.name, path: item.path, scope: item.scope, pluginId: item.pluginId, enabled: item.enabled })) })), warnings: snapshot.warnings }, null, 2) + '\n');
const responses = [];
const codexNative = await nativeCodexInventory();
assert.deepEqual(codexNative.installed.marketplaceLoadErrors, [], 'Native account inventory has marketplace errors');
const accountMarkets = codexNative.installed.marketplaces.filter(market => market.path === null || market.plugins.some(plugin => plugin.source?.type === 'remote'));
assert.ok(accountMarkets.length, 'Account inventory is unavailable; do not claim complete coverage');
for (const [agent, command] of [['codex', '/opt/homebrew/bin/codex'], ['claude', '/opt/homebrew/bin/claude']]) {
  const markets = parse(await run(command, ['plugin', 'marketplace', 'list', '--json']));
  const nativeMarkets = Array.isArray(markets) ? markets : [...markets.marketplaces, ...accountMarkets.filter(market => !markets.marketplaces.some(local => local.name === market.name))];
  const nativePlugins = agent === 'codex'
    ? (await Promise.all(markets.marketplaces.map(async market => parse(await run(command, ['plugin', 'list', '--json', '--marketplace', market.name])).installed.filter(item => item.installed === true)))).flat()
    : parse(await run(command, ['plugin', 'list', '--json']));
  if (agent === 'codex') for (const market of accountMarkets) for (const item of market.plugins.filter(plugin => plugin.installed === true && plugin.source?.type === 'remote')) { const found = nativePlugins.findIndex(plugin => (plugin.pluginId || plugin.id) === item.id); if (found >= 0) nativePlugins.splice(found, 1); nativePlugins.push({ ...item, pluginId: item.id }); }
  const relayRows = snapshot.packages.flatMap(pack => pack.installations).filter(item => item.agent === agent);
  const nativeSkillPaths = agent === 'codex' ? codexNative.skills.data.flatMap(item => item.skills).map(skill => skill.path) : [
    ...await directSkills(join(homedir(), '.claude', 'skills')),
    ...(await Promise.all(nativePlugins.map(plugin => directSkills(join(plugin.installPath, 'skills'))))).flat(),
  ];
  const relaySkillPaths = new Set(await Promise.all(relayRows.filter(item => item.path.endsWith('/SKILL.md')).map(item => canonical(item.path))));
  const missingNativeSkills = [];
  for (const path of nativeSkillPaths) if (!relaySkillPaths.has(await canonical(path))) missingNativeSkills.push(path);
  assert.deepEqual(missingNativeSkills, [], `${agent}: native skill document omitted by Relay`);
  const rootRows = relayRows.filter(item => item.scope === 'plugin' && !item.path.endsWith('/SKILL.md'));
  const ids = new Set(rootRows.map(item => item.pluginId));
  const missingPlugins = nativePlugins.filter(item => !ids.has(item.pluginId || item.id)).map(item => item.pluginId || item.id);
  const missingMarketplaces = nativeMarkets.filter(market => !snapshot.marketplaces?.some(item => item.agent === agent && item.name === market.name)).map(market => market.name);
  responses.push({ agent, version: snapshot.agents.find(item => item.id === agent)?.version, coverage: agent === 'codex' ? 'Native skills/list, configured marketplace CLI and authoritative account plugin/installed' : 'Native plugin/marketplace CLI plus documented skill directories', nativePlugins: nativePlugins.length, relayPluginRoots: rootRows.length, nativeSkillPathsCompared: nativeSkillPaths.length, missingNativeSkills, missingPlugins, missingMarketplaces, marketplaceKeys: nativeMarkets.map(item => Object.keys(item).sort()), marketplaces: nativeMarkets.map(item => ({ name: item.name, sourceKind: typeof item.source === 'object' ? item.source?.source : typeof item.source, rootAvailable: typeof (item.root || item.installLocation) === 'string', pluginCount: nativePlugins.filter(plugin => (plugin.pluginId || plugin.id)?.endsWith(`@${item.name}`)).length })), skillRows: relayRows.filter(item => item.path.endsWith('/SKILL.md')).length });
  assert.deepEqual(missingPlugins, [], `${agent}: native installed plugin omitted by Relay`);
  assert.deepEqual(missingMarketplaces, [], `${agent}: native registered marketplace omitted by Relay`);
}
const rows = snapshot.packages.flatMap(pack => pack.installations);
const evidence = { at: new Date().toISOString(), context: 'Personal', agentFilesWritten: 0, packages: snapshot.packages.length, distinctSkills: snapshot.packages.reduce((n, pack) => n + pack.skillCount, 0), installationRows: rows.length, uniqueSkillFiles: new Set(await Promise.all(rows.filter(item => item.path.endsWith('/SKILL.md')).map(item => canonical(item.path)))).size, plugins: responses, groupingCounts: Object.fromEntries(['repository', 'plugin', 'managed', 'local', 'standalone'].map(kind => [kind, snapshot.packages.filter(pack => pack.grouping === kind).length])), unresolved: snapshot.packages.filter(pack => pack.grouping === 'standalone').map(pack => ({ name: pack.name, skillCount: pack.skillCount, installations: pack.installations.length, hasCandidates: Boolean(pack.sourceCandidates?.length) })), warnings: snapshot.warnings, sourceDiscovery: snapshot.sourceDiscovery, relayMarketplaces: snapshot.marketplaces?.map(item => ({ agent: item.agent, name: item.name, installedPluginCount: item.installedPluginCount })) };
await writeFile('artifacts/recognition-live-audit.json', JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify(evidence, null, 2));
