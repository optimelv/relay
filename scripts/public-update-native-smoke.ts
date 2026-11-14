import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createAgentsAdapter } from '../server/agents.js';
import { createDescriptionAgent, type DescribeSkills } from '../server/description-agent.js';
import { fingerprint, gitTreeHash } from '../server/files.js';
import { fetchSource } from '../server/github.js';
import { createHub } from '../server/hub.js';
import type { Snapshot } from '../src/shared/types.js';

// Replay an older *real public* main snapshot; subsequent updates fetch live main.
// No invented upstream files, Git URL rewrites, native inventory or model stubs.
assert.equal(process.platform, 'darwin');
assert.ok(!process.env.CODEX_HOME && !process.env.CLAUDE_CONFIG_DIR);
const repository = 'https://github.com/vercel-labs/agent-skills';
const subpath = 'skills/react-view-transitions';
const oldRevision = 'a90fee48240f0c8eaa7c88d310f54b5c57ad2135';
const url = `${repository}/tree/main/${subpath}`;
const base = await mkdtemp('/private/tmp/relay-public-update-');
const home = join(base, 'home'), realHome = homedir();
const output = resolve(process.argv[2] || 'artifacts/native-lifecycle-2026-10-25/public-update.json');
const environment = { HOME: home, CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude'), XDG_STATE_HOME: join(base, 'state'), DISABLE_TELEMETRY: '1' };
const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
const evidence: Record<string, unknown> = { startedAt: new Date().toISOString(), fixture: base, publicRepository: repository, oldRevision, initialSourceReplay: 'Only initial source selection is controlled: an older verified public commit is installed with main tracking. All update downloads use the production GitHub fetcher against live main. No personal files or credentials copied.', inference: 'Real Codex account for skills installed for both native agents; Claude model execution not claimed.' };
const phases: unknown[] = [], calls: unknown[] = [];
const skillNames = new Set<string>(), builtinNames = new Set<string>();
let hub: Awaited<ReturnType<typeof createHub>> | undefined;
try {
  Object.assign(process.env, environment);
  await mkdir(environment.CODEX_HOME, { recursive: true });
  await mkdir(environment.CLAUDE_CONFIG_DIR, { recursive: true });
  const shim = join(base, 'codex-inference.mjs');
  await writeFile(shim, `#!${process.execPath}\nimport {spawn} from 'node:child_process';\nconst env={...process.env,HOME:${JSON.stringify(realHome)}};\nfor(const k of ['CODEX_HOME','CLAUDE_CONFIG_DIR','XDG_STATE_HOME'])delete env[k];\nconst c=spawn('/opt/homebrew/bin/codex',process.argv.slice(2),{env,stdio:'inherit'});\nc.on('error',()=>process.exit(1));c.on('exit',code=>process.exit(code??1));\n`, { mode: 0o700 });
  const realDescribe = createDescriptionAgent({ home: realHome, codexCommand: shim });
  const describeSkills: DescribeSkills = async (provider, items, signal) => {
    assert.ok(items.every(item => skillNames.has(item.name) || builtinNames.has(item.name)));
    calls.push({ names: items.map(item => item.name), startedAt: new Date().toISOString() });
    return realDescribe(provider, items, signal);
  };
  hub = await createHub({ home, dataDir: join(base, 'data'), agents: createAgentsAdapter({ home, codexCommand: '/opt/homebrew/bin/codex', claudeCommand: '/opt/homebrew/bin/claude' }), describeSkills,
    sourceFetcher: async (input, staging) => {
      const source = await fetchSource(typeof input === 'string' ? `${repository}/tree/${oldRevision}/${subpath}` : input, staging);
      return typeof input === 'string' ? { ...source, trackingRef: 'main' } : source;
    }, catalogSearch: async () => [], repositorySearch: async () => [], historyLookup: async () => undefined });
  const initial = await hub.scan();
  assert.ok(initial.agents.every(agent => agent.available));
  assert.ok(initial.packages.flatMap(pack => pack.installations).every(item => item.path.startsWith(base + '/')));
  for (const pack of initial.packages) for (const item of pack.installations) builtinNames.add(item.name);
  await hub.configureDescriptions({ provider: 'codex' });
  for (const agent of ['codex', 'claude'] as const) {
    const preview = await hub.previewInstall({ url, agent, scope: 'user' });
    assert.equal(preview.revision, oldRevision); assert.equal(preview.canApply, true);
    assert.equal(preview.items?.length, 1); assert.equal(preview.items![0].conflict, false);
    const skillName = preview.items![0].name; skillNames.add(skillName);
    const installed = await hub.applyPlan(preview.id, [preview.items![0].id]);
    const item = installed.snapshot.packages.flatMap(pack => pack.installations).find(item => item.agent === agent && item.name === skillName);
    assert.ok(item && item.path.startsWith(base + '/'));
    const directory = dirname(item.path), oldHash = await gitTreeHash(directory);
    const update = await hub.previewAction({ installationId: item.id, action: 'update' });
    assert.equal(update.canApply, true); assert.equal(update.localModified, false);
    assert.ok(update.changes?.length); assert.notEqual(update.revision, oldRevision);
    const upgraded = await hub.applyPlan(update.id);
    const newHash = await gitTreeHash(directory); assert.notEqual(newHash, oldHash);
    const upgradedItem = upgraded.snapshot.packages.flatMap(pack => pack.installations).find(value => value.id === item.id)!;
    assert.equal(upgradedItem.source?.revision, update.revision);
    assert.equal(upgradedItem.updateState, 'current');
    assert.ok(upgraded.undoId); await hub.undo(upgraded.undoId);
    assert.equal(await gitTreeHash(directory), oldHash);
    const replay = await hub.previewAction({ installationId: item.id, action: 'update' });
    assert.equal(replay.canApply, true); await hub.applyPlan(replay.id);
    assert.equal(await gitTreeHash(directory), newHash);
    const current = await hub.previewAction({ installationId: item.id, action: 'update' });
    assert.equal(current.canApply, false); assert.equal(current.localModified, false);
    await hub.discardPlan(current.id);
    const localEdit = join(directory, 'relay-local-proof.md');
    await writeFile(localEdit, 'Local edits must survive.\n');
    const editedHash = await fingerprint(directory);
    const blocked = await hub.previewAction({ installationId: item.id, action: 'update' });
    assert.equal(blocked.canApply, false); assert.equal(blocked.localModified, true);
    assert.equal(await fingerprint(directory), editedHash);
    await hub.discardPlan(blocked.id); await rm(localEdit);
    phases.push({ agent, installationId: item.id, path: item.path, installedRevision: oldRevision, updatedRevision: update.revision, oldHash, newHash, changedFiles: update.changes?.map(change => ({ path: change.path, status: change.status })), updateUndoRestoredAllFiles: true, currentSourceHasNoUpdateAction: true, localEditsBlocked: true });
  }
  let settled: Snapshot | undefined;
  const deadline = Date.now() + 150_000;
  for (;;) {
    settled = await hub.scan();
    if (settled.descriptions?.error) throw new Error(settled.descriptions.error);
    if (!settled.descriptions?.pending) break;
    assert.ok(Date.now() < deadline, 'Model metadata timed out');
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const targets = settled.packages.flatMap(pack => pack.installations).filter(item => skillNames.has(item.name));
  assert.equal(targets.length, 2);
  for (const item of targets) {
    assert.ok(item.shortDescription?.text && item.classification?.topics.includes('design'));
    assert.ok(item.classification.tags.length > 0);
    const removal = await hub.previewAction({ installationId: item.id, action: 'remove' });
    assert.equal(removal.canApply, true);
    const removed = await hub.applyPlan(removal.id);
    assert.ok(removed.undoId); await hub.undo(removed.undoId);
    assert.ok((await readFile(item.path, 'utf8')).includes('react-view-transitions'));
    const cleanup = await hub.previewAction({ installationId: item.id, action: 'remove' });
    await hub.applyPlan(cleanup.id);
  }
  evidence.metadata = targets.map(item => ({ agent: item.agent, purpose: item.shortDescription, classification: item.classification }));
  assert.ok(!(await hub.scan()).packages.some(pack => pack.installations.some(item => skillNames.has(item.name))));
  evidence.phases = phases; evidence.modelCalls = calls; evidence.status = 'passed';
} catch (error) { evidence.phases = phases; evidence.modelCalls = calls; evidence.status = 'failed'; evidence.error = error instanceof Error ? error.message : String(error); throw error; }
finally {
  await hub?.dispose();
  for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await rm(base, { recursive: true, force: true });
  evidence.cleaned = true; evidence.completedAt = new Date().toISOString();
  evidence.sourceSha256 = createHash('sha256').update(await readFile(new URL(import.meta.url))).digest('hex');
  await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify(evidence, null, 2));
}
