import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { readInstallerSources } from '../server/installer-provenance.js';
import { gitTreeHash } from '../server/files.js';
import type { Installation } from '../src/shared/types.js';

const body = (name: string) => `---\nname: ${name}\ndescription: fixture\n---\n# fixture\n`;
const installation = (id: string, path: string, scope: 'user' | 'project' = 'user', projectPath?: string): Installation => ({ id, path, scope, projectPath, agent: 'claude', name: id, description: '', enabled: true });
async function fixture(path: string, name: string) {
  await mkdir(join(dirname(path), 'assets'), { recursive: true });
  await writeFile(path, body(name)); await writeFile(join(dirname(path), 'assets/config.json'), '{"fixture":true}');
  // Independent expected value for the official sorted path + raw bytes algorithm.
  return createHash('sha256').update('assets/config.json').update('{"fixture":true}').update('SKILL.md').update(body(name)).digest('hex');
}
async function lock(path: string, version: number, skills: Record<string, unknown>) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, JSON.stringify({ version, skills })); }
const receipt = (hash: string, global = false, extra: Record<string, unknown> = {}) => ({ sourceType: 'github', source: 'new-owner/unmapped-suite', skillPath: 'skills/new-skill/SKILL.md', [global ? 'skillFolderHash' : 'computedHash']: hash, ...extra });

