import assert from 'node:assert/strict';
import test from 'node:test';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHub } from '../server/hub.js';
import { fingerprint } from '../server/files.js';
import type { AgentsAdapter } from '../server/agent-contract.js';
import type { Installation, Snapshot } from '../src/shared/types.js';

const body = (version: string) => `---\nname: one\ndescription: Update policy fixture\n---\n${version}\n`;
const pause = (ms = 35) => new Promise(resolve => setTimeout(resolve, ms));
async function fixture(updatePollMs = 60_000) {
  const base = await mkdtemp('/private/tmp/relay-update-policy-');
  const home = join(base, 'home'); const dataDir = join(base, 'data'); const source = join(base, 'source');
  const projectA = join(base, 'project-a'); const projectB = join(base, 'project-b');
  await Promise.all([mkdir(join(source, 'one'), { recursive: true }), mkdir(projectA), mkdir(projectB)]);
  await writeFile(join(source, 'one', 'SKILL.md'), body('old'));
  let fetched = 0; let scanned = 0; let changed = 0; let clock = Date.UTC(2026, 9, 11); let fail = false; let beforeReturn: (() => Promise<void>) | undefined;
  const inputs: unknown[] = [];
  const flags = new Map<string, Partial<Installation>>();
  const agents: AgentsAdapter = {
    inventory: async projectPath => {
      scanned++;
      const installations: Installation[] = [];
      for (const context of [undefined, ...(projectPath ? [projectPath] : [])]) for (const agent of ['codex', 'claude'] as const) {
        const root = join(context || home, agent === 'codex' ? '.agents' : '.claude', 'skills');
        for (const name of await readdir(root).catch(() => [] as string[])) {
          const path = join(root, name, 'SKILL.md');
          try {
            await readFile(path);
            const id = `${agent}:${context || 'personal'}:${name}`;
            installations.push({ id, agent, name, description: '', path, enabled: true, scope: context ? 'project' : 'user', projectPath: context, ...flags.get(id) });
          } catch { /* absent native skill */ }
        }
      }
      return { agents: [], installations, warnings: [] };
    }, modeTarget: () => ({ scopeLabel: 'unused', warnings: [] }), setMode: async () => { throw new Error('Unexpected mode write'); },
  };
  const sourceFetcher = async (input: unknown, staging: string) => {
    // Source discovery is a separate feature; this fixture isolates update fetches.
    if (staging.endsWith('identity-staging')) throw new Error('Identity discovery disabled in update-policy fixture');
    fetched++; inputs.push(input); if (fail) throw new Error('Upstream fixture unavailable');
    const stage = await mkdtemp(join(base, 'stage-')); await cp(source, stage, { recursive: true });
    const trackingRef = typeof input === 'string' && input.includes('/tree/') ? input.split('/tree/')[1].split('/')[0] : typeof input === 'object' && input ? (input as { trackingRef?: string }).trackingRef : undefined;
    if (trackingRef && /^[a-f0-9]{40}$/.test(trackingRef)) await writeFile(join(stage, 'one', 'SKILL.md'), body('old'));
    await beforeReturn?.();
    return { root: stage, repository: 'https://github.com/fixture/skills', revision: 'a'.repeat(40), trackingRef, subpath: '', cleanup: () => rm(stage, { recursive: true, force: true }) };
  };
  const env = { home, dataDir, agents, sourceFetcher: sourceFetcher as never, updateClock: () => clock, updatePollMs, onLibraryChanged: () => changed++ };
  let hub = await createHub(env);
  const install = async (agent: 'codex' | 'claude' = 'codex', projectId?: string, url = 'https://github.com/fixture/skills') => {
    const plan = await hub.previewInstall({ url, agent, scope: projectId ? 'project' : 'user', projectId });
    const applied = await hub.applyPlan(plan.id, [plan.items![0].id]);
    return applied.snapshot.packages.flatMap(pack => pack.installations).find(item => item.agent === agent && (projectId ? item.scope === 'project' : item.scope === 'user'))!;
  };
  return {
    base, home, dataDir, source, projectA, projectB, flags, agents, install, inputs,
    onFetch: (hook: () => Promise<void>) => { beforeReturn = hook; },
    get hub() { return hub; }, get counts() { return { fetched, scanned, changed }; },
    advance: () => { clock += 24 * 60 * 60 * 1000; }, fail: () => { fail = true; },
    changeSource: () => writeFile(join(source, 'one', 'SKILL.md'), body('new')),
    restart: async () => { await hub.dispose(); hub = await createHub(env); },
    cleanup: async () => { await hub.dispose(); await rm(base, { recursive: true, force: true }); },
  };
}
const results = (snapshot: Snapshot) => snapshot.automaticUpdates!.lastRun!.results;

