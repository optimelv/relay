import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createHub } from '../server/hub.js';
import { fingerprint, gitTreeHash } from '../server/files.js';
import type { AgentsAdapter } from '../server/agent-contract.js';
import type { Installation, SkillSource } from '../src/shared/types.js';

async function fixture(agent: 'codex' | 'claude', defaultBranch = false) {
  const base = await mkdtemp(join(tmpdir(), 'relay-adopt-'));
  const home = join(base, 'home'), dataDir = join(base, 'data');
  const target = join(home, agent === 'codex' ? '.agents' : '.claude', 'skills', 'unfamiliar');
  const upstream = join(base, 'source');
  const raw = '---\nname: unfamiliar\ndescription: Reconcile orchard irrigation readings.\n---\nNative external copy';
  await mkdir(target, { recursive: true }); await writeFile(join(target, 'SKILL.md'), raw);
  await mkdir(upstream); await cp(target, join(upstream, 'nested'), { recursive: true });
  const lock = join(home, '.agents', '.skill-lock.json'); await mkdir(dirname(lock), { recursive: true });
  await writeFile(lock, JSON.stringify({ version: 3, skills: { unfamiliar: { sourceType: 'github', source: 'new-owner/unfamiliar-suite', skillPath: 'nested/SKILL.md', skillFolderHash: await gitTreeHash(target) } } }));
  const item: Installation = { id: agent, agent, name: 'unfamiliar', description: '', path: join(target, 'SKILL.md'), scope: 'user', enabled: true };
  const agents: AgentsAdapter = { inventory: async () => ({ agents: [], installations: [{ ...item }], warnings: [] }), modeTarget: () => ({ scopeLabel: '', warnings: [] }), setMode: async () => undefined };
  const sourceFetcher = async (_input: string | SkillSource) => {
    const root = await mkdtemp(join(base, 'staging-')); await cp(upstream, root, { recursive: true });
    return { root, repository: 'https://github.com/new-owner/unfamiliar-suite', subpath: typeof _input === 'string' ? 'nested' : _input.subpath, revision: 'b'.repeat(40), trackingRef: defaultBranch ? undefined : 'main', cleanup: () => rm(root, { recursive: true, force: true }) };
  };
  const hub = await createHub({ home, dataDir, agents, sourceFetcher });
  return { hub, base, home, dataDir, item, target, upstream, lock };
}

for (const agent of ['codex', 'claude'] as const) test(`${agent}: externally installed receipt can be adopted, updated and undone without reinstall`, async () => {
  const f = await fixture(agent);
  try {
    const nativeBefore = await fingerprint(f.target);
    let item = (await f.hub.scan()).packages[0].installations[0];
    assert.ok(item.adoptableSource); assert.equal(item.source, undefined);
    await writeFile(join(f.upstream, 'nested', 'reference.txt'), 'new upstream reference');
    const plan = await f.hub.previewAction({ installationId: f.item.id, action: 'adopt' });
    assert.equal(plan.kind, 'adopt'); assert.equal(plan.changes?.length, 1);
    const adopted = await f.hub.applyPlan(plan.id);
    assert.equal(await fingerprint(f.target), nativeBefore);
    item = adopted.snapshot.packages[0].installations[0]; assert.equal(item.source?.trackingRef, 'main');
    assert.equal(item.updateState, 'available');
    await f.hub.undo(adopted.undoId!);
    assert.equal(await fingerprint(f.target), nativeBefore);
    assert.deepEqual(JSON.parse(await readFile(join(f.dataDir, 'library.json'), 'utf8')).records, {});
    const adoptedAgain = await f.hub.applyPlan((await f.hub.previewAction({ installationId: f.item.id, action: 'adopt' })).id);
    const update = await f.hub.previewAction({ installationId: f.item.id, action: 'update' });
    assert.equal(update.canApply, true);
    const applied = await f.hub.applyPlan(update.id);
    assert.equal(await readFile(join(f.target, 'reference.txt'), 'utf8'), 'new upstream reference');
    await f.hub.undo(applied.undoId!); assert.equal(await fingerprint(f.target), nativeBefore);
    await writeFile(join(f.target, 'local.txt'), 'local edits');
    assert.equal((await f.hub.previewAction({ installationId: f.item.id, action: 'update' })).canApply, false);
    assert.ok(adoptedAgain.undoId);
  } finally { await f.hub.dispose(); await rm(f.base, { recursive: true, force: true }); }
});

