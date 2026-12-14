import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { assertSafeRoot, discoverSkills, fingerprint, gitTreeHash, snapshotDiff } from '../server/files.js';

test('fingerprints Unicode, empty directories and symlink text without following links', async () => {
  const root = await mkdtemp(join(tmpdir(), 'relay-files-'));
  try {
    await mkdir(join(root, 'empty')); await writeFile(join(root, 'café.txt'), 'hello'); await symlink('café.txt', join(root, 'link'));
    const first = await fingerprint(root); await writeFile(join(root, 'café.txt'), 'changed');
    assert.notEqual(first, await fingerprint(root));
    assert.match(await gitTreeHash(root), /^[a-f0-9]{40}$/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('safe roots reject a symlinked parent and snapshots bound binary content', async () => {
  const root = await mkdtemp(join(tmpdir(), 'relay-files-')); const next = await mkdtemp(join(tmpdir(), 'relay-next-'));
  try {
    await mkdir(join(root, 'safe')); await symlink('/tmp', join(root, 'unsafe'));
    await assertSafeRoot(join(root, 'safe'), root); await assert.rejects(assertSafeRoot(join(root, 'unsafe', 'x'), root), /Symlinked/);
    await writeFile(join(root, 'safe', 'a.txt'), 'before'); await writeFile(join(next, 'a.txt'), 'after'); await writeFile(join(next, 'binary'), Buffer.from([0, 1]));
    const changes = await snapshotDiff(join(root, 'safe'), next); assert.equal(changes.find((item) => item.path === 'a.txt')?.status, 'modified'); assert.equal(changes.find((item) => item.path === 'binary')?.binary, true);
  } finally { await Promise.all([rm(root, { recursive: true, force: true }), rm(next, { recursive: true, force: true })]); }
});

test('matches Git tree hashing, ignores empty directories, and detects chmod-only changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'relay-git-')); const next = await mkdtemp(join(tmpdir(), 'relay-mode-'));
  const exec = promisify(execFile);
  try {
    await exec('git', ['init', '-q'], { cwd: root }); await writeFile(join(root, 'run'), 'echo hi\n'); await chmod(join(root, 'run'), 0o755); await mkdir(join(root, 'empty'));
    await exec('git', ['add', 'run'], { cwd: root }); const { stdout } = await exec('git', ['write-tree'], { cwd: root });
    assert.equal(await gitTreeHash(root), stdout.trim());
    await writeFile(join(next, 'run'), 'echo hi\n'); await chmod(join(next, 'run'), 0o644);
    assert.equal((await snapshotDiff(root, next)).find((item) => item.path === 'run')?.status, 'modified');
    const first = await fingerprint(root); await rm(join(root, 'link'), { force: true }); await symlink('different', join(root, 'link')); assert.notEqual(first, await fingerprint(root));
  } finally { await Promise.all([rm(root, { recursive: true, force: true }), rm(next, { recursive: true, force: true })]); }
});

test('direct links accept one exported skill, never a plugin or an ambiguous collection', async () => {
  const root = await mkdtemp(join(tmpdir(), 'relay-selected-'));
  const child = join(root, 'skills', 'unfamiliar');
  const content = '---\nname: unfamiliar\ndescription: Check a page.\n---\n';
  try {
    await mkdir(child, { recursive: true });
    await mkdir(join(root, '.claude-plugin'));
    await writeFile(join(root, '.claude-plugin/plugin.json'), '{}');
    await writeFile(join(child, 'SKILL.md'), content);
    const select = (subpath: string) => discoverSkills(root, subpath, 'selected-skill');
    await assert.rejects(select(''), /not a standalone/);
    await assert.rejects(select('skills'), /not a standalone/);
    assert.deepEqual((await select('skills/unfamiliar')).map(s => s.path), [child]);
    await mkdir(join(child, 'nested'));
    await writeFile(join(child, 'nested', 'SKILL.md'), content);
    await assert.rejects(select('skills/unfamiliar'), /nested skills/);
    await writeFile(join(child, 'nested', 'plugin.json'), '{}');
    await assert.rejects(select('skills/unfamiliar'), /not a standalone/);
    await assert.rejects(select('skills/unfamiliar/nested'), /not a standalone/);
    await writeFile(join(child, 'plugin.json'), '{}');
    await assert.rejects(select('skills/unfamiliar'), /not a standalone/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('standalone source discovery preserves native plugin boundaries in all supported manifest formats', async () => {
  const root = await mkdtemp(join(tmpdir(), 'relay-plugin-boundary-'));
  try {
    const content = '---\nname: greeting\ndescription: Greeting workflow.\n---\nGreet the user.\n';
    await mkdir(join(root, 'standalone')); await writeFile(join(root, 'standalone', 'SKILL.md'), content);
    for (const [index, marker] of ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json', 'plugin.json'].entries()) {
      const plugin = join(root, `plugin-${index}`);
      await mkdir(join(plugin, 'skills', 'greeting'), { recursive: true });
      await mkdir(join(plugin, marker, '..'), { recursive: true });
      await writeFile(join(plugin, marker), JSON.stringify({ name: `plugin-${index}` }));
      await writeFile(join(plugin, 'skills', 'greeting', 'SKILL.md'), content);
      await assert.rejects(discoverSkills(root, `plugin-${index}`), /not a standalone skill source/);
      await assert.rejects(discoverSkills(root, `plugin-${index}/skills/greeting`), /not a standalone skill source/);
    }
    assert.deepEqual((await discoverSkills(root)).map(item => item.subpath), ['standalone']);
    await writeFile(join(root, 'plugin.json'), '{"name":"mixed-source"}');
    await assert.rejects(discoverSkills(root, 'standalone'), /not a standalone skill source/);
    await assert.rejects(discoverSkills(root, '', true), /not a standalone skill source/);
    await assert.rejects(discoverSkills(root, 'plugin-0/skills/greeting', true), /not a standalone skill source/);
    assert.deepEqual((await discoverSkills(root, 'standalone', true)).map(item => item.subpath), ['standalone']);

  } finally { await rm(root, { recursive: true, force: true }); }
});

test('skill discovery rejects a symlinked parent in a selected GitHub subpath', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-source-boundary-'));
  try {
    const checkout = join(base, 'checkout');
    const outside = join(base, 'outside');
    await mkdir(checkout);
    await mkdir(join(outside, 'skill'), { recursive: true });
    await writeFile(join(outside, 'skill', 'SKILL.md'), '---\nname: outside-skill\n---\n');
    await symlink(outside, join(checkout, 'redirect'));
    await assert.rejects(discoverSkills(checkout, 'redirect/skill'), /Symlinked path/);
    await assert.rejects(discoverSkills(checkout, '../outside/skill'), /Path escapes allowed root/);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('discovers a skill with an unquoted colon in its description without changing its file', async () => {
  const root = await mkdtemp('/private/tmp/relay-skill-description-');
  const file = join(root, 'SKILL.md');
  const raw = '---\nname: test-skill\ndescription: Review output: recordings and reports.\n---\nUnchanged instructions.\n';
  try {
    await writeFile(file, raw);
    assert.deepEqual((await discoverSkills(root)).map(({ name, description }) => ({ name, description })), [
      { name: 'test-skill', description: 'Review output: recordings and reports.' },
    ]);
    assert.equal(await readFile(file, 'utf8'), raw);
  } finally { await rm(root, { recursive: true, force: true }); }
});