test('default off scheduler does no scans, upstream requests, metadata writes or notifications', async () => {
  const f = await fixture(5); try {
    const initial = f.counts; await pause(); assert.deepEqual(f.counts, initial);
    await assert.rejects(readFile(join(f.dataDir, 'library.json')), /ENOENT/);
    const snapshot = await f.hub.scan(); assert.deepEqual(snapshot.automaticUpdates, { mode: 'off', overrides: {} });
    const before = await readFile(join(f.dataDir, 'library.json')); const count = f.counts;
    await pause(); assert.deepEqual(f.counts, count); assert.deepEqual(await readFile(join(f.dataDir, 'library.json')), before);
    await f.hub.runAutomaticUpdates(); assert.equal(f.counts.fetched, 0); assert.equal(f.counts.changed, 0);
  } finally { await f.cleanup(); }
});

test('exact installation overrides persist, inherit removes them, check only reports available', async () => {
  const f = await fixture(); try {
    const codex = await f.install(); const claude = await f.install('claude');
    await f.changeSource();
    await f.hub.configureUpdates({ mode: 'check', installationId: codex.id });
    const checked = await f.hub.runAutomaticUpdates();
    assert.deepEqual(results(checked).map(item => [item.installationId, item.status]), [[codex.id, 'available']]);
    assert.equal(await readFile(codex.path, 'utf8'), body('old')); assert.equal(await readFile(claude.path, 'utf8'), body('old'));
    await f.restart(); const persisted = await f.hub.scan(); assert.equal(persisted.automaticUpdates!.overrides[codex.id], 'check');
    const inherited = await f.hub.configureUpdates({ mode: 'inherit', installationId: codex.id });
    assert.deepEqual(inherited.automaticUpdates!.overrides, {}); assert.equal(inherited.automaticUpdates!.mode, 'off');
    await assert.rejects(f.hub.configureUpdates({ mode: 'inherit' }), /installationId/);
    await assert.rejects(f.hub.agentCall({ tool: 'updates_configure', input: { mode: 'check', installationId: 'missing' } }), /Installation not found/);
  } finally { await f.cleanup(); }
});

test('auto apply uses full plan, records journal undo and clears consumed undo affordance', async () => {
  const f = await fixture(); try {
    const item = await f.install(); await f.changeSource(); await f.hub.configureUpdates({ mode: 'auto' });
    const updated = await f.hub.runAutomaticUpdates(); const outcome = results(updated)[0];
    assert.equal(outcome.status, 'updated'); assert.ok(outcome.undoId); assert.equal(await readFile(item.path, 'utf8'), body('new'));
    const journal = JSON.parse(await readFile(join(f.dataDir, 'operations', outcome.undoId!, 'operation.json'), 'utf8'));
    assert.equal(journal.kind, 'update'); assert.equal(journal.complete, true);
    const undo = await f.hub.undo(outcome.undoId!); assert.equal(await readFile(item.path, 'utf8'), body('old'));
    assert.equal(results(undo.snapshot)[0].undoId, undefined);
  } finally { await f.cleanup(); }
});

