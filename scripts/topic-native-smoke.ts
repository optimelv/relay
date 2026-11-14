import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createAgentsAdapter } from '../server/agents.js';
import { createHub } from '../server/hub.js';
import { watchNativeSkills } from '../server/native-watch.js';
import type { Snapshot } from '../src/shared/types.js';

// Real native discovery in disposable homes. No model turns, personal files or Relay installation receipts.
assert.equal(process.platform, 'darwin');
const artifact = resolve('artifacts/topics-2026-10-21/native-topics.json');
const base = await mkdtemp('/private/tmp/relay-native-topics-');
const home = join(base, 'home');
const environment = { HOME: home, CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude'), XDG_STATE_HOME: join(base, 'state'), DISABLE_TELEMETRY: '1' };
const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
Object.assign(process.env, environment);
const suffix = randomUUID().slice(0, 8);
const cases = ['codex', 'claude'].flatMap(agent => [
  { agent, name: `ridge-${agent}-${suffix}`, description: 'Build animations and refine interface transitions.', topic: 'design' },
  { agent, name: `beacon-${agent}-${suffix}`, description: 'Test software and catch regressions.', topic: 'code' },
  { agent, name: `cairn-${agent}-${suffix}`, description: 'A helpful utility.', topic: 'unsorted' },
  { agent, name: `canopy-${agent}-${suffix}`, description: 'A helper for shared collections. Use when creating playlists or finding podcasts.', topic: 'media' },
  { agent, name: `summit-${agent}-${suffix}`, description: 'Parallel divergent ideation for coding agents. Explore decisions from multiple perspectives.', topic: 'workflow' },
  { agent, name: `orbit-${agent}-${suffix}`, description: 'Create visualizations and interactive tools directly in conversation.', topic: 'research' },
].map(item => ({ ...item, path: join(home, agent === 'codex' ? '.agents' : '.claude', 'skills', item.name, 'SKILL.md') })));
const content = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\n---\n# Isolated Relay QA fixture\n`;
let hub: Awaited<ReturnType<typeof createHub>> | undefined;
let watcher: ReturnType<typeof watchNativeSkills> | undefined;
let latest: Snapshot | undefined;
let pending = Promise.resolve();
let scanError: unknown;
async function until(check: () => boolean) {
  const deadline = Date.now() + 45_000;
  while (!check()) {
    if (scanError) throw scanError;
    assert.ok(Date.now() < deadline, 'Automatic native refresh did not observe the expected topics.');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}
try {
  await mkdir(home, { recursive: true });
  await mkdir(environment.CODEX_HOME, { recursive: true });
  await mkdir(environment.CLAUDE_CONFIG_DIR, { recursive: true });
  const agents = createAgentsAdapter({ home, codexCommand: '/opt/homebrew/bin/codex', claudeCommand: '/opt/homebrew/bin/claude' });
  hub = await createHub({ home, dataDir: join(base, 'relay'), agents });
  latest = await hub.scan();
  assert.ok(latest.agents.every(agent => agent.available), 'Both installed CLIs must be available.');
  assert.ok(cases.every(item => !latest!.packages.some(pack => pack.installations.some(install => install.name === item.name))));
  watcher = watchNativeSkills({ home, codexHome: environment.CODEX_HOME, claudeConfigDir: environment.CLAUDE_CONFIG_DIR, stateHome: environment.XDG_STATE_HOME }, () => {
    pending = pending.then(async () => { latest = await hub!.refreshNative(); }).catch(error => { scanError = error; });
  });
  for (const item of cases) { await mkdir(join(item.path, '..'), { recursive: true }); await writeFile(item.path, content(item.name, item.description)); }
  const find = (name: string) => latest!.packages.find(pack => pack.installations.some(item => item.name === name));
  await until(() => cases.every(item => find(item.name)?.organization?.topics[0] === item.topic));
  const added = cases.map(item => ({ agent: item.agent, name: item.name, expected: item.topic, observed: find(item.name)!.organization }));
  for (const item of cases) assert.equal(await readFile(item.path, 'utf8'), content(item.name, item.description));
  const edited = cases.filter(item => item.topic === 'design');
  for (const item of edited) await writeFile(item.path, content(item.name, 'Research scientific evidence and primary sources.'));
  await until(() => edited.every(item => find(item.name)?.organization?.topics[0] === 'research'));
  assert.ok(cases.every(item => !find(item.name)?.source), 'Topics must not fabricate source links.');
  const metadata = JSON.parse(await readFile(join(base, 'relay', 'library.json'), 'utf8'));
  assert.equal(Object.keys(metadata.records).length, 0); assert.equal(metadata.packageGroups.length, 0);
  for (const item of cases) await rm(item.path);
  await until(() => cases.every(item => !find(item.name)));
  await mkdir(join(artifact, '..'), { recursive: true });
  await writeFile(artifact, JSON.stringify({ at: new Date().toISOString(), fixture: true, native: { codex: 'Real codex app-server skills/list', claude: 'Real CLI availability and native directory discovery; no model turn' }, agents: latest.agents, added, edited: edited.map(item => ({ agent: item.agent, observed: 'research' })), removed: cases.length, automaticWatchRefresh: true, relayInstallRecords: 0, manualGroups: 0, nativeSkillBytesPreserved: true, privateSkillContentUploaded: false }, null, 2));
  console.log(`Native topic smoke passed: ${cases.length} unknown external skills, both agents, automatic arrival/edit/removal, unchanged bytes and no invented sources.`);
} finally {
  watcher?.close(); await pending; await hub?.dispose();
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await rm(base, { recursive: true, force: true });
}
