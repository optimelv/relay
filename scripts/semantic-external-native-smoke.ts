import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createAgentsAdapter } from '../server/agents.js';
import { createDescriptionAgent, type DescribeSkills } from '../server/description-agent.js';
import { createHub } from '../server/hub.js';
import { watchNativeSkills } from '../server/native-watch.js';
import { skillOrganization, type TopicId } from '../src/shared/library-organization.js';
import type { Snapshot } from '../src/shared/types.js';

// Real native discovery and Codex inference; external writes use disposable native-layout homes.
assert.equal(process.platform, 'darwin');
if (process.env.CODEX_HOME || process.env.CLAUDE_CONFIG_DIR) throw new Error('Run without custom native config roots.');
const realHome = homedir(), base = await mkdtemp('/private/tmp/relay-semantic-external-');
const home = join(base, 'home'), dataDir = join(base, 'relay');
const output = resolve(process.argv[2] || 'artifacts/agent-organization-2026-10-22/external-native-live.json');
const environment = { HOME: home, CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude'), XDG_STATE_HOME: join(base, 'state'), DISABLE_TELEMETRY: '1' };
const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
const suffix = randomUUID().slice(0, 8);
type Case = { agent: 'codex' | 'claude'; name: string; description: string; topic: TopicId; purpose: RegExp; path: string };
const fixture = (agent: Case['agent'], name: string, description: string, topic: TopicId, purpose: RegExp): Case => ({ agent, name: `${name}-${suffix}`, description, topic, purpose, path: join(home, agent === 'codex' ? '.agents' : '.claude', 'skills', `${name}-${suffix}`, 'SKILL.md') });
const cases = [
  fixture('codex', 'vesper', 'Compare strontium-isotope ratios in excavated pottery to infer the clay’s geographical origin.', 'research', /isotope|pottery|clay/i),
  fixture('claude', 'tamar', 'Turn Catalan paragraphs into idiomatic English while retaining jokes and the speaker’s tone.', 'writing', /Catalan|English|translat/i),
  fixture('codex', 'kelp', 'Remove microphone pops and room hiss from spoken recordings without altering the voice.', 'media', /pops|hiss|noise|recording/i),
  fixture('claude', 'umber', 'Calculate a corner shop’s break-even sales from its rent, payroll and gross margin.', 'business', /break.even|sales|shop/i),
  fixture('codex', 'css', 'Convert handwritten Japanese haiku into natural English verse, preserving imagery. Do not build websites.', 'writing', /haiku|Japanese|English|translat/i),
  fixture('claude', 'larch', 'A helpful utility.', 'unsorted', /.*/),
];
const bytes = new Map<string, string>();
async function external(item: Case, body = '# Isolated test skill\n') {
  const text = `---\nname: ${item.name}\ndescription: ${JSON.stringify(item.description)}\n---\n${body}`;
  await mkdir(dirname(item.path), { recursive: true }); await writeFile(item.path, text); bytes.set(item.path, text);
}
let hub: Awaited<ReturnType<typeof createHub>> | undefined, watcher: ReturnType<typeof watchNativeSkills> | undefined;
let latest: Snapshot | undefined, failure: unknown, pending = Promise.resolve(), nativeEvents = 0;
const modelCalls: Array<{ names: string[]; startedAt: string; completedAt?: string }> = [];
const builtinNames = new Set<string>();
function refresh() { pending = pending.then(async () => { if (hub) latest = await hub.refreshNative(); }).catch(error => { failure = error; }); }
async function until(label: string, check: () => boolean) {
  const end = Date.now() + 150_000;
  while (!check()) {
    if (failure) throw failure;
    if (latest?.descriptions?.error) throw new Error(latest.descriptions.error);
    assert.ok(Date.now() < end, `Automatic refresh timed out: ${label}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}
const find = (item: Case) => latest?.packages.flatMap(pack => pack.installations).find(value => value.agent === item.agent && value.path === item.path);
function verify(item: Case) {
  const value = find(item); assert.ok(value, `${item.name} must be discovered`);
  assert.ok(value.classification, `${item.name} must have model metadata`);
  assert.ok(skillOrganization(value).topics.includes(item.topic), `${item.name}: expected ${item.topic}`);
  if (item.topic === 'unsorted') { assert.equal(value.shortDescription, undefined); assert.deepEqual(value.classification.topics, []); assert.deepEqual(value.classification.tags, []); }
  else {
    assert.ok(value.shortDescription?.text && item.purpose.test(value.shortDescription.text), `${item.name}: concrete purpose must survive`);
    assert.ok(value.shortDescription.text.length <= 100 && value.shortDescription.text.split(/\s+/).length <= 16);
    assert.ok(!/this skill|helps you|leverage|seamless|\.\.\.|…/i.test(value.shortDescription.text));
    assert.ok(value.classification.tags.length > 0 && value.classification.tags.every(tag => !tag.includes(suffix)));
  }
  return { agent: value.agent, name: value.name, originalDescription: value.description, description: value.shortDescription?.text ?? null, ...value.classification };
}
const evidence: Record<string, unknown> = { startedAt: new Date().toISOString(), fixture: true, nativeInventory: 'Real Codex app-server skills/list; real Claude Code CLI and native files; no inventory stubs', inference: 'Real saved Codex account for skills installed for both agents; no Claude model turn', personalSkillWrites: false };
try {
  Object.assign(process.env, environment);
  await mkdir(environment.CODEX_HOME, { recursive: true }); await mkdir(environment.CLAUDE_CONFIG_DIR, { recursive: true });
  // Only inference uses the real account. Inventory stays isolated; credentials are never copied.
  const shim = join(base, 'codex-inference.mjs');
  await writeFile(shim, `#!${process.execPath}\nimport { spawn } from 'node:child_process';\nconst env = { ...process.env, HOME: ${JSON.stringify(realHome)} };\nfor (const key of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'XDG_STATE_HOME']) delete env[key];\nconst child = spawn(${JSON.stringify(process.env.RELAY_CODEX_COMMAND || '/opt/homebrew/bin/codex')}, process.argv.slice(2), { env, stdio: 'inherit' });\nchild.on('error', () => process.exit(1));\nchild.on('exit', code => process.exit(code ?? 1));\n`, { mode: 0o700 });
  const realDescribe = createDescriptionAgent({ home: realHome, codexCommand: shim });
  const describeSkills: DescribeSkills = async (provider, items, signal) => {
    assert.ok(items.every(item => cases.some(value => value.name === item.name) || builtinNames.has(item.name)), `Unexpected test input: ${items.map(item => item.name).join(', ')}`);
    const call: typeof modelCalls[number] = { names: items.map(item => item.name), startedAt: new Date().toISOString() }; modelCalls.push(call);
    try { const result = await realDescribe(provider, items, signal); call.completedAt = new Date().toISOString(); return result; }
    catch (error) { console.error('Native model test:', error instanceof Error ? error.message : String(error)); throw error; }
  };
  const openHub = () => createHub({ home, dataDir, agents: createAgentsAdapter({ home, codexCommand: '/opt/homebrew/bin/codex', claudeCommand: '/opt/homebrew/bin/claude' }), describeSkills, onLibraryChanged: refresh, catalogSearch: async () => [], repositorySearch: async () => [], historyLookup: async () => undefined });
  hub = await openHub(); latest = await hub.scan();
  for (const pack of latest.packages) for (const item of pack.installations) { assert.ok(item.path.startsWith(base + '/'), 'Inventory must remain inside the disposable home'); builtinNames.add(item.name); }
  evidence.builtinSkills = [...builtinNames];
  latest = await hub.configureDescriptions({ provider: 'codex' });
  assert.ok(latest.agents.every(agent => agent.available), 'Both real native CLIs must be available'); evidence.agents = latest.agents;
  watcher = watchNativeSkills({ home, codexHome: environment.CODEX_HOME, claudeConfigDir: environment.CLAUDE_CONFIG_DIR, stateHome: environment.XDG_STATE_HOME }, () => { nativeEvents++; refresh(); });
  for (const item of cases) await external(item);
  await until('all new skills classified without manual scan', () => cases.every(item => Boolean(find(item)?.classification)) && !latest?.descriptions?.pending);
  evidence.initial = cases.map(verify); evidence.initialNativeEvents = nativeEvents;
  assert.ok(!find(cases[4])!.classification!.topics.includes('design'), 'A misleading CSS name must not override the translation task');
  const old = cases.slice(0, 2).map(item => ({ id: find(item)!.id, text: find(item)!.shortDescription!.text, classification: find(item)!.classification! }));
  const unchanged = cases.slice(2).map(item => ({ item, metadata: verify(item) }));
  cases[0].description = 'Estimate how many monthly subscriptions cover a workshop’s rent, wages and payment fees.'; cases[0].topic = 'business'; cases[0].purpose = /subscription|cost|rent|break.even/i;
  cases[1].description = 'Repair clipped dialogue and remove electrical hum from interview recordings.'; cases[1].topic = 'media'; cases[1].purpose = /clipp|hum|dialogue|recording/i;
  const added = fixture('claude', 'serein', 'Divide a large coding request into bounded agent assignments and reconcile their results.', 'workflow', /agent|task|assign|coding/i); cases.push(added);
  for (const item of [...cases.slice(0, 2), added]) await external(item);
  await until('edited and later installed skills reclassified automatically', () => cases.slice(0, 2).every((item, i) => find(item)?.classification?.generatedAt !== old[i].classification.generatedAt && find(item)?.classification?.topics.includes(item.topic as Exclude<TopicId, 'unsorted'>)) && Boolean(find(added)?.classification) && !latest?.descriptions?.pending);
  evidence.changedAndAdded = [...cases.slice(0, 2), added].map(verify);
  for (const [i, item] of cases.slice(0, 2).entries()) {
    const value = find(item)!; assert.equal(value.id, old[i].id); assert.notEqual(value.shortDescription?.text, old[i].text); assert.notDeepEqual(value.classification?.tags, old[i].classification.tags);
  }
  for (const { item, metadata } of unchanged) assert.deepEqual(verify(item), metadata);
  for (const [path, text] of bytes) assert.equal(await readFile(path, 'utf8'), text, 'Relay must preserve external skill bytes');
  const cachePath = join(dataDir, 'skill-descriptions.json');
  const cacheHash = async () => createHash('sha256').update(await readFile(cachePath)).digest('hex');
  const hash = await cacheHash(), calls = modelCalls.length;
  await pending; await hub.dispose(); hub = undefined; await pending;
  hub = await openHub(); latest = await hub.scan();
  assert.equal(latest.descriptions?.provider, 'codex'); assert.equal(latest.descriptions?.pending, 0);
  cases.forEach(verify); assert.equal(await cacheHash(), hash); assert.equal(modelCalls.length, calls);
  evidence.restartCachePreserved = true; evidence.noRegenerationOnRestart = true;
  // Probe the input boundary: a body-only purpose change does not revise declared metadata.
  const beforeBody = verify(cases[2]), eventsBefore = nativeEvents;
  await external(cases[2], '# Changed body only\nThe actual task is now translating Norwegian poetry into English.\n');
  await until('body-only edit observed by native watcher', () => nativeEvents > eventsBefore);
  await pending; assert.deepEqual(verify(cases[2]), beforeBody); assert.equal(modelCalls.length, calls);
  evidence.bodyOnlyPurposeChange = { observedByWatcher: true, regenerated: false, limitation: 'Organization reads the declared name/description, not the SKILL.md body. Contradictory body-only purpose changes keep the previous metadata.' };
  const metadata = JSON.parse(await readFile(join(dataDir, 'library.json'), 'utf8'));
  assert.equal(Object.keys(metadata.records).length, 0); assert.equal(metadata.packageGroups.length, 0);
  assert.ok(latest.packages.filter(pack => pack.installations.some(item => cases.some(test => test.path === item.path))).every(pack => !pack.source), 'Classification must not invent provenance');
  for (const item of cases) await rm(dirname(item.path), { recursive: true });
  await until('external removals disappear automatically', () => cases.every(item => !find(item)));
  evidence.removedAutomatically = cases.length; evidence.nativeSkillBytesPreserved = true; evidence.relayInstallRecords = 0; evidence.manualGroups = 0;
  evidence.modelCalls = modelCalls; evidence.completedAt = new Date().toISOString();
  evidence.status = 'passed-with-documented-body-only-limit';
  await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify(evidence, null, 2));
} catch (error) {
  evidence.status = 'failed'; evidence.error = error instanceof Error ? error.message : String(error); evidence.modelCalls = modelCalls;
  evidence.lastStatus = latest?.descriptions; evidence.observedNames = latest?.packages.flatMap(pack => pack.installations.map(item => item.name));
  await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(evidence, null, 2) + '\n');
  throw error;
} finally {
  watcher?.close(); await pending; await hub?.dispose(); await pending;
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await rm(base, { recursive: true, force: true });
}
