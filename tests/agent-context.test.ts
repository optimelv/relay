import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHub } from '../server/hub.js';
import type { AgentsAdapter } from '../server/agent-contract.js';
import type { ReviewPlan, Snapshot } from '../src/shared/types.js';

const skill = (name: string) => `---\nname: ${name}\ndescription: ${name}\n---\n`;

async function fixture() {
  const base = await mkdtemp(join(tmpdir(), 'relay-agent-context-'));
  const home = join(base, 'home'); const dataDir = join(base, 'data'); const source = join(base, 'source');
  const projectA = join(base, 'project-a'); const projectB = join(base, 'project-b');
  await Promise.all([mkdir(join(home, '.agents', 'skills'), { recursive: true }), mkdir(projectA), mkdir(projectB), mkdir(join(source, 'one'), { recursive: true })]);
  await writeFile(join(source, 'one', 'SKILL.md'), skill('one'));
  const inventoryCalls: Array<string | undefined> = [];
  const agents: AgentsAdapter = {
    inventory: async (projectPath) => {
      inventoryCalls.push(projectPath);
      return { agents: [{ id: 'codex', name: 'Codex', available: true }], installations: [], warnings: [] };
    },
    modeTarget: () => ({ scopeLabel: 'unused', warnings: [] }),
    setMode: async () => undefined,
  };
  const sourceFetcher = async (input: string) => {
    if (input === 'https://github.com/acme/fail') throw new Error('staging failed');
    await new Promise((resolve) => setTimeout(resolve, 10));
    const stage = await mkdtemp(join(base, 'stage-')); await cp(source, stage, { recursive: true });
    return { root: stage, repository: 'https://github.com/acme/skills', revision: 'a'.repeat(40), subpath: '', cleanup: () => rm(stage, { recursive: true, force: true }) };
  };
  return { base, home, dataDir, source, projectA, projectB, agents, sourceFetcher, inventoryCalls };
}

async function selectProjectA(hub: Awaited<ReturnType<typeof createHub>>, projectA: string) {
  const snapshot = await hub.addProject(projectA);
  const project = snapshot.projects.find((item) => item.name === 'project-a');
  assert.ok(project);
  return project;
}

test('agent personal/project reads, previews and failures preserve the GUI project selection', async () => {
  const f = await fixture(); try {
    const hub = await createHub({ ...f, sourceFetcher: f.sourceFetcher as never });
    const projectA = await selectProjectA(hub, f.projectA);
    const personal = await hub.agentCall({ tool: 'library_list', input: {} }) as Snapshot;
    assert.equal(personal.selectedProjectId, null);
    assert.equal((await hub.scan()).selectedProjectId, projectA.id);

    const projectList = await hub.agentCall({ tool: 'library_list', input: { projectPath: f.projectB } }) as Snapshot;
    assert.equal(projectList.projects.some(project => project.name === 'project-b'), false);
    assert.ok(projectList.selectedProjectId);
    const projectB = { path: await realpath(f.projectB) };
    assert.equal(JSON.parse(await readFile(join(f.dataDir, 'library.json'), 'utf8')).projects.some((project: any) => project.path === f.projectB), false);
    assert.equal((await hub.scan()).selectedProjectId, projectA.id);

    const preview = await hub.agentCall({ tool: 'skill_install_preview', input: { projectPath: f.projectB, url: 'https://github.com/acme/skills', agent: 'codex', scope: 'project' } }) as ReviewPlan;
    assert.equal(preview.items?.[0]?.destination, join(projectB.path, '.agents', 'skills', 'one'));
    assert.equal((await hub.scan()).selectedProjectId, projectA.id);

    await assert.rejects(hub.agentCall({ tool: 'skill_install_preview', input: { projectPath: f.projectB, url: 'https://github.com/acme/fail', agent: 'codex', scope: 'project' } }), /staging failed/);
    assert.equal((await hub.scan()).selectedProjectId, projectA.id);
    await assert.rejects(hub.agentCall({ tool: 'skill_action_preview', input: { projectPath: f.projectB, installationId: 'not-needed', action: 'mode', mode: 'off' } }), /settingScope/);
    assert.equal((await hub.scan()).selectedProjectId, projectA.id);
  } finally { await rm(f.base, { recursive: true, force: true }); }
});

test('an agent apply pins the previewed project even after the GUI context changes', async () => {
  const f = await fixture(); try {
    const hub = await createHub({ ...f, sourceFetcher: f.sourceFetcher as never });
    const projectA = await selectProjectA(hub, f.projectA);
    const preview = await hub.agentCall({ tool: 'skill_install_preview', input: { projectPath: f.projectB, url: 'https://github.com/acme/skills', agent: 'codex', scope: 'project' } }) as ReviewPlan;
    await hub.scan(projectA.id);
    await assert.rejects(hub.agentCall({ tool: 'plan_apply', input: { planId: preview.id } }), /item IDs|itemIds|Select at least one/i);
    const applied = await hub.agentCall({ tool: 'plan_apply', input: { planId: preview.id, itemIds: [preview.items![0]!.id] } }) as { snapshot: Snapshot };
    assert.ok(applied.snapshot.selectedProjectId);
    assert.equal(applied.snapshot.projects.some(project => project.path === f.projectB), false);
    assert.equal(await readFile(join(f.projectB, '.agents', 'skills', 'one', 'SKILL.md'), 'utf8'), skill('one'));
    await assert.rejects(readFile(join(f.projectA, '.agents', 'skills', 'one', 'SKILL.md')));
    const snapshot = await hub.scan();
    assert.equal(snapshot.selectedProjectId, projectA.id);
    assert.ok(f.inventoryCalls.includes(await realpath(f.projectB)));
    assert.equal(snapshot.projects.some(project => project.path === f.projectB), false);
  } finally { await rm(f.base, { recursive: true, force: true }); }
});

