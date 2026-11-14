import assert from 'node:assert/strict';
import { createHook } from 'node:async_hooks';
import { chmod, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createHub } from '../server/hub.js';
import { createAgentUpdater } from '../server/agent-updates.js';
import { callRelay } from '../server/client.js';
import { startService } from '../server/service.js';
import { createPackageIdentityResolver } from '../server/package-identity.js';
import type { Installation } from '../src/shared/types.js';

// Synthetic fixtures isolate library work; they are not the user's native inventory.
const fixture = await mkdtemp('/private/tmp/relay-performance-');
const measurements: Array<Record<string, unknown>> = [];
async function measure(label: string, task: () => Promise<unknown>) {
  let filesystemRequests = 0;
  const hook = createHook({ init(_id, type) { if (type === 'FSREQPROMISE') filesystemRequests++; } });
  const cpu = process.cpuUsage(); const start = performance.now(); hook.enable();
  try { return await task(); }
  finally {
    hook.disable(); const used = process.cpuUsage(cpu);
    measurements.push({ label, wallMs: +(performance.now() - start).toFixed(2), cpuMs: +((used.user + used.system) / 1000).toFixed(2), filesystemRequests });
  }
}
try {
  const home = join(fixture, 'home'); await mkdir(home);
  const skill = join(fixture, 'plugin', 'skills', 'tool', 'SKILL.md');
  await mkdir(join(fixture, 'plugin', 'skills', 'tool'), { recursive: true });
  await mkdir(join(fixture, 'plugin', '.claude-plugin')); await writeFile(join(fixture, 'plugin', '.claude-plugin', 'plugin.json'), '{"name":"fixture"}');
  await writeFile(skill, '---\nname: fixture-tool\ndescription: Fixture\n---\n');
  const commands = { codex: join(fixture, 'codex'), claude: join(fixture, 'claude') };
  for (const command of Object.values(commands)) { await writeFile(command, 'fixture executable never invoked'); await chmod(command, 0o700); }
  for (const count of [1000, 5000]) {
    let inventoryCalls = 0; let versionRuns = 0; let latestCalls = 0;
    const updater = createAgentUpdater({ home, codexCommand: commands.codex, claudeCommand: commands.claude, platform: 'darwin',
      managedSettingsPath: join(fixture, 'managed-settings.json'),
      run: async () => { versionRuns++; return { stdout: '1.0.0', stderr: '', code: 0 }; },
      latest: async () => { latestCalls++; return '1.0.0'; },
    });
    await measure(`synthetic ${count}: initial CLI release check (mocked versions/network)`, () => updater.check());
    await measure(`synthetic ${count}: cached CLI release check alone`, () => updater.check());
    const installations: Installation[] = Array.from({ length: count }, (_, i) => ({ id: `fixture-${i}`, agent: 'claude', name: `fixture-${i}`, description: '', path: skill, scope: 'plugin', enabled: true, pluginId: `fixture-${i}` }));
    const hub = await createHub({ home, dataDir: join(fixture, `hub-${count}`),
      agents: { inventory: async () => { inventoryCalls++; return { agents: [], installations: installations.map(item => ({ ...item })), warnings: [] }; }, modeTarget: () => ({ scopeLabel: 'fixture', warnings: [] }), setMode: async () => { throw Error('read-only fixture'); } },
      agentUpdater: updater,
    });
    try {
      const cold = await measure(`synthetic ${count} unique plugin packages: cold scan`, () => hub.scan()) as { packages: unknown[] };
      assert.equal(cold.packages.length, count);
      await measure(`synthetic ${count} unique plugin packages: warm scan`, () => hub.scan());
      await measure(`synthetic ${count} unique plugin packages: cached CLI release check through hub`, () => hub.checkAgentUpdates());
      if (process.argv.includes('--cli-cache')) {
        const calls = inventoryCalls; const dataDir = join(fixture, `hub-${count}`);
        const service = await startService(dataDir, request => hub.agentCall(request), () => undefined);
        try {
          const result = await measure(`synthetic ${count} unique plugin packages: cached CLI release check RPC`, () => callRelay({ tool: 'agent_updates_check', input: {} }, { dataDir, autoStart: false })) as { packages: unknown[] };
          assert.equal(result.packages.length, count); assert.equal(inventoryCalls, calls);
        } finally { await service.dispose(); }
      }
      measurements.push({ label: `synthetic ${count} counters`, inventoryCalls, versionRuns, latestCalls });
      assert.equal(versionRuns, 2); assert.equal(latestCalls, 2);
    } finally { await hub.dispose(); }
  }
  for (const count of [100, 500]) {
    const root = join(home, '.agents', `standalone-${count}`); const installations: Installation[] = [];
    for (let i = 0; i < count; i++) {
      const dir = join(root, `tool-${i}`); await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'SKILL.md'), `---\nname: tool-${i}\ndescription: Fixture\n---\nPayload ${i}\n`);
      await writeFile(join(dir, 'payload.txt'), 'x'.repeat(1024));
      installations.push({ id: `tool-${i}`, agent: 'codex', name: `tool-${i}`, description: '', path: join(dir, 'SKILL.md'), scope: 'user', enabled: true });
    }
    const resolver = createPackageIdentityResolver({ home, dataDir: join(fixture, `identity-${count}`) });
    try {
      await measure(`synthetic ${count} standalone skills: cold identity resolution`, () => resolver.resolve(installations, new Map()));
      await measure(`synthetic ${count} standalone skills: warm identity resolution`, () => resolver.resolve(installations, new Map()));
    } finally { resolver.stop(); }
  }
  const result = { measuredAt: new Date().toISOString(), fixture: 'isolated synthetic; all network providers absent; no native CLI invoked', measurements };
  const output = process.argv.includes('--cli-cache') ? 'performance-fixture-cli-cache-after.json' : process.argv.includes('--membership') ? 'performance-fixture-membership-after.json' : process.argv.includes('--after') ? 'performance-fixture-after.json' : 'performance-fixture-baseline.json';
  await writeFile(join(process.cwd(), 'artifacts', output), JSON.stringify(result, null, 2) + '\n');
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} finally { await rm(fixture, { recursive: true, force: true }); }