test('local edits block before fetching and preserve every native file', async () => {
  const f = await fixture(); try {
    const item = await f.install(); await writeFile(item.path, body('local edit')); await f.changeSource();
    await f.hub.configureUpdates({ mode: 'auto' }); const before = f.counts.fetched; const hash = await fingerprint(join(item.path, '..'));
    const checked = await f.hub.runAutomaticUpdates(); assert.equal(results(checked)[0].status, 'blocked');
    assert.match(results(checked)[0].message!, /Local files/); assert.equal(f.counts.fetched, before); assert.equal(await fingerprint(join(item.path, '..')), hash);
  } finally { await f.cleanup(); }
});

test('known source without a reliable baseline stays blocked and is never adopted', async () => {
  const f = await fixture(); try {
    const item = await f.install(); await f.hub.dispose();
    const path = join(f.dataDir, 'library.json'); const metadata = JSON.parse(await readFile(path, 'utf8')); delete metadata.records[item.path].baseline;
    metadata.automaticUpdates = { mode: 'auto', overrides: {} }; await writeFile(path, JSON.stringify(metadata));
    const before = f.counts.fetched; await f.restart();
    const snapshot = await f.hub.runAutomaticUpdates(); assert.equal(results(snapshot)[0].status, 'blocked'); assert.equal(f.counts.fetched, before);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).records[item.path].baseline, undefined);
  } finally { await f.cleanup(); }
});

test('runs all registered contexts once, respects per-install off and preserves GUI selection', async () => {
  const f = await fixture(); try {
    const personal = await f.install(); const a = (await f.hub.addProject(f.projectA)).selectedProjectId!; const projectItem = await f.install('codex', a);
    const b = (await f.hub.addProject(f.projectB)).selectedProjectId!; const projectB = await f.install('claude', b);
    await f.hub.configureUpdates({ mode: 'off', installationId: projectB.id, projectId: b });
    await f.hub.scan(a); await f.changeSource(); await f.hub.configureUpdates({ mode: 'auto' });
    const snapshot = await f.hub.agentCall({ tool: 'updates_run', input: {} }) as Snapshot;
    assert.equal(snapshot.selectedProjectId, null); assert.equal((await f.hub.scan()).selectedProjectId, a);
    assert.deepEqual(results(snapshot).map(item => item.installationId).sort(), [personal.id, projectItem.id].sort());
    assert.equal(await readFile(personal.path, 'utf8'), body('new')); assert.equal(await readFile(projectItem.path, 'utf8'), body('new')); assert.equal(await readFile(projectB.path, 'utf8'), body('old'));
    const guiRun = await f.hub.runAutomaticUpdates(); assert.equal(guiRun.selectedProjectId, a);
  } finally { await f.cleanup(); }
});

test('daily scheduled checks survive restart; upstream errors do not spin and next day retries', async () => {
  const f = await fixture(5); try {
    await f.install(); f.fail(); await f.hub.configureUpdates({ mode: 'check' });
    const failed = await f.hub.runAutomaticUpdates(); assert.equal(results(failed)[0].status, 'error'); assert.match(results(failed)[0].message!, /unavailable/);
    const after = f.counts.fetched; await pause(); assert.equal(f.counts.fetched, after);
    const at = failed.automaticUpdates!.lastRun!.at; await f.restart(); await pause(); assert.equal(f.counts.fetched, after);
    assert.equal((await f.hub.scan()).automaticUpdates!.lastRun!.at, at);
    f.advance(); await pause(120); assert.equal(f.counts.fetched, after + 1);
    await pause(); assert.equal(f.counts.fetched, after + 1);
    await f.hub.dispose(); f.advance(); await pause(); assert.equal(f.counts.fetched, after + 1);
  } finally { await f.cleanup(); }
});