test('a GUI install pins its selected destination when it differs from the current project', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    hub = await createHub({ ...f, sourceFetcher: f.sourceFetcher as never });
    const projectA = await selectProjectA(hub, f.projectA);
    const projectB = (await hub.addProject(f.projectB)).projects.find(item => item.name === 'project-b')!;
    await hub.scan(projectA.id);
    const plan = await hub.previewInstall({ url: 'https://github.com/acme/skills', agent: 'codex', scope: 'project', projectId: projectB.id });
    const applied = await hub.applyPlan(plan.id, [plan.items![0].id]);
    assert.equal(applied.snapshot.selectedProjectId, projectB.id);
    assert.equal(f.inventoryCalls.at(-1), projectB.path);
    assert.equal(await readFile(join(projectB.path, '.agents', 'skills', 'one', 'SKILL.md'), 'utf8'), skill('one'));
    await assert.rejects(readFile(join(projectA.path, '.agents', 'skills', 'one', 'SKILL.md')), /ENOENT/);
  } finally { await hub?.dispose(); await rm(f.base, { recursive: true, force: true }); }
});

test('concurrent agent collection calls are serialized without losing either collection', async () => {
  const f = await fixture(); try {
    const hub = await createHub({ ...f, sourceFetcher: f.sourceFetcher as never });
    const projectA = await selectProjectA(hub, f.projectA);
    await Promise.all([
      hub.agentCall({ tool: 'collection_create', input: { name: 'Design' } }),
      hub.agentCall({ tool: 'collection_create', input: { name: 'Research' } }),
    ]);
    const snapshot = await hub.scan();
    assert.deepEqual(snapshot.collections.map((collection) => collection.name).sort(), ['Design', 'Research']);
    assert.equal(snapshot.selectedProjectId, projectA.id);
  } finally { await rm(f.base, { recursive: true, force: true }); }
});

test('agents can verify source candidates without native writes, update baselines or changing the GUI context', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    const dir = join(f.home, '.agents', 'skills', 'renamed'); await cp(join(f.source, 'one'), dir, { recursive: true });
    const path = join(dir, 'SKILL.md'); const before = await readFile(path);
    f.agents.inventory = async () => ({ agents: [], installations: [{ id: 'native', name: 'one', description: '', agent: 'codex', path, scope: 'user', enabled: true }], warnings: [] });
    hub = await createHub({ ...f, sourceFetcher: f.sourceFetcher as never }); const project = await selectProjectA(hub, f.projectA);
    const checked = await hub.agentCall({ tool: 'sources_check', input: { sources: [{ repository: 'https://github.com/acme/skills' }] } }) as Snapshot;
    assert.equal(checked.packages.length, 1); assert.equal(checked.packages[0]!.source, 'https://github.com/acme/skills'); assert.equal(checked.packages[0]!.identityEvidence, 'payload-match');
    assert.equal((await hub.scan()).selectedProjectId, project.id); assert.deepEqual(await readFile(path), before);
    const metadata = JSON.parse(await readFile(join(f.dataDir, 'library.json'), 'utf8')); assert.deepEqual(metadata.records, {}); assert.deepEqual(metadata.packageGroups, []);
    const preview = await hub.previewAction({ installationId: 'native', action: 'update' });
    assert.equal(preview.canApply, false, 'The verified external copy already matches upstream');
    assert.match(preview.summary, /matches the current source/);
    await hub.discardPlan(preview.id);
    assert.deepEqual(await readFile(path), before);
    assert.deepEqual(JSON.parse(await readFile(join(f.dataDir, 'library.json'), 'utf8')).records, {});
    await assert.rejects(hub.agentCall({ tool: 'sources_check', input: { sources: [{ repository: 'https://evil.example/owner/repo' }] } }));
  } finally { await hub?.dispose(); await rm(f.base, { recursive: true, force: true }); }
});

test('explicit verification cannot send an unrelated installed name or follow a declared origin', async () => {
  const f = await fixture();
  const requests: string[] = [];
  const path = join(f.home, '.agents', 'skills', 'private-client', 'SKILL.md');
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, skill('private-client') + 'https://github.com/private-client/private-workflow');
  f.agents.inventory = async () => ({ agents: [], installations: [{ id: 'local', name: 'private-client', description: '', agent: 'codex', scope: 'user', path, enabled: true }], warnings: [] });
  const hub = await createHub({
    ...f, onLibraryChanged: () => {},
    catalogSearch: async ({ query }) => { requests.push(query); return []; },
    repositorySearch: async () => { requests.push('search'); return []; },
    repositoryUpstream: async () => { requests.push('upstream'); return ''; },
    historyLookup: async () => { requests.push('history'); throw Error('Unexpected request'); },
    sourceFetcher: async value => {
      const repository = typeof value === 'string' ? value : value.repository;
      requests.push(repository);
      return f.sourceFetcher(repository);
    },
  });
  try {
    await hub.agentCall({ tool: 'sources_check', input: {} });
    assert.deepEqual(requests, []);
    const repository = 'https://github.com/acme/skills';
    await hub.agentCall({ tool: 'sources_check', input: { sources: [{ repository }] } });
    assert.deepEqual(requests, [repository]);
  } finally { await hub.dispose(); await rm(f.base, { recursive: true, force: true }); }
});