test('manual scan compares an exact cached external payload and requires review before replacing it', async () => {
  const f = await fixture('codex');
  try {
    await rm(f.lock);
    const original = await fingerprint(f.target);
    const tree = await gitTreeHash(f.target);
    const skill = createHash('sha256').update(await readFile(f.item.path)).digest('hex');
    const repository = 'https://github.com/new-owner/unfamiliar-suite';
    await writeFile(join(f.dataDir, 'package-identity-cache.json'), JSON.stringify({
      version: 2, repositories: { [repository]: { checkedAt: Date.now(), entries: [{ subpath: 'nested', tree, skill }] } },
    }));
    await mkdir(join(f.upstream, '.codex-plugin'));
    await writeFile(join(f.upstream, '.codex-plugin', 'plugin.json'), '{"name":"mixed-skill-source"}');
    await writeFile(join(f.upstream, 'nested', 'reference.txt'), 'New published reference');
    const checked = await f.hub.checkUpdates();
    const item = checked.packages[0].installations[0];
    assert.equal(item.source, undefined);
    assert.deepEqual(item.adoptableSource, { repository, subpath: 'nested', treeHash: tree });
    assert.equal(item.updateState, 'available');
    assert.equal((await f.hub.scan()).packages[0].installations[0].updateState, 'available');
    assert.deepEqual(checked.skillUpdateCheck, { checked: 1, unverified: 0, failures: [] });
    assert.equal(await fingerprint(f.target), original);
    assert.deepEqual(JSON.parse(await readFile(join(f.dataDir, 'library.json'), 'utf8')).records, {});
    const plan = await f.hub.previewAction({ installationId: f.item.id, action: 'update' });
    assert.equal(plan.canApply, true);
    assert.equal(plan.changes?.[0].path, 'reference.txt');
    await writeFile(join(f.target, 'local.txt'), 'keep this local edit');
    await assert.rejects(f.hub.applyPlan(plan.id), /source changed after review/);
    assert.equal(await readFile(join(f.target, 'local.txt'), 'utf8'), 'keep this local edit');
    const skipped = await f.hub.checkUpdates();
    assert.equal(skipped.packages[0].installations[0].updateState, 'unknown');
    assert.deepEqual(skipped.skillUpdateCheck, { checked: 0, unverified: 1, failures: [] });
    await rm(join(f.target, 'local.txt'));
    const localDirectory = join(f.target, 'local-empty-directory');
    await mkdir(localDirectory);
    await assert.rejects(f.hub.previewAction({ installationId: f.item.id, action: 'update' }), /Local directories cannot be verified/);
    await rm(localDirectory, { recursive: true });
    const applied = await f.hub.applyPlan((await f.hub.previewAction({ installationId: f.item.id, action: 'update' })).id);
    assert.equal(await readFile(join(f.target, 'reference.txt'), 'utf8'), 'New published reference');
    await f.hub.undo(applied.undoId!);
    assert.equal(await fingerprint(f.target), original);
    assert.deepEqual(JSON.parse(await readFile(join(f.dataDir, 'library.json'), 'utf8')).records, {});
  } finally { await f.hub.dispose(); await rm(f.base, { recursive: true, force: true }); }
});

test('adoption rejects changed native bytes or replaced receipt after review', async () => {
  const f = await fixture('codex');
  try {
    const plan = await f.hub.previewAction({ installationId: f.item.id, action: 'adopt' });
    await writeFile(join(f.target, 'local.txt'), 'preserve');
    await assert.rejects(f.hub.applyPlan(plan.id), /changed after review/);
    assert.equal(await readFile(join(f.target, 'local.txt'), 'utf8'), 'preserve');
    assert.deepEqual(JSON.parse(await readFile(join(f.dataDir, 'library.json'), 'utf8')).records, {});
  } finally { await f.hub.dispose(); await rm(f.base, { recursive: true, force: true }); }
});

test('public lookup is off by default, persists choice, and local receipt recognition needs no public searches', async () => {
  const f = await fixture('claude');
  try {
    assert.equal((await f.hub.scan()).publicSourceLookup, false);
    const result = await f.hub.agentCall({ tool: 'sources_check', input: {} }) as { sourceDiscovery: string };
    assert.equal(result.sourceDiscovery, 'idle');
    assert.ok((await f.hub.scan()).packages[0].installations[0].adoptableSource);
    await f.hub.agentCall({ tool: 'sources_configure', input: { enabled: true } });
    assert.equal(JSON.parse(await readFile(join(f.dataDir, 'library.json'), 'utf8')).publicSourceLookup, true);
    assert.equal((await f.hub.configureSourceLookup(false)).publicSourceLookup, false);
  } finally { await f.hub.dispose(); await rm(f.base, { recursive: true, force: true }); }
});

