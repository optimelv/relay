import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { createHook } from 'node:async_hooks';
import { homedir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { callRelay, relayDataDir } from '../server/client.js';
import { createPackageIdentityResolver } from '../server/package-identity.js';
import type { Snapshot } from '../src/shared/types.js';

// Run only after native CLI upgrades finish. Does not start/restart Relay or force source discovery.
const measurements: Array<Record<string, unknown>> = [];
const identityOnly = process.argv.includes('--identity-only');
let personal: Snapshot | undefined = identityOnly ? JSON.parse(await readFile(join(process.cwd(), 'artifacts', 'automatic-native-library.json'), 'utf8')) as Snapshot : undefined;
for (const [label, tool] of identityOnly ? [] : [
  ['first library RPC (existing service)', 'library_list'],
  ['warm library RPC 1', 'library_list'],
  ['warm library RPC 2', 'library_list'],
  ['CLI release check RPC 1 (may populate cache)', 'agent_updates_check'],
  ['CLI release check RPC 2 (cached release)', 'agent_updates_check'],
] as const) {
  const start = performance.now();
  const snapshot = await callRelay({ tool, input: {} }, { autoStart: false }) as Snapshot;
  if (tool === 'library_list') personal = snapshot;
  measurements.push({ label, wallMs: +(performance.now() - start).toFixed(2), packages: snapshot.packages.length,
    installations: snapshot.packages.reduce((sum, pack) => sum + pack.installations.length, 0), skills: snapshot.packages.reduce((sum, pack) => sum + pack.skillCount, 0),
    projects: snapshot.projects.length, warnings: snapshot.warnings });
}
const installations = personal!.packages.flatMap(pack => pack.installations);
const known = new Map(installations.filter(item => item.source).map(item => [item.id, item.source!]));
// shortcut: baseline bundle lives in /private/tmp; preserve a pre-change build again if that file is cleared.
const originalBundle = await readFile('/private/tmp/relay-performance-original-main.cjs', 'utf8');
const cut = originalBundle.lastIndexOf('// server/main.ts\n');
assert.ok(cut > 0 && originalBundle.slice(cut).includes('var mainWindow;'), 'truncate before Electron startup');
assert.ok(originalBundle.includes('async function manifestIdentity(skillPath)'), 'baseline bundle predates identity pass caching');
const require = createRequire(import.meta.url);
const previousResolver = runInNewContext(originalBundle.slice(0, cut) + '\ncreatePackageIdentityResolver;', {
  require: (name: string) => name === 'electron' ? {} : require(name), process, Buffer, console, URL, AbortSignal,
  setTimeout, clearTimeout, setInterval, clearInterval, TextEncoder, TextDecoder,
}) as typeof createPackageIdentityResolver;
let baselineIdentities: string | undefined;
for (const [version, createResolver] of [['original built source', previousResolver], ['current source', createPackageIdentityResolver]] as const) {
  const resolver = createResolver({ home: homedir(), dataDir: relayDataDir(), codexHome: process.env.CODEX_HOME });
  try { for (const cache of ['cold', 'warm']) {
    const label = `${version} personal identity resolution (${cache} reference cache)`;
    let filesystemRequests = 0; const hook = createHook({ init(_id, type) { if (type === 'FSREQPROMISE') filesystemRequests++; } });
    const start = performance.now(); const cpu = process.cpuUsage(); hook.enable();
    try {
      const identities = await resolver.resolve(installations, known); const used = process.cpuUsage(cpu);
      const serialized = JSON.stringify([...identities].sort(([a], [b]) => a.localeCompare(b)));
      if (version === 'original built source') baselineIdentities = serialized;
      else assert.equal(serialized, baselineIdentities, 'same personal inventory must retain every identity and boundary');
      measurements.push({ label, wallMs: +(performance.now() - start).toFixed(2), cpuMs: +((used.user + used.system) / 1000).toFixed(2), filesystemRequests, installations: installations.length, identities: identities.size });
    } finally { hook.disable(); }
  } } finally { resolver.stop(); }
}
const result = { measuredAt: new Date().toISOString(), inventoryScannedAt: personal!.scannedAt,
  mode: identityOnly ? 'cached personal inventory snapshot; current native filesystem read-only; no native CLI or RPC; resolver-only comparison' : 'existing personal Relay service; read-only RPC; no forced sources_check; first RPC is not process-cold startup', measurements };
await writeFile(join(process.cwd(), 'artifacts', identityOnly ? 'performance-personal-identity.json' : process.argv.includes('--after') ? 'performance-native-after.json' : 'performance-native-baseline.json'), JSON.stringify(result, null, 2) + '\n');
process.stdout.write(JSON.stringify(result, null, 2) + '\n');
