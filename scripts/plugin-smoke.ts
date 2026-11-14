import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createAgentsAdapter } from '../server/agents.js';
import { createHub } from '../server/hub.js';
const fixture = await mkdtemp('/private/tmp/relay-plugin-');
process.env.CLAUDE_CONFIG_DIR = join(fixture, '.claude');
process.env.CODEX_HOME = join(fixture, '.codex');
const market = join(fixture, 'market');
const exec = promisify(execFile);
try {
  await Promise.all([mkdir(join(market, '.claude-plugin'), { recursive: true }), mkdir(join(market, 'plugin', '.claude-plugin'), { recursive: true }), mkdir(process.env.CODEX_HOME)]);
  await writeFile(join(market, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'relay-mvp-smoke', owner: { name: 'Relay' }, plugins: [{ name: 'relay-test', source: './plugin', description: 'Isolated test plugin' }] }));
  await writeFile(join(market, 'plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'relay-test', version: '0.1.0', description: 'Isolated test plugin' }));
  await exec('claude', ['plugin', 'marketplace', 'add', market], { timeout: 15000 });
  await exec('claude', ['plugin', 'install', 'relay-test@relay-mvp-smoke', '--scope', 'user'], { timeout: 15000 });
  const hub = await createHub({ home: fixture, dataDir: join(fixture, 'hub'), agents: createAgentsAdapter({ home: fixture }) });
  try {
    const snapshot = await hub.scan();
    const plugin = snapshot.packages.flatMap(p => p.installations).find(i => i.pluginId === 'relay-test@relay-mvp-smoke');
    assert.ok(plugin);
    const plan = await hub.previewAction({ installationId: plugin.id, action: 'mode', mode: 'off', settingScope: 'user' });
    const off = await hub.applyPlan(plan.id);
    assert.equal(off.snapshot.packages.flatMap(p => p.installations).find(i => i.id === plugin.id)?.enabled, false);
    const restored = await hub.undo(off.undoId!);
    assert.equal(restored.snapshot.packages.flatMap(p => p.installations).find(i => i.id === plugin.id)?.enabled, true);
    console.log(JSON.stringify({ nativeClaudePluginDisable: true, undo: true, isolatedConfig: process.env.CLAUDE_CONFIG_DIR }));
  } finally { await hub.dispose(); }
} finally { await rm(fixture, { recursive: true, force: true }); }