test('native plugin, managed, symlink and shared directory ownership remain blocked before upstream work', async () => {
  const f = await fixture(); try {
    const item = await f.install(); await f.hub.configureUpdates({ mode: 'auto' }); const before = f.counts.fetched;
    for (const flag of [{ scope: 'plugin', pluginId: 'fixture' }, { scope: 'managed' }, { readOnlyReason: 'Native-owned skill' }] as Array<Partial<Installation>>) {
      f.flags.set(item.id, flag); const snapshot = await f.hub.runAutomaticUpdates(); assert.equal(results(snapshot)[0].status, 'blocked');
    }
    f.flags.clear();
    const claudeRoot = join(f.home, '.claude', 'skills'); await mkdir(claudeRoot, { recursive: true }); await symlink(join(item.path, '..'), join(claudeRoot, 'one'));
    const shared = await f.hub.runAutomaticUpdates(); assert.ok(results(shared).every(result => result.status === 'blocked'));
    await rm(claudeRoot, { recursive: true });
    const root = join(f.home, '.agents', 'skills'); await rename(root, `${root}-real`); await symlink(`${root}-real`, root);
    const linkedRoot = await f.hub.runAutomaticUpdates(); assert.ok(results(linkedRoot).every(result => result.status === 'blocked'));
    assert.equal(f.counts.fetched, before); assert.equal(await readFile(item.path, 'utf8'), body('old'));
  } finally { await f.cleanup(); }
});


test('pinned tracking refs remain pinned and current without an automatic replacement', async () => {
  const f = await fixture(); try {
    const pin = 'a'.repeat(40); const item = await f.install('codex', undefined, `https://github.com/fixture/skills/tree/${pin}/one`);
    await f.changeSource(); await f.hub.configureUpdates({ mode: 'auto' });
    const snapshot = await f.hub.runAutomaticUpdates(); assert.equal(results(snapshot)[0].status, 'current'); assert.equal(results(snapshot)[0].undoId, undefined);
    assert.equal((f.inputs.at(-1) as { trackingRef: string }).trackingRef, pin); assert.equal(await readFile(item.path, 'utf8'), body('old'));
  } finally { await f.cleanup(); }
});

test('a native edit during upstream preview is rejected by apply recheck and is preserved', async () => {
  const f = await fixture(); try {
    const item = await f.install(); await f.changeSource(); await f.hub.configureUpdates({ mode: 'auto' });
    f.onFetch(() => writeFile(item.path, body('concurrent edit')));
    const snapshot = await f.hub.runAutomaticUpdates(); assert.equal(results(snapshot)[0].status, 'error'); assert.equal(results(snapshot)[0].undoId, undefined);
    assert.match(results(snapshot)[0].message!, /Files changed/); assert.equal(await readFile(item.path, 'utf8'), body('concurrent edit'));
  } finally { await f.cleanup(); }
});

test('failed final view refresh restores the GUI snapshot as well as its selected context', async () => {
  const f = await fixture(); try {
    await f.install(); const a = (await f.hub.addProject(f.projectA)).selectedProjectId!;
    await f.hub.addProject(f.projectB); await f.hub.scan(a); await f.hub.configureUpdates({ mode: 'check' });
    const inventory = f.agents.inventory;
    f.agents.inventory = async projectPath => { if (projectPath === f.projectA) throw new Error('GUI fixture unavailable'); return inventory(projectPath); };
    await assert.rejects(f.hub.runAutomaticUpdates(), /GUI fixture unavailable/);
    await assert.rejects(f.hub.configureUpdates({ mode: 'off' }), /GUI fixture unavailable/);
    const preserved = await f.hub.runAutomaticUpdates();
    assert.equal(preserved.selectedProjectId, a); assert.equal(preserved.automaticUpdates!.mode, 'off');
    assert.ok(results(preserved).some(item => item.installationId === `context:${a}` && item.status === 'error'));
    f.agents.inventory = inventory;
  } finally { await f.cleanup(); }
});


