import assert from 'node:assert/strict';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createHub } from '../server/hub.js';
import { inspectInstallSource, nativeSkillLocations } from '../server/install-source.js';
import { createNativePluginInstaller } from '../server/native-plugins.js';
import { fingerprint } from '../server/files.js';
import type { AgentsAdapter } from '../server/agent-contract.js';
import type { ReviewPlan, OperationResult } from '../src/shared/types.js';

const url = 'https://github.com/example/new-repository';
const revision = 'a'.repeat(40);
const pluginId = 'quartz@workbench';
async function fixture(t: TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'relay-package-'));
  const root = join(base, 'repo');
  const home = join(base, 'home');
  const projectPath = join(home, 'Atlas');
  // Also isolate direct node --test invocations outside the suite launcher.
  const previous = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = join(home, '.claude');
  t.after(() => {
    if (previous === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previous;
  });
  await mkdir(projectPath, { recursive: true });
  const put = async (path: string, value: string | object) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value));
  };
  const manifest = (path: string, data: object) => put(join(root, path), data);
  const skill = (path: string, name: string) => put(join(root, path, 'SKILL.md'), '---\nname: ' + name + '\ndescription: Print a proof.\n---\n');
  const agents: AgentsAdapter = {
    inventory: async () => ({ installations: [], agents: [], warnings: [] }),
    modeTarget: () => { throw new Error('unexpected mode change'); },
    setMode: async () => { throw new Error('unexpected mode change'); },
  };
  const dataDir = join(base, 'data');
  let staged = '';
  const sourceFetcher = async () => {
    const stage = await mkdtemp(join(base, 'stage-'));
    staged = stage;
    await cp(root, stage, { recursive: true });
    return { repository: url, revision, root: stage, subpath: '', cleanup: () => rm(stage, { recursive: true, force: true }) };
  };
  const command = join(base, 'claude-test');
  const nativePlugins = createNativePluginInstaller({ home, dataDir, sourceFetcher, claudeCommand: command });
  const hub = await createHub({ home, dataDir, agents, sourceFetcher, nativePlugins });
  t.after(async () => { await hub.dispose(); await rm(base, { recursive: true, force: true }); });
  const dual = async () => {
    await manifest('.claude-plugin/marketplace.json', { name: 'workbench', plugins: [{ name: 'quartz', source: './' }] });
    for (const agent of ['codex', 'claude']) await manifest('.' + agent + '-plugin/plugin.json', { name: 'quartz', version: '1.0.0' });
  };
  return { base, root, home, hub, put, command, projectPath, skill, manifest, dual, staged: () => staged };
}

for (const agent of ['codex', 'claude'] as const) {
  test(agent + ': marketplace root, exact project selection, source isolation and undo via agent tools', async t => {
    const { hub, projectPath, skill, dual, manifest } = await fixture(t);
    await dual();
    await skill('skills/layout', 'layout');
    await skill('skills/letter', 'letter');
    await manifest('.mcp.json', { mcpServers: {} });
    const input = { agent, url, scope: 'project', projectPath };
    const plan = await hub.agentCall({ tool: 'skill_install_preview', input }) as ReviewPlan;
    assert.deepEqual(plan.items?.map(i => i.name), ['layout', 'letter']);
    assert.deepEqual(plan.pluginSource?.nativeIds, []);
    assert.match(plan.targetScope!, /Atlas/);
    await assert.rejects(hub.agentCall({ tool: 'plan_apply', input: { planId: plan.id } }), /explicit itemIds/);
    const result = await hub.agentCall({ tool: 'plan_apply', input: { planId: plan.id, itemIds: [plan.items![1].id] } }) as OperationResult;
    const dest = join(projectPath, agent === 'codex' ? '.agents' : '.claude', 'skills');
    assert.match(await readFile(join(dest, 'letter/SKILL.md'), 'utf8'), /letter/);
    for (const name of ['layout', '.mcp.json', '.codex-plugin', '.claude-plugin']) assert.equal(await fingerprint(join(dest, name)), 'absent');
    await hub.agentCall({ tool: 'operation_undo', input: { operationId: result.undoId } });
    assert.equal(await fingerprint(join(dest, 'letter')), 'absent');
    const personal = await hub.previewInstall({ agent, url, scope: 'user' });
    assert.deepEqual(personal.pluginSource?.nativeIds, [pluginId]);
    await assert.rejects(hub.applyPlan(personal.id), /exact skills/);
    await hub.discardPlan(personal.id);
  });
}

