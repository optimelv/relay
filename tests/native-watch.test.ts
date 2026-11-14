import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { watchNativeSkills } from '../server/native-watch.js';

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean) { const deadline = Date.now() + 8000; while (!check() && Date.now() < deadline) await delay(25); assert.ok(check(), 'native filesystem event arrived without manual scan'); }
async function write(path: string, content = 'fixture') { await mkdir(dirname(path), { recursive: true }); await writeFile(path, content); }

test('first native installation refreshes automatically, debounces bursts and watches nested skill files', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-watch-'));
  const home = join(base, 'home'); await mkdir(home);
  let count = 0; const watcher = watchNativeSkills({ home }, () => { count++; });
  try {
    const skill = join(home, '.claude/skills/new/SKILL.md');
    await write(skill); await write(join(dirname(skill), 'scripts/run.sh')); await write(skill, 'updated fixture');
    await until(() => count > 0); await delay(400); assert.equal(count, 1);
    await write(join(dirname(skill), 'scripts/run.sh'), 'changed nested fixture');
    await until(() => count === 2);
    watcher.close(); await write(skill, 'after close'); await delay(450); assert.equal(count, 2);
  } finally { watcher.close(); await rm(base, { recursive: true, force: true }); }
});

test('project observation ignores unrelated files and node_modules and detaches removed projects', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-watch-')); const home = join(base, 'home'); const project = join(base, 'project');
  await mkdir(home); await mkdir(project);
  let count = 0; const watcher = watchNativeSkills({ home }, () => { count++; }); watcher.setProjects([project]);
  try {
    await write(join(project, 'README.md')); await write(join(project, 'node_modules/package/index.js'));
    await delay(450); assert.equal(count, 0);
    await write(join(project, 'skills-lock.json'), '{}'); await until(() => count === 1);
    await write(join(project, '.agents/skills/first/SKILL.md')); await until(() => count === 2);
    watcher.setProjects([]);
    await write(join(project, '.agents/skills/first/SKILL.md'), 'detached'); await write(join(project, 'skills-lock.json'), '{"detached":true}');
    await delay(450); assert.equal(count, 2);
  } finally { watcher.close(); await rm(base, { recursive: true, force: true }); }
});

test('registered missing projects and replaced skill roots reattach automatically', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-watch-')); const home = join(base, 'home'); await mkdir(home);
  const project = join(base, 'not-yet-created/project'); const root = join(project, '.codex/skills'); const skill = join(root, 'first/SKILL.md');
  let count = 0; const watcher = watchNativeSkills({ home }, () => { count++; }); watcher.setProjects([project]);
  try {
    await write(skill); await until(() => count === 1);
    await rm(root, { recursive: true }); await write(skill, 'recreated'); await until(() => count === 2);
    await write(skill, 'new root content'); await until(() => count === 3);
    await write(join(root, 'first/assets/data.json')); await until(() => count === 4);
  } finally { watcher.close(); await rm(base, { recursive: true, force: true }); }
});

test('configured native roots and XDG receipts are observed, and close cancels pending refreshes', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-watch-')); const home = join(base, 'home'); const codexHome = join(base, 'custom-codex'); const claudeConfigDir = join(base, 'custom-claude'); const stateHome = join(base, 'state');
  await mkdir(join(home, '.agents'), { recursive: true });
  let count = 0; const watcher = watchNativeSkills({ home, codexHome, claudeConfigDir, stateHome }, () => { count++; });
  try {
    await write(join(home, '.agents/.skill-lock.json'), '{}'); await delay(450); assert.equal(count, 0);
    await write(join(stateHome, 'skills/.skill-lock.json'), '{}'); await until(() => count === 1);
    await write(join(codexHome, 'skills/new/SKILL.md')); await until(() => count === 2);
    await write(join(claudeConfigDir, 'skills/new/SKILL.md')); await until(() => count === 3);
    await write(join(claudeConfigDir, 'skills/new/SKILL.md'), 'pending'); await delay(50); watcher.close();
    await delay(450); assert.equal(count, 3);
  } finally { watcher.close(); await rm(base, { recursive: true, force: true }); }
});

test('native plugin installations and agent settings refresh while unrelated project agent files stay quiet', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-watch-')); const home = join(base, 'home'); const project = join(base, 'project');
  await mkdir(home); await mkdir(project);
  let count = 0; const watcher = watchNativeSkills({ home }, () => { count++; }); watcher.setProjects([project]);
  try {
    const paths = [
      join(home, '.codex/plugins/cache/vendor/kit/1/skills/first/SKILL.md'),
      join(home, '.claude/plugins/cache/vendor/kit/1/skills/second/SKILL.md'),
      join(home, '.codex/config.toml'), join(home, '.claude/settings.json'),
      join(project, '.claude/settings.local.json'), join(project, '.codex/config.toml'),
      join(project, '.claude/plugins/cache/vendor/kit/1/skills/third/SKILL.md'),
    ];
    for (const [index, path] of paths.entries()) { await write(path); await until(() => count === index + 1); }
    await write(join(project, '.claude/README.md')); await delay(450); assert.equal(count, paths.length);
  } finally { watcher.close(); await rm(base, { recursive: true, force: true }); }
});

