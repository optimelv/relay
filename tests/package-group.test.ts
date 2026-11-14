import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createHub } from '../server/hub.js';
import type { AgentsAdapter } from '../server/agent-contract.js';
import type { Installation, Snapshot } from '../src/shared/types.js';
import { gitTreeHash } from '../server/files.js';

const skill = (name: string) => `---\nname: ${name}\ndescription: ${name}\n---\n# ${name}\n`;

async function fixture() {
  const base = await mkdtemp(join(tmpdir(), 'relay-package-group-')); const home = join(base, 'home'); const dataDir = join(base, 'data'); const root = join(home, '.agents', 'skills');
  await mkdir(root, { recursive: true });
  const installations: Installation[] = [];
  for (let index = 1; index <= 13; index++) {
    const name = index === 1 ? 'caveman' : `caveman-skill-${index}`; const path = join(root, name, 'SKILL.md');
    await mkdir(join(root, name)); await writeFile(path, skill(name));
    installations.push({ id: `cave-${index}`, agent: 'codex', name, description: name, path, scope: 'user', enabled: true, mode: 'on' });
  }
  const unrelatedPath = join(root, 'caveman-unrelated', 'SKILL.md'); await mkdir(join(root, 'caveman-unrelated')); await writeFile(unrelatedPath, skill('caveman-unrelated'));
  installations.push({ id: 'unrelated', agent: 'codex', name: 'caveman-unrelated', description: 'unrelated', path: unrelatedPath, scope: 'user', enabled: true, mode: 'on' });
  const sharedPath = join(root, 'shared-skill', 'SKILL.md'); await mkdir(join(root, 'shared-skill')); await writeFile(sharedPath, skill('shared-skill'));
  installations.push(
    { id: 'alias-codex', agent: 'codex', name: 'shared-skill', description: 'same disk skill', path: sharedPath, scope: 'user', enabled: true, mode: 'on' },
    { id: 'alias-claude', agent: 'claude', name: 'shared-skill', description: 'same disk skill', path: sharedPath, scope: 'user', enabled: true, mode: 'on' },
  );
  for (const name of ['source-a', 'source-b']) { await mkdir(join(root, name)); await writeFile(join(root, name, 'SKILL.md'), skill(name)); installations.push({ id: name, agent: 'codex', name, description: name, path: join(root, name, 'SKILL.md'), scope: 'user', enabled: true }); }
  await writeFile(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: Object.fromEntries(await Promise.all(['source-a', 'source-b'].map(async name => [name, { sourceType: 'github', source: 'acme/source-suite', skillPath: `skills/${name}/SKILL.md`, skillFolderHash: await gitTreeHash(join(root, name)) }]))) }));
  const agents: AgentsAdapter = { inventory: async () => ({ agents: [{ id: 'codex', name: 'Codex', available: true }, { id: 'claude', name: 'Claude Code', available: true }], installations: installations.map(item => ({ ...item })), warnings: [] }), modeTarget: () => ({ scopeLabel: 'unused', warnings: [] }), setMode: async () => undefined };
  return { base, home, dataDir, root, installations, agents };
}

const localGroup = (snapshot: Snapshot, name: string) => snapshot.packages.find((item) => item.grouping === 'local' && item.name === name)!;

test('groups only explicitly selected Caveman IDs, preserves native state, collection links, and persistence', async () => {
  const f = await fixture(); try {
    const hub = await createHub(f); const before = await hub.scan();
    const sourcePackage = before.packages.find((item) => item.grouping === 'repository' && item.source === 'https://github.com/acme/source-suite');
    assert.ok(sourcePackage); assert.equal(sourcePackage.installations.length, 2);
    const unrelated = before.packages.find((item) => item.installations.some((skill) => skill.id === 'unrelated'))!;
    const collectionSnapshot = await hub.createCollection('Pinned'); const collection = collectionSnapshot.collections[0]!;
    await hub.assignCollection(before.packages.find((item) => item.installations.some((skill) => skill.id === 'cave-1'))!.id, collection.id);
    const members = Array.from({ length: 13 }, (_, index) => `cave-${index + 1}`);
    const firstFile = join(f.root, 'caveman', 'SKILL.md'); const firstBytes = await readFile(firstFile, 'utf8');
    const grouped = await hub.agentCall({ tool: 'package_group', input: { name: 'Caveman suite', installationIds: members } }) as Snapshot;
    const suite = localGroup(grouped, 'Caveman suite');
    assert.equal(suite.installations.length, 13); assert.equal(suite.skillCount, 13); assert.equal(suite.source, undefined); assert.equal(suite.collectionIds.includes(collection.id), true);
    assert.equal(grouped.packages.find((item) => item.id === sourcePackage.id)?.installations.length, 2);
    assert.ok(grouped.packages.some((item) => item.id === unrelated.id));
    assert.equal(await readFile(firstFile, 'utf8'), firstBytes);
    assert.deepEqual(suite.installations.map((item) => ({ id: item.id, enabled: item.enabled, mode: item.mode, path: item.path })), f.installations.filter((item) => members.includes(item.id)).map((item) => ({ id: item.id, enabled: item.enabled, mode: item.mode, path: item.path })));
    await assert.rejects(hub.previewAction({ installationId: 'cave-1', action: 'update' }), /source is unknown/i);
    await assert.rejects(hub.agentCall({ tool: 'package_group', input: { name: 'Bad', installationIds: ['cave-1', 'missing-id'] } }), /current installation IDs/);

    const reloaded = await createHub(f); const persisted = await reloaded.scan();
    assert.equal(localGroup(persisted, 'Caveman suite').installations.length, 13);
    const ungrouped = await reloaded.agentCall({ tool: 'package_ungroup', input: { packageId: suite.id } }) as Snapshot;
    assert.equal(ungrouped.packages.some((item) => item.grouping === 'local' && item.name === 'Caveman suite'), false);
    assert.ok(ungrouped.collections.find((item) => item.id === collection.id)?.packageIds.includes(before.packages.find((item) => item.installations.some((skill) => skill.id === 'cave-1'))!.id));
    const afterReload = await (await createHub(f)).scan();
    assert.equal(afterReload.packages.some((item) => item.grouping === 'local' && item.name === 'Caveman suite'), false);
  } finally { await rm(f.base, { recursive: true, force: true }); }
});

