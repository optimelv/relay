import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createHub } from '../server/hub.js';
import type { ReviewPlan } from '../src/shared/types.js';

async function fixture() {
  const base = await mkdtemp('/private/tmp/relay-discard-');
  const home = join(base, 'home'); const dataDir = join(base, 'data'); const source = join(base, 'source');
  await mkdir(join(home, '.agents', 'skills'), { recursive: true }); await mkdir(join(source, 'one'), { recursive: true });
  const contents = '---\nname: one\ndescription: one\n---\n';
  await writeFile(join(source, 'one', 'SKILL.md'), contents);
  const stages: string[] = []; let failCleanup = false; let cleanupCalls = 0; let scans = 0;
  const hub = await createHub({ home, dataDir,
    agents: { inventory: async () => { scans++; return { agents: [], installations: [], warnings: [] }; }, modeTarget: () => ({ scopeLabel: '', warnings: [] }), setMode: async () => undefined },
    sourceFetcher: async () => {
      const stage = await mkdtemp(join(base, 'stage-')); stages.push(stage); await cp(source, stage, { recursive: true });
      return { root: stage, repository: 'https://github.com/acme/skills', revision: 'a'.repeat(40), subpath: '', cleanup: async () => { cleanupCalls++; if (failCleanup) throw new Error('Fixture cleanup failed'); await rm(stage, { recursive: true, force: true }); } };
    },
  });
  return { hub, base, home, dataDir, stages, contents,
    preview: () => hub.previewInstall({ url: 'https://github.com/acme/skills', agent: 'codex', scope: 'user' }),
    failCleanup: (fail: boolean) => { failCleanup = fail; },
    get cleanupCalls() { return cleanupCalls; }, get scans() { return scans; },
    close: async () => { failCleanup = false; await hub.dispose(); await rm(base, { recursive: true, force: true }); },
  };
}

test('discarding more than 100 reviews removes staging and keeps another client plan usable', async () => {
  const f = await fixture(); try {
    const retained = await f.preview(); const retainedStage = f.stages[0];
    for (let i = 0; i < 110; i++) {
      const plan = await f.preview(); const stage = f.stages.at(-1)!;
      await f.hub.agentCall({ tool: 'plan_discard', input: { planId: plan.id } });
      await assert.rejects(readFile(join(stage, 'one', 'SKILL.md')), /ENOENT/);
      await assert.rejects(f.hub.applyPlan(plan.id, [plan.items![0].id]), /unavailable/);
    }
    assert.equal(f.scans, 0);
    assert.equal(await readFile(join(retainedStage, 'one', 'SKILL.md'), 'utf8'), f.contents);
    const applied = await f.hub.applyPlan(retained.id, [retained.items![0].id]);
    const metadata = await readFile(join(f.dataDir, 'library.json'));
    const before = f.cleanupCalls; const scans = f.scans;
    await f.hub.discardPlan(retained.id);
    await f.hub.agentCall({ tool: 'plan_discard', input: { planId: retained.id } });
    assert.equal(f.cleanupCalls, before); assert.equal(f.scans, scans);
    assert.deepEqual(await readFile(join(f.dataDir, 'library.json')), metadata);
    assert.equal(await readFile(join(f.home, '.agents', 'skills', 'one', 'SKILL.md'), 'utf8'), f.contents);
    const journal = JSON.parse(await readFile(join(f.dataDir, 'operations', applied.undoId!, 'operation.json'), 'utf8'));
    assert.equal(journal.undone, undefined);
    await f.hub.undo(applied.undoId!);
    await assert.rejects(readFile(join(f.home, '.agents', 'skills', 'one', 'SKILL.md')), /ENOENT/);
  } finally { await f.close(); }
});

test('failed cleanup retains the exact plan for retry and invalid IDs cannot clean any source', async () => {
  const f = await fixture(); try {
    const plan = await f.preview(); const other = await f.preview();
    const before = f.cleanupCalls;
    await assert.rejects(f.hub.discardPlan('../../source'));
    await assert.rejects(f.hub.agentCall({ tool: 'plan_discard', input: { planId: f.stages[0] } }));
    assert.equal(f.cleanupCalls, before);
    f.failCleanup(true); await assert.rejects(f.hub.discardPlan(plan.id), /cleanup failed/);
    assert.equal(await readFile(join(f.stages[0], 'one', 'SKILL.md'), 'utf8'), f.contents);
    f.failCleanup(false); await f.hub.discardPlan(plan.id); await f.hub.discardPlan(plan.id);
    assert.equal(f.cleanupCalls, before + 2);
    await assert.rejects(readFile(join(f.stages[0], 'one', 'SKILL.md')), /ENOENT/);
    assert.equal(await readFile(join(f.stages[1], 'one', 'SKILL.md'), 'utf8'), f.contents);
    await f.hub.applyPlan(other.id, [other.items![0].id]);
    assert.equal(await readFile(join(f.home, '.agents', 'skills', 'one', 'SKILL.md'), 'utf8'), f.contents);
  } finally { await f.close(); }
});

test('an agent discard preserves the GUI project and can be repeated after cancellation', async () => {
  const f = await fixture(); try {
    const project = join(f.base, 'project'); await mkdir(project);
    const selected = await f.hub.addProject(project);
    const plan = await f.hub.agentCall({ tool: 'skill_install_preview', input: { url: 'https://github.com/acme/skills', agent: 'codex', scope: 'user' } }) as ReviewPlan;
    const metadata = await readFile(join(f.dataDir, 'library.json')); const scans = f.scans;
    assert.deepEqual(await f.hub.agentCall({ tool: 'plan_discard', input: { planId: plan.id } }), { discarded: true });
    await f.hub.discardPlan(plan.id);
    assert.equal(f.scans, scans); assert.deepEqual(await readFile(join(f.dataDir, 'library.json')), metadata);
    assert.equal((await f.hub.scan()).selectedProjectId, selected.selectedProjectId);
  } finally { await f.close(); }
});
