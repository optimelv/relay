import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createAgentsAdapter } from '../server/agents.js';
import { fingerprint, gitTreeHash } from '../server/files.js';
import { fetchSource } from '../server/github.js';
import { createHub } from '../server/hub.js';

assert.equal(process.platform, 'darwin');
assert.ok(!process.env.CODEX_HOME && !process.env.CLAUDE_CONFIG_DIR);
const base = await mkdtemp('/private/tmp/relay-adoption-native-');
const home = join(base, 'home');
const repository = 'https://github.com/vercel-labs/agent-skills';
const subpath = 'skills/react-view-transitions';
const previousRevision = 'a90fee48240f0c8eaa7c88d310f54b5c57ad2135';
const output = resolve(process.argv[2] || 'artifacts/deepseek-fixes-2026-10-25/adoption-native.json');
const environment = { HOME: home, CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude'), XDG_STATE_HOME: join(base, 'state') };
const previousEnvironment = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
let hub: Awaited<ReturnType<typeof createHub>> | undefined;
const results: unknown[] = [];
try {
  Object.assign(process.env, environment);
  await Promise.all([mkdir(environment.CODEX_HOME, { recursive: true }), mkdir(environment.CLAUDE_CONFIG_DIR, { recursive: true })]);
  const old = await fetchSource(`${repository}/tree/${previousRevision}/${subpath}`, join(base, 'downloads'));
  try {
    const raw = await readFile(join(old.root, subpath, 'SKILL.md'), 'utf8');
    const name = /^name:\s*(.+)$/m.exec(raw)![1];
    const hash = await gitTreeHash(join(old.root, subpath));
    for (const agent of ['codex', 'claude'] as const) {
      const target = join(home, agent === 'codex' ? '.agents' : '.claude', 'skills', 'external-view-transitions');
      await mkdir(dirname(target), { recursive: true });
      await cp(join(old.root, subpath), target, { recursive: true });
    }
    await mkdir(join(environment.XDG_STATE_HOME, 'skills'), { recursive: true });
    await writeFile(join(environment.XDG_STATE_HOME, 'skills', '.skill-lock.json'), JSON.stringify({ version: 3, skills: { [name]: { sourceType: 'github', source: 'vercel-labs/agent-skills', skillPath: `${subpath}/SKILL.md`, skillFolderHash: hash, ref: 'main' } } }));
    hub = await createHub({ home, dataDir: join(base, 'data'), agents: createAgentsAdapter({ home, codexCommand: '/opt/homebrew/bin/codex', claudeCommand: '/opt/homebrew/bin/claude' }) });
    for (const agent of ['codex', 'claude'] as const) {
      const native = (await hub.scan()).packages.flatMap(pack => pack.installations).find(item => item.agent === agent && item.name === name)!;
      assert.ok(native, `${agent} discovers the external copy`);
      assert.ok(native.adoptableSource); assert.equal(native.source, undefined);
      const target = dirname(native.path), before = await fingerprint(target);
      const plan = await hub.previewAction({ installationId: native.id, action: 'adopt' });
      assert.equal(plan.canApply, true); assert.ok(plan.changes?.length);
      const adopted = await hub.applyPlan(plan.id);
      assert.equal(await fingerprint(target), before);
      await hub.undo(adopted.undoId!); assert.equal(await fingerprint(target), before);
      await hub.applyPlan((await hub.previewAction({ installationId: native.id, action: 'adopt' })).id);
      const update = await hub.previewAction({ installationId: native.id, action: 'update' });
      assert.equal(update.canApply, true); assert.equal(update.localModified, false);
      const applied = await hub.applyPlan(update.id);
      assert.notEqual(await gitTreeHash(target), hash);
      await hub.undo(applied.undoId!); assert.equal(await fingerprint(target), before);
      await writeFile(join(target, 'local-proof.txt'), 'keep my local edits');
      const blocked = await hub.previewAction({ installationId: native.id, action: 'update' });
      assert.equal(blocked.canApply, false); assert.equal(blocked.localModified, true);
      assert.equal(await readFile(join(target, 'local-proof.txt'), 'utf8'), 'keep my local edits');
      await hub.discardPlan(blocked.id);
      results.push({ agent, externallyCopied: true, nativeDiscovery: true, receiptVerified: true, adoptWithoutNativeChanges: true, adoptionUndo: true, actualUpstreamUpdate: update.revision, changedFiles: update.changes?.map(change => change.path), updateUndoRestoredNativeBytes: true, localEditsProtected: true });
    }
  } finally { await old.cleanup(); }
  await writeFile(output, JSON.stringify({ at: new Date().toISOString(), isolation: 'Temporary native homes; actual public historical source copied outside Relay, v3 installer-format receipt, live production GitHub updates. No model inference or personal installation changes.', previousRevision, results }, null, 2));
  console.log(JSON.stringify({ passed: true, results, output }));
} finally {
  await hub?.dispose();
  for (const [key, value] of Object.entries(previousEnvironment)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await rm(base, { recursive: true, force: true });
}