test('standalone, collection, nested plugins, custom exports and direct links never include siblings', async t => {
  const { root, manifest, skill, dual } = await fixture(t);
  await dual();
  await manifest('plugins/foreign/.cursor-plugin/plugin.json', { name: 'foreign', skills: ['./handbook', './tasks/print'] });
  await skill('plugins/foreign/handbook/binding', 'binding');
  await skill('plugins/foreign/tasks/print', 'print');
  await skill('plugins/foreign/fixtures/fake', 'fake');
  await skill('skills/other', 'other');
  const reviewed = await inspectInstallSource(root);
  assert.deepEqual(reviewed.skills.map(s => s.name), ['binding', 'print', 'other']);
  assert.deepEqual(reviewed.skills.map(s => s.plugin), ['foreign', 'foreign', 'quartz']);
  for (const direct of [true, false]) {
    const selected = await inspectInstallSource(root, 'plugins/foreign/tasks/print', direct);
    assert.deepEqual(selected.skills.map(s => s.name), ['print']);
    assert.deepEqual(selected.nativeIds, []);
  }
  assert.deepEqual((await inspectInstallSource(root, 'skills')).nativeIds, []);
  await assert.rejects(inspectInstallSource(root, '../'), /escapes/);
});

test('same destination across plugins requires one exact choice and never overwrites an existing folder', async t => {
  const { hub, skill, manifest } = await fixture(t);
  for (const name of ['sandy', 'dune']) {
    await manifest(name + '/.codex-plugin/plugin.json', { name });
    await skill(name + '/skills/' + (name === 'dune' ? 'Copy' : 'copy'), name);
  }
  const input = { url, agent: 'codex', scope: 'user' } as const;
  const plan = await hub.previewInstall(input);
  assert(plan.items!.every(item => item.duplicate && !item.conflict && item.subpath));
  await assert.rejects(hub.applyPlan(plan.id, plan.items!.map(item => item.id)), /one skill per destination/);
  const target = plan.items![0];
  const result = await hub.applyPlan(plan.id, [target.id]);
  assert.match(await readFile(join(target.destination, 'SKILL.md'), 'utf8'), /dune/);
  const again = await hub.previewInstall(input);
  assert(again.items!.find(item => item.name === target.name)!.conflict);
  await hub.discardPlan(again.id);
  await hub.undo(result.undoId!);
});

test('unsafe copies, remote sources, blocked policies and plugin payloads are excluded before review', async t => {
  const { root, skill, manifest, hub, put, staged } = await fixture(t);
  await manifest('.agents/plugins/marketplace.json', { name: 'box', plugins: [
    { name: 'remote', source: { source: 'url', url: 'https://example.invalid/repo' } },
    { name: 'outside', source: { source: 'local', path: '../anything' } },
    { name: 'blocked', source: { source: 'local', path: './hidden' }, policy: { installation: 'NOT_AVAILABLE' } },
    { name: 'valid', source: { source: 'local', path: './extensions/good' } },
  ] });
  await manifest('extensions/good/.codex-plugin/plugin.json', { name: 'valid' });
  for (const dir of ['hidden/skills/missing', 'extensions/good/skills/fine', 'extensions/good/skills/link', 'extensions/good/skills/hooks']) await skill(dir, dir.split('/').pop()!);
  await manifest('extensions/good/skills/hooks/.mcp.json', {});
  await symlink('/dev/null', join(root, 'extensions/good/skills/link/ref'));
  const review = await hub.previewInstall({ url, agent: 'codex', scope: 'user' });
  assert.deepEqual(review.items?.map(item => item.name), ['fine']);
  assert.deepEqual(review.pluginSource?.nativeIds, ['valid@box']);
  for (const skipped of ['remote', 'outside', 'blocked', 'extensions/good/skills/link', 'extensions/good/skills/hooks']) assert(review.pluginSource!.skipped.includes(skipped));
  await put(join(staged(), review.items![0].subpath!, 'tamper'), 'changed');
  await assert.rejects(hub.applyPlan(review.id, [review.items![0].id]), /changed after review/);
  assert.equal(await fingerprint(review.items![0].destination), 'absent');
});

test('a symlink outside a skill is harmless, one in the chosen skill stays blocked', async t => {
  const { root, skill } = await fixture(t);
  await skill('skills/clean', 'clean');
  await symlink('./README.md', join(root, 'CLAUDE.md'));
  assert.deepEqual((await inspectInstallSource(root)).skills.map(s => s.name), ['clean']);
  await symlink('../../outside', join(root, 'skills/clean/file'));
  await assert.rejects(inspectInstallSource(root, 'skills/clean', true), /Symlinked/);
  assert.equal((await inspectInstallSource(root)).skills.length, 0);
});