test('plugin usage markers stay quiet while plugin skill edits and removals still refresh', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-watch-')); const home = join(base, 'home');
  const plugin = join(home, '.claude/plugins/cache/vendor/kit/1'); const skill = join(plugin, 'skills/first/SKILL.md');
  await write(skill); await write(join(plugin, '.claude-plugin/plugin.json'), '{}'); await write(join(home, '.claude/skills/plain/SKILL.md'));
  let count = 0; const watcher = watchNativeSkills({ home }, () => { count++; });
  try {
    // macOS can deliver fixture-creation events after watch registration.
    await delay(450); const baseline = count;
    const marker = join(plugin, '.in_use/123.tmp.456'); await write(marker); await rm(marker); await write(join(plugin, '.in_use/123')); await rm(join(plugin, '.in_use'), { recursive: true });
    await delay(450); assert.equal(count, baseline);
    await write(skill, 'edited plugin skill'); await until(() => count === baseline + 1);
    await write(join(plugin, '.claude-plugin/plugin.json'), '{"name":"changed"}'); await until(() => count === baseline + 2);
    await rm(plugin, { recursive: true }); await until(() => count === baseline + 3);
    await write(join(home, '.claude/skills/plain/.in_use/fixture')); await until(() => count === baseline + 4);
  } finally { watcher.close(); await rm(base, { recursive: true, force: true }); }
});

test('external skill symlinks refresh on edits, rebind on repoint and detach on removal', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-links-')); const home = join(base, 'home');
  const first = join(base, 'first'); const second = join(base, 'second'); const link = join(home, '.claude/skills/linked');
  await write(join(first, 'SKILL.md')); await write(join(second, 'SKILL.md')); await mkdir(dirname(link), { recursive: true }); await symlink(first, link, 'dir');
  let count = 0; const watcher = watchNativeSkills({ home }, () => { count++; });
  try {
    await delay(450); let baseline = count;
    await write(join(first, 'SKILL.md'), 'edited external skill'); await until(() => count > baseline); await delay(450);
    baseline = count; await rm(link); await symlink(second, link, 'dir'); await until(() => count > baseline); await delay(450);
    baseline = count; await write(join(second, 'scripts/run.sh')); await until(() => count > baseline); await delay(450);
    baseline = count; await write(join(first, 'SKILL.md'), 'detached old target'); await delay(450); assert.equal(count, baseline);
    await rm(link); await until(() => count > baseline); await delay(450);
    baseline = count; await write(join(second, 'SKILL.md'), 'detached removed target'); await delay(450); assert.equal(count, baseline);
  } finally { watcher.close(); await rm(base, { recursive: true, force: true }); }
});

test('symlinked plugin targets keep usage markers quiet and whole native roots rebind', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-linked-roots-')); const home = join(base, 'home');
  const first = join(base, 'first'); const second = join(base, 'second'); const root = join(home, '.claude/plugins');
  await write(join(first, 'kit/skills/one/SKILL.md')); await write(join(second, 'kit/skills/two/SKILL.md')); await mkdir(dirname(root), { recursive: true }); await symlink(first, root, 'dir');
  let count = 0; const watcher = watchNativeSkills({ home }, () => { count++; });
  try {
    await delay(450); let baseline = count;
    await write(join(first, 'kit/.in_use/runtime')); await delay(450); assert.equal(count, baseline);
    await write(join(first, 'kit/skills/one/SKILL.md'), 'changed'); await until(() => count > baseline); await delay(450);
    baseline = count; await rm(root); await symlink(second, root, 'dir'); await until(() => count > baseline); await delay(450);
    baseline = count; await write(join(second, 'kit/skills/two/SKILL.md'), 'new root edit'); await until(() => count > baseline); await delay(450);
    baseline = count; await write(join(first, 'kit/skills/one/SKILL.md'), 'old root edit'); await delay(450); assert.equal(count, baseline);
  } finally { watcher.close(); await rm(base, { recursive: true, force: true }); }
});

test('broad symlink targets do not watch HOME and can later be repointed to a real skill directory', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-broad-links-')); const home = join(base, 'home');
  const root = join(home, '.claude/skills'); const external = join(base, 'external');
  await mkdir(dirname(root), { recursive: true }); await write(join(external, 'one/SKILL.md')); await symlink(home, root, 'dir');
  let count = 0; const watcher = watchNativeSkills({ home }, () => { count++; });
  try {
    await delay(450); let baseline = count; await write(join(home, 'unrelated/private.txt')); await delay(450); assert.equal(count, baseline);
    await rm(root); await symlink(external, root, 'dir'); await until(() => count > baseline); await delay(450);
    baseline = count; await write(join(external, 'one/SKILL.md'), 'valid referenced skill edit'); await until(() => count > baseline);
  } finally { watcher.close(); await rm(base, { recursive: true, force: true }); }
});

test('file symlink edits, deletion, recreation and repoint refresh without observing unrelated files', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-file-links-')); const home = join(base, 'home');
  const first = join(base, 'external/first.md'); const second = join(base, 'external/second.md'); const link = join(home, '.claude/skills/linked/SKILL.md');
  await write(first); await write(second); await mkdir(dirname(link), { recursive: true }); await symlink(first, link, 'file');
  let count = 0; const watcher = watchNativeSkills({ home }, () => { count++; });
  try {
    await delay(450); let baseline = count;
    await write(join(base, 'external/unrelated.md')); await delay(450); assert.equal(count, baseline);
    await write(first, 'external file edit'); await until(() => count > baseline); await delay(450);
    baseline = count; await rm(first); await until(() => count > baseline); await delay(450);
    baseline = count; await write(first, 'recreated external file'); await until(() => count > baseline); await delay(450);
    baseline = count; await rm(link); await symlink(second, link, 'file'); await until(() => count > baseline); await delay(450);
    baseline = count; await write(first, 'detached first file'); await delay(450); assert.equal(count, baseline);
    await write(second, 'new target edit'); await until(() => count > baseline);
  } finally { watcher.close(); await rm(base, { recursive: true, force: true }); }
});