test('shared repository snapshots retain each owner update state through checks, apply and undo', async () => {
  const f = await fixture(); try {
    const codex = await f.install();
    await f.changeSource();
    const claude = await f.install('claude');
    const projectId = (await f.hub.addProject(f.projectA)).selectedProjectId!;
    const edited = await f.install('codex', projectId);
    await writeFile(join(edited.path, '..', 'local-notes.txt'), 'Preserve these local edits');
    const untrackedPath = join(f.home, '.agents', 'skills', 'untracked', 'SKILL.md');
    await mkdir(join(untrackedPath, '..'), { recursive: true });
    await writeFile(untrackedPath, body('untracked installation'));
    const states = (snapshot: Snapshot) => Object.fromEntries(snapshot.packages.flatMap(pack => pack.installations).map(item => [item.id, item.updateState]));
    const checked = await f.hub.checkUpdates();
    assert.equal(states(checked)[codex.id], 'available');
    assert.equal(states(checked)[claude.id], 'current');
    assert.equal(states(checked)[edited.id], 'modified');
    const mixed = checked.packages.find(pack => pack.installations.some(item => item.id === codex.id))!;
    assert.deepEqual(mixed.installations.map(item => item.id).sort(), [codex.id, claude.id, edited.id].sort());
    assert.equal(mixed.updateState, 'modified', 'The legacy aggregate stays compatible without hiding owner states');
    const untracked = checked.packages.flatMap(pack => pack.installations).find(item => item.path === untrackedPath)!;
    assert.equal(untracked.updateState, 'unknown');
    assert.equal(untracked.source, undefined);
    const plan = await f.hub.previewAction({ installationId: codex.id, action: 'update' });
    assert.equal(plan.canApply, true);
    const applied = await f.hub.applyPlan(plan.id);
    assert.equal(states(applied.snapshot)[codex.id], 'current');
    assert.equal(states(applied.snapshot)[claude.id], 'current');
    assert.equal(states(applied.snapshot)[edited.id], 'modified');
    const restored = await f.hub.undo(applied.undoId!);
    assert.equal(states(restored.snapshot)[codex.id], 'available');
    assert.equal(states(restored.snapshot)[claude.id], 'current');
    assert.equal(states(restored.snapshot)[edited.id], 'modified');
    assert.equal(await readFile(join(edited.path, '..', 'local-notes.txt'), 'utf8'), 'Preserve these local edits');
    assert.equal(await readFile(codex.path, 'utf8'), body('old'));
  } finally { await f.cleanup(); }
});

test('one repository check verifies eight distinct skills without eight fetches or rescans', async () => {
  const f = await fixture();
  try {
    for (let n = 2; n <= 8; n++) {
      const dir = join(f.source, 'skill-' + n);
      await mkdir(dir); await writeFile(join(dir, 'SKILL.md'), body(String(n)).replace('name: one', 'name: skill-' + n));
    }
    const plan = await f.hub.previewInstall({ url: 'https://github.com/fixture/skills', agent: 'codex', scope: 'user' });
    await f.hub.applyPlan(plan.id, plan.items!.map(item => item.id));
    await f.changeSource(); await f.hub.configureUpdates({ mode: 'check' });
    let before = f.counts;
    const manual = await f.hub.checkUpdates();
    const counts = () => ({ fetches: f.counts.fetched - before.fetched, scans: f.counts.scanned - before.scanned });
    const first = counts();
    assert.equal(manual.skillUpdateCheck?.checked, 8);
    assert.deepEqual(manual.packages.flatMap(p => p.installations).filter(i => i.updateState === 'available').map(i => i.name), ['one']);
    before = f.counts;
    const run = await f.hub.runAutomaticUpdates();
    const second = counts();
    console.log('8 skills', { manual: first, automatic: second });
    assert.equal(results(run).filter(row => row.status === 'current').length, 7);
    assert.equal(results(run).filter(row => row.status === 'available').length, 1);
    assert.deepEqual(first, { fetches: 1, scans: 2 });
    assert.deepEqual(second, first);
    assert.deepEqual((await readdir(f.base)).filter(file => file.startsWith('stage-')), []);
  } finally { await f.cleanup(); }
});