test('sources an unsupported project installer copy and a renamed folder only when the full receipt hash matches', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-installer-'));
  try {
    const home = join(base, 'home'); const projectPath = join(base, 'project');
    const path = join(projectPath, '.claude/skills/renamed/SKILL.md'); const hash = await fixture(path, 'A New Skill');
    await lock(join(projectPath, 'skills-lock.json'), 1, { 'A New Skill': receipt(hash, false, { ref: 'release/v1' }) });
    const before = await readFile(path);
    const result = await readInstallerSources({ home, projectPath }, [installation('new', path, 'project', projectPath)]);
    assert.deepEqual(result.get('new'), { repository: 'https://github.com/new-owner/unmapped-suite', subpath: 'skills/new-skill', trackingRef: 'release/v1' });
    assert.deepEqual(await readFile(path), before);
    await writeFile(join(dirname(path), 'assets/config.json'), 'locally modified');
    assert.equal((await readInstallerSources({ home, projectPath }, [installation('new', path, 'project', projectPath)])).size, 0);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('recognizes global Claude --copy without a canonical .agents copy, with Git tree or SHA256 receipts', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-installer-'));
  try {
    const home = join(base, 'home');
    const treePath = join(home, '.claude/skills/tree-copy/SKILL.md'); await fixture(treePath, 'Tree Copy');
    const shaPath = join(home, '.codex/skills/sha-copy/SKILL.md'); const sha = await fixture(shaPath, 'SHA Copy');
    const tree = await gitTreeHash(dirname(treePath));
    await lock(join(home, '.agents/.skill-lock.json'), 3, { 'Tree Copy': receipt(tree, true), 'SHA Copy': receipt(sha, true) });
    const result = await readInstallerSources({ home }, [installation('tree', treePath), installation('sha', shaPath)]);
    assert.equal(result.size, 2); assert.equal(result.get('tree')?.treeHash, tree); assert.equal(result.get('sha')?.treeHash, undefined);
    await writeFile(join(dirname(treePath), 'extra.sh'), 'changed payload');
    assert.equal((await readInstallerSources({ home }, [installation('tree', treePath)])).size, 0);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('supports canonical-name sanitization, custom native homes, root aliases and XDG lock precedence', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-installer-'));
  try {
    const home = join(base, 'home'); const claudeConfigDir = join(base, 'custom-claude'); const codexHome = join(base, 'custom-codex'); const stateHome = join(base, 'state');
    const path = join(claudeConfigDir, 'skills/a-new-skill/SKILL.md'); const hash = await fixture(path, 'Different Header');
    await mkdir(codexHome, { recursive: true }); await symlink(join(claudeConfigDir, 'skills'), join(codexHome, 'skills'));
    await lock(join(home, '.agents/.skill-lock.json'), 3, { 'A New Skill': receipt(hash, true) });
    const items = [installation('claude', path), installation('codex-alias', join(codexHome, 'skills/a-new-skill/SKILL.md'))];
    assert.equal((await readInstallerSources({ home, claudeConfigDir, codexHome, stateHome }, items)).size, 0);
    await lock(join(stateHome, 'skills/.skill-lock.json'), 3, { 'A New Skill': receipt(hash, true) });
    assert.equal((await readInstallerSources({ home, claudeConfigDir, codexHome, stateHome }, items)).size, 2);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('keeps global, selected-project and another-project receipts separate even for identical skill names and hashes', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-installer-'));
  try {
    const home = join(base, 'home'); const projectPath = join(base, 'project'); const other = join(base, 'other');
    const globalPath = join(home, '.claude/skills/same/SKILL.md'); const hash = await fixture(globalPath, 'same');
    const projectSkill = join(projectPath, '.agents/skills/same/SKILL.md'); await fixture(projectSkill, 'same');
    const otherSkill = join(other, '.claude/skills/same/SKILL.md'); await fixture(otherSkill, 'same');
    const items = [installation('global', globalPath), installation('project', projectSkill, 'project', projectPath), installation('other', otherSkill, 'project', other)];
    await lock(join(home, '.agents/.skill-lock.json'), 3, { same: receipt(hash, true) });
    assert.deepEqual([...((await readInstallerSources({ home, projectPath }, items)).keys())], ['global']);
    await lock(join(projectPath, 'skills-lock.json'), 1, { same: receipt(hash, false, { source: 'project-owner/suite' }) });
    const found = await readInstallerSources({ home, projectPath }, items);
    assert.equal(found.get('project')?.repository, 'https://github.com/project-owner/suite'); assert.equal(found.get('other'), undefined);
    assert.equal((await readInstallerSources({ home }, items)).has('project'), false);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('accepts old project receipts without a skill path as repository-only display evidence and ignores excluded directories', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-installer-'));
  try {
    const projectPath = join(base, 'project'); const path = join(projectPath, '.codex/skills/old/SKILL.md'); const hash = await fixture(path, 'old');
    for (const excluded of ['.git', 'node_modules']) { await mkdir(join(dirname(path), excluded)); await writeFile(join(dirname(path), excluded, 'ignored'), 'ignored'); }
    await lock(join(projectPath, 'skills-lock.json'), 1, { old: { sourceType: 'github', source: 'new-owner/unmapped-suite', computedHash: hash } });
    assert.deepEqual((await readInstallerSources({ home: join(base, 'home'), projectPath }, [installation('old', path, 'project')])).get('old'), { repository: 'https://github.com/new-owner/unmapped-suite', subpath: '' });
    await symlink(path, join(dirname(path), 'new-link'));
    assert.equal((await readInstallerSources({ home: join(base, 'home'), projectPath }, [installation('old', path, 'project')])).size, 0);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('ignores stale, unknown-version, malformed, oversized, symlinked and untrusted lock entries', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-installer-'));
  try {
    const home = join(base, 'home'); const path = join(home, '.claude/skills/test/SKILL.md'); const hash = await fixture(path, 'test'); const lockPath = join(home, '.agents/.skill-lock.json');
    const items = [installation('test', path)];
    for (const extra of [
      { source: 'https://github.com/new-owner/unmapped-suite' }, { source: 'owner/../repo' }, { source: 'owner/repo?token=secret' },
      { sourceUrl: 'https://user:secret@github.com/new-owner/unmapped-suite' }, { sourceType: 'local' },
      { skillPath: '../test/SKILL.md' }, { skillPath: '/test/SKILL.md' }, { skillPath: 'skills\\test\\SKILL.md' },
      { ref: '../main' }, { ref: 'main?token=secret' }, { skillFolderHash: 'f'.repeat(64) }, { skillFolderHash: 'x'.repeat(40) },
    ]) {
      await lock(lockPath, 3, { test: receipt(hash, true, extra) });
      assert.equal((await readInstallerSources({ home }, items)).size, 0, JSON.stringify(extra));
    }
    for (const version of [1, 2, 4]) { await lock(lockPath, version, { test: receipt(hash, true) }); assert.equal((await readInstallerSources({ home }, items)).size, 0); }
    for (const value of ['{bad', JSON.stringify({ version: 3, skills: [] }), ' '.repeat(1024 * 1024 + 1)]) { await writeFile(lockPath, value); assert.equal((await readInstallerSources({ home }, items)).size, 0); }
    await lock(lockPath, 3, Object.fromEntries(Array.from({ length: 2001 }, (_, index) => [`test-${index}`, receipt(hash, true)])));
    assert.equal((await readInstallerSources({ home }, items)).size, 0);
    const target = join(base, 'lock.json'); await lock(target, 3, { test: receipt(hash, true) }); await rm(lockPath); await symlink(target, lockPath);
    assert.equal((await readInstallerSources({ home }, items)).size, 0);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('does not source unmanaged paths, plugin scopes or ambiguous matching receipts', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-installer-'));
  try {
    const home = join(base, 'home'); const path = join(home, '.claude/skills/test/SKILL.md'); const hash = await fixture(path, 'Test');
    const outside = join(base, 'elsewhere/test/SKILL.md'); await fixture(outside, 'Test');
    await lock(join(home, '.agents/.skill-lock.json'), 3, { Test: receipt(hash, true), test: receipt(hash, true, { source: 'another-owner/suite' }) });
    assert.equal((await readInstallerSources({ home }, [installation('ambiguous', path), installation('outside', outside), { ...installation('plugin', path), scope: 'plugin' }])).size, 0);
  } finally { await rm(base, { recursive: true, force: true }); }
});