test('native-only plugin can be reviewed personally but never applied as an empty install or widened from project', async t => {
  const { hub, dual, projectPath } = await fixture(t);
  await dual();
  const review = await hub.previewInstall({ agent: 'claude', scope: 'user', url });
  assert.deepEqual(review.pluginSource?.nativeIds, [pluginId]);
  assert(!review.canApply);
  await assert.rejects(hub.applyPlan(review.id));
  await assert.rejects(hub.agentCall({ tool: 'skill_install_preview', input: { url, scope: 'project', agent: 'claude', projectPath } }), /Personal/);
});

test('inline marketplaces expose only the skills declared by the installed Claude plugin', async t => {
  const { root, skill, manifest } = await fixture(t);
  const plugins = ['first', 'second'].map(name => ({ name, source: './', strict: false, skills: ['./skills/' + name] }));
  await manifest('.claude-plugin/marketplace.json', { name: 'suite', plugins });
  for (const p of plugins) await skill('skills/' + p.name, p.name);
  assert.deepEqual((await inspectInstallSource(root, '', false, 'claude')).nativeIds, ['first@suite', 'second@suite']);
  assert.deepEqual((await inspectInstallSource(root)).skills.map(skill => skill.plugin), ['first', 'second']);
  assert.deepEqual(await nativeSkillLocations(root, 'first@suite', 'claude'), [join(root, 'skills/first')]);
  assert.deepEqual(await nativeSkillLocations(root, 'second@suite', 'claude'), [join(root, 'skills/second')]);
  assert.deepEqual((await inspectInstallSource(root)).nativeIds, []);
});

test('a native Claude install stages the CLI in isolation, preserves unrelated settings and supports undo', async t => {
  const { hub, home, dual, skill, put, command } = await fixture(t);
  await dual();
  await skill('skills/example', 'example');
  const settings = join(home, '.claude/settings.json');
  await put(settings, { theme: 'dark', enabledPlugins: { 'existing@mine': true } });
  const before = await fingerprint(settings);
  await put(command, `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path');
const root = process.env.CLAUDE_CONFIG_DIR, args = process.argv.slice(2);
if (!root.includes('claude-install-')) process.exit(44);
if (args[1] === 'marketplace') {
  fs.writeFileSync(root + '/source', args[3]);
  console.log(JSON.stringify({ outcome:'ok', marketplace:'workbench' }));
} else {
  const installPath = root + '/plugins/cache/workbench/quartz/1';
  fs.mkdirSync(installPath, { recursive: true });
  fs.cpSync(fs.readFileSync(root + '/source','utf8'), installPath, { recursive: true });
  fs.writeFileSync(root + '/plugins/installed_plugins.json', JSON.stringify({ version:2,plugins: { [args[2]]:[{scope:'user',installPath,version:'1'}] } }));
  console.log(JSON.stringify({ outcome:'ok', pluginId:args[2], scope:'user' }));
}
`);
  await chmod(command, 0o700);
  const preview = await hub.agentCall({ tool: 'plugin_install_preview', input: { agent: 'claude', pluginId, marketplaceSource: url } }) as ReviewPlan;
  assert.equal(await fingerprint(settings), before);
  const result = await hub.applyPlan(preview.id);
  const data = JSON.parse(await readFile(settings, 'utf8'));
  assert.equal(data.theme, 'dark');
  assert.equal(data.enabledPlugins[pluginId], true);
  assert.equal(data.enabledPlugins['existing@mine'], true);
  assert.match(await readFile(join(preview.scopeLabel, '1/skills/example/SKILL.md'), 'utf8'), /example/);
  const usage = join(preview.scopeLabel, '1/.in_use');
  await mkdir(usage, { recursive: true });
  await put(join(usage, 'busy'), 'in use');
  await assert.rejects(hub.undo(result.undoId!), /Files changed/);
  await rm(join(usage, 'busy'));
  const duplicate = await hub.previewNativePlugin({ agent: 'claude', pluginId, marketplaceSource: url });
  assert(!duplicate.canApply);
  await hub.discardPlan(duplicate.id);
  await hub.undo(result.undoId!);
  assert.equal(await fingerprint(settings), before);
  assert.equal(await fingerprint(preview.scopeLabel), 'absent');
});