test('deduplicates aliases by canonical skill path only when explicitly grouped', async () => {
  const f = await fixture(); try {
    const hub = await createHub(f); const before = await hub.scan();
    assert.equal(before.packages.filter((item) => item.installations.some((skill) => skill.id.startsWith('alias-'))).length, 1);
    const grouped = await hub.agentCall({ tool: 'package_group', input: { name: 'Shared aliases', installationIds: ['alias-codex', 'alias-claude'] } }) as Snapshot;
    const aliases = localGroup(grouped, 'Shared aliases');
    assert.equal(aliases.installations.length, 2); assert.equal(aliases.skillCount, 1);
  } finally { await rm(f.base, { recursive: true, force: true }); }
});

test('blocks project package ungrouping without its project context and restores all members to the group collection', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-project-package-group-'));
  try {
    const home = join(base, 'home'); const dataDir = join(base, 'data'); const project = join(base, 'project');
    const skills = join(project, '.agents', 'skills'); await mkdir(skills, { recursive: true });
    const firstPath = join(skills, 'first', 'SKILL.md'); const secondPath = join(skills, 'second', 'SKILL.md');
    await mkdir(join(skills, 'first')); await mkdir(join(skills, 'second'));
    await writeFile(firstPath, skill('first')); await writeFile(secondPath, skill('second'));
    const canonicalProject = await realpath(project);
    const projectInstallations: Installation[] = [
      { id: 'project-first', agent: 'codex', name: 'first', description: 'first', path: firstPath, scope: 'project', projectPath: canonicalProject, enabled: true, mode: 'on' },
      { id: 'project-second', agent: 'codex', name: 'second', description: 'second', path: secondPath, scope: 'project', projectPath: canonicalProject, enabled: true, mode: 'on' },
    ];
    const agents: AgentsAdapter = {
      inventory: async (projectPath) => ({
        agents: [{ id: 'codex', name: 'Codex', available: true }],
        installations: projectPath === canonicalProject ? projectInstallations.map(item => ({ ...item })) : [],
        warnings: [],
      }),
      modeTarget: () => ({ scopeLabel: 'unused', warnings: [] }),
      setMode: async () => undefined,
    };
    const hub = await createHub({ home, dataDir, agents });
    const added = await hub.addProject(project); const registered = added.projects.find(item => item.path === canonicalProject)!;
    const before = await hub.scan(registered.id);
    const firstPackage = before.packages.find(item => item.installations.some(skill => skill.id === 'project-first'))!;
    const secondPackage = before.packages.find(item => item.installations.some(skill => skill.id === 'project-second'))!;
    const withCollection = await hub.createCollection('Project collection'); const collection = withCollection.collections[0]!;
    await hub.assignCollection(firstPackage.id, collection.id);
    const grouped = await hub.agentCall({ tool: 'package_group', input: { projectPath: canonicalProject, name: 'Project suite', installationIds: ['project-first', 'project-second'] } }) as Snapshot;
    const suite = localGroup(grouped, 'Project suite');
    assert.ok(grouped.collections.find(item => item.id === collection.id)?.packageIds.includes(suite.id));

    await assert.rejects(hub.agentCall({ tool: 'package_ungroup', input: { packageId: suite.id } }), /outside this context/i);
    const blocked = await hub.scan(registered.id);
    assert.ok(localGroup(blocked, 'Project suite'));
    assert.ok(blocked.collections.find(item => item.id === collection.id)?.packageIds.includes(suite.id));

    const ungrouped = await hub.agentCall({ tool: 'package_ungroup', input: { projectPath: canonicalProject, packageId: suite.id } }) as Snapshot;
    assert.equal(ungrouped.packages.some(item => item.grouping === 'local' && item.name === 'Project suite'), false);
    // Ungroup deliberately restores the union of every member package to the former group collection.
    const restored = ungrouped.collections.find(item => item.id === collection.id)!;
    assert.ok(restored.packageIds.includes(firstPackage.id));
    assert.ok(restored.packageIds.includes(secondPackage.id));
  } finally { await rm(base, { recursive: true, force: true }); }
});