test('reverting a local edit restores a previously available update, without calling upstream', async () => {
  const f = await fixture();
  try {
    const item = await f.install(); await f.changeSource(); await f.hub.checkUpdates();
    const before = f.counts.fetched;
    await writeFile(item.path, body('edited'));
    assert.equal((await f.hub.scan()).packages[0].updateState, 'modified');
    await writeFile(item.path, body('old'));
    assert.equal((await f.hub.scan()).packages[0].updateState, 'available');
    assert.equal(f.counts.fetched, before);
  } finally { await f.cleanup(); }
});

test('recent undo outlives a second check and restart and stays successful after a failed refresh', async () => {
  const f = await fixture();
  try {
    const item = await f.install(); await f.changeSource();
    await f.hub.configureUpdates({ mode: 'auto' });
    const run = await f.hub.runAutomaticUpdates();
    const id = results(run)[0].undoId!;
    assert.equal(run.recentChanges?.[0].undoId, id);
    f.advance();
    const current = await f.hub.runAutomaticUpdates();
    assert.equal(results(current)[0].undoId, undefined);
    assert.equal(current.recentChanges?.[0].undoId, id);
    await f.restart();
    assert.equal((await f.hub.scan()).recentChanges?.[0].undoId, id);
    const original = f.agents.inventory;
    f.agents.inventory = async () => { throw Error('temporarily offline'); };
    const undo = await f.hub.undo(id);
    assert.match(undo.message, /restored/);
    assert.equal(undo.snapshot.cached, true);
    assert.ok(undo.snapshot.warnings.some(w => /refresh failed/i.test(w)));
    assert.equal(undo.snapshot.recentChanges?.some(c => c.undoId === id), false);
    assert.equal(await readFile(item.path, 'utf8'), body('old'));
    f.agents.inventory = original;
    await assert.rejects(f.hub.undo(id), /cannot be undone/);
    assert.ok(!(await f.hub.scan()).cached);
  } finally { await f.cleanup(); }
});

test('failed cross-device backup cleans up its own partial replacement, preserving existing skills', async t => {
  const { default: fs } = await import('node:fs/promises');
  const { syncBuiltinESMExports } = await import('node:module');
  const f = await fixture();
  const original = fs.rename;
  try {
    const item = await f.install(); await f.changeSource();
    const plan = await f.hub.previewAction({ action: 'update', installationId: item.id });
    const target = join(item.path, '..');
    const mock = t.mock.method(fs, 'rename', async (a: string, b: string) => {
      if (a === target) throw Object.assign(new Error('cross-device backup'), { code: 'EXDEV' });
      await original(a,b);
    });
    syncBuiltinESMExports();
    try { await assert.rejects(f.hub.applyPlan(plan.id), /cross-device/); }
    finally { mock.mock.restore(); syncBuiltinESMExports(); }
    assert.equal(await readFile(item.path, 'utf8'), body('old'));
    assert.deepEqual(await readdir(join(target,'..')), ['one']);
  } finally { await f.cleanup(); }
});

test('project removal history is scoped and personal history is available independently', async () => {
  const f = await fixture();
  try {
    await f.install();
    const projectId = (await f.hub.addProject(f.projectA)).selectedProjectId!;
    const item = await f.install('codex', projectId);
    const plan = await f.hub.previewAction({ action: 'remove', installationId: item.id, projectId });
    assert.equal(plan.targetScope, 'Project / project-a');
    const change = await f.hub.applyPlan(plan.id);
    assert.deepEqual(change.snapshot.recentChanges?.map(row => row.scope), ['Project / project-a', 'Personal']);
    assert.deepEqual((await f.hub.scan(null)).recentChanges?.map(row => row.scope), ['Personal']);
    await f.hub.scan(projectId); await f.hub.undo(change.undoId!);
    assert.equal(await readFile(item.path, 'utf8'), body('old'));
  } finally { await f.cleanup(); }
});