test('standalone manifests offer a stable local marketplace only at root, never by bypassing a declared policy', async t => {
  const { root, manifest, skill, hub } = await fixture(t);
  await manifest('.claude-plugin/plugin.json', { name: 'fresh-root', version: '2' });
  await skill('skills/concept', 'concept');
  const first = await hub.previewInstall({ agent: 'claude', scope: 'user', url });
  const id = first.pluginSource!.nativeIds[0];
  assert.match(id, /^fresh-root@relay-local-[a-f0-9]{12}$/);
  const review = await hub.previewNativePlugin({ agent: 'claude', marketplaceSource: url, pluginId: id });
  assert.match(review.summary, /local marketplace/);
  assert(review.changes!.some(change => change.path === 'plugin/skills/concept/SKILL.md'));
  assert(review.changes!.some(change => change.path === '.claude-plugin/marketplace.json'));
  await hub.discardPlan(review.id);
  assert.deepEqual((await inspectInstallSource(root, '', false, 'claude', url)).nativeIds, [id]);
  assert.deepEqual((await inspectInstallSource(root, 'skills/concept', false, 'claude', url)).nativeIds, []);
  await manifest('.claude-plugin/marketplace.json', { name: 'existing', plugins: [
    { name: 'fresh-root', source: './', policy: { installation: 'NOT_AVAILABLE' } },
  ] });
  assert.deepEqual((await inspectInstallSource(root, '', false, 'claude', url)).nativeIds, []);
  await assert.rejects(hub.previewNativePlugin({ agent: 'claude', marketplaceSource: url, pluginId: id }), /unique local/);
});

test('multiple independent manifests keep their exact payload and never promote a direct skill to a plugin', async t => {
  const { root, manifest, skill, hub } = await fixture(t);
  for (const name of ['forest', 'ocean']) {
    await manifest(`packages/${name}/.claude-plugin/plugin.json`, { name });
    await skill(`packages/${name}/skills/${name}`, name);
  }
  const plan = await hub.previewInstall({ url, agent: 'claude', scope: 'user' });
  assert.equal(plan.pluginSource?.nativeIds.length, 2);
  const [id] = plan.pluginSource!.nativeIds;
  assert.match(id, /^forest@relay-local-/);
  const preview = await hub.previewNativePlugin({ agent: 'claude', pluginId: id, marketplaceSource: url });
  assert(preview.changes!.some(row => row.path === 'plugin/skills/forest/SKILL.md'));
  assert(!preview.changes!.some(row => row.path.includes('ocean')));
  assert.deepEqual((await inspectInstallSource(root, 'packages/forest/skills/forest', true, 'claude', url)).nativeIds, []);
  assert.deepEqual((await inspectInstallSource(root, 'packages/forest', false, 'claude', url)).nativeIds, [id]);
});

test('a same-repository Codex URL entry resolves only for the literal repository root', async t => {
  const { root, manifest } = await fixture(t);
  await manifest('.codex-plugin/plugin.json', { name: 'quartz' });
  await manifest('.agents/plugins/marketplace.json', { name: 'workbench', plugins: [
    { name: 'quartz', source: { source: 'url', url: './' } },
    { name: 'external', source: { source: 'url', url: 'https://github.com/acme/external' } },
  ] });
  const result = await inspectInstallSource(root, '', false, 'codex');
  assert.deepEqual(result.nativeIds, [pluginId]);
  assert.deepEqual(result.skipped, ['external']);
});

test('invalid JSON, a changed destination or unverified CLI output must never overwrite Claude settings', async t => {
  const { home, hub, put, dual, command } = await fixture(t);
  await dual();
  const settings = join(home, '.claude/settings.json');
  const input = { agent: 'claude', pluginId, marketplaceSource: url } as const;
  await put(settings, '{');
  await assert.rejects(hub.previewNativePlugin(input), /could not be read/);
  await put(settings, {});
  const preview = await hub.previewNativePlugin(input);
  await put(settings, { unrelated: 'updated' });
  await assert.rejects(hub.applyPlan(preview.id), /changed after review/);
  await put(command, '#!/bin/sh\necho \'{"outcome":"ok","marketplace":"wrong"}\'\n');
  await chmod(command, 0o700);
  const next = await hub.previewNativePlugin(input);
  await assert.rejects(hub.applyPlan(next.id), /unexpected marketplace/);
  assert.equal(JSON.parse(await readFile(settings, 'utf8')).unrelated, 'updated');
  assert.equal(await fingerprint(next.scopeLabel), 'absent');
});