test('a replaced verified receipt cannot switch the source after preview', async () => {
  const f = await fixture('claude');
  try {
    const plan = await f.hub.previewAction({ installationId: f.item.id, action: 'adopt' });
    const lock = JSON.parse(await readFile(f.lock, 'utf8'));
    lock.skills.unfamiliar.source = 'other-owner/other-source';
    await writeFile(f.lock, JSON.stringify(lock));
    const before = await fingerprint(f.target);
    await assert.rejects(f.hub.applyPlan(plan.id), /verified source changed/);
    assert.equal(await fingerprint(f.target), before);
  } finally { await f.hub.dispose(); await rm(f.base, { recursive: true, force: true }); }
});

test('Git-origin adoption verifies all bundled files at the origin commit', async () => {
  const f = await fixture('codex');
  try {
    await rm(f.lock);
    const checkout = join(f.home, '.agents', 'skills');
    await mkdir(join(checkout, '.git'), { recursive: true });
    await writeFile(join(checkout, '.git', 'config'), '[remote "origin"]\nurl = https://github.com/new-owner/unfamiliar-suite\n');
    await writeFile(join(checkout, '.git', 'HEAD'), 'a'.repeat(40));
    // The native directory's repository-relative path must match the upstream subtree.
    await cp(join(f.upstream, 'nested'), join(f.upstream, 'unfamiliar'), { recursive: true });
    const before = await fingerprint(f.target);
    const plan = await f.hub.previewAction({ installationId: f.item.id, action: 'adopt' });
    assert.equal(plan.canApply, true);
    await f.hub.discardPlan(plan.id);
    await writeFile(join(f.target, 'local-helper.txt'), 'uncommitted helper');
    await assert.rejects(f.hub.previewAction({ installationId: f.item.id, action: 'adopt' }), /differ from the Git origin/);
    await rm(join(f.target, 'local-helper.txt'));
    assert.equal(await fingerprint(f.target), before);
  } finally { await f.hub.dispose(); await rm(f.base, { recursive: true, force: true }); }
});

test('an older exact GitHub commit can be linked without replacing files or pinning future checks to it', async () => {
  const f = await fixture('codex');
  try {
    await rm(f.lock);
    const original = await fingerprint(f.target);
    await assert.rejects(f.hub.previewAction({ installationId: f.item.id, action: 'adopt' }), /source is unknown/);
    const plan = await f.hub.previewAction({ installationId: f.item.id, action: 'adopt', sourceUrl: 'https://github.com/new-owner/unfamiliar-suite/tree/' + 'a'.repeat(40) + '/nested' });
    assert.equal(plan.canApply, true);
    await writeFile(join(f.target, 'notes.txt'), 'an edit after review');
    await assert.rejects(f.hub.applyPlan(plan.id), /files changed after review/i);
    await rm(join(f.target, 'notes.txt'));
    await f.hub.applyPlan(plan.id);
    assert.equal(await fingerprint(f.target), original);
    await writeFile(join(f.upstream, 'nested', 'new.txt'), 'released');
    assert.equal((await f.hub.checkUpdates()).packages[0].installations[0].updateState, 'available');
  } finally { await f.hub.dispose(); await rm(f.base, { recursive: true, force: true }); }
});

for (const defaultBranch of [true, false]) test(`checking upstream still allows Undo for ${defaultBranch ? 'the default branch' : 'an explicit branch'}`, async () => {
  const f = await fixture('codex', defaultBranch);
  try {
    const plan = await f.hub.previewAction({ installationId: f.item.id, action: 'adopt' });
    const result = await f.hub.applyPlan(plan.id);
    const original = await fingerprint(f.target);
    await writeFile(join(f.upstream, 'nested', 'new.md'), 'new upstream content');
    assert.equal((await f.hub.checkUpdates()).packages[0].updateState, 'available');
    const undone = await f.hub.undo(result.undoId!);
    assert.equal(undone.snapshot.packages[0].installations[0].source, undefined);
    assert.equal(await fingerprint(f.target), original);
  } finally { await f.hub.dispose(); await rm(f.base, { recursive: true, force: true }); }
});
