import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { readGitOrigins } from '../server/git-provenance.js';
import type { Installation } from '../src/shared/types.js';

const sha = 'a'.repeat(40);
const installation = (path: string): Installation => ({ id: 'skill', path, name: 'private-name', description: '', agent: 'codex', scope: 'user', enabled: true });
async function skill(root: string): Promise<string> { const path = join(root, 'skills/one/SKILL.md'); await mkdir(dirname(path), { recursive: true }); await writeFile(path, 'private fixture'); return path; }
async function repository(root: string, remote: string): Promise<void> { await mkdir(join(root, '.git'), { recursive: true }); await writeFile(join(root, '.git/config'), `[remote "origin"]\n url = ${remote}\n`); await writeFile(join(root, '.git/HEAD'), sha); }

test('finds a canonical linked skill checkout and reads its branch without running Git', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-git-origin-'));
  try {
    const root = join(base, 'checkout'); await skill(root); await repository(root, 'git@github.com:Acme/Suite.git');
    await mkdir(join(root, '.git/refs/heads'), { recursive: true }); await writeFile(join(root, '.git/HEAD'), 'ref: refs/heads/main\n'); await writeFile(join(root, '.git/refs/heads/main'), sha);
    const link = join(base, 'native'); await symlink(join(root, 'skills/one'), link);
    assert.deepEqual((await readGitOrigins([installation(join(link, 'SKILL.md'))])).get('skill'), { repository: 'https://github.com/acme/suite', revision: sha, subpath: 'skills/one' });
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('accepts clean HTTPS and SSH GitHub origins and suppresses local, foreign or unsafe remotes', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-git-origin-'));
  try {
    const path = await skill(base);
    for (const remote of ['https://github.com/acme/suite', 'https://github.com/acme/suite.git', 'ssh://git@github.com/acme/suite.git']) {
      await repository(base, remote); assert.equal((await readGitOrigins([installation(path)])).get('skill')?.repository, 'https://github.com/acme/suite');
    }
    for (const remote of ['/private/repository', 'https://git.example.com/acme/private', 'https://token@github.com/acme/suite', 'https://github.com/acme/../suite', 'https://github.com/acme/%2e%2e', 'https://github.com/acme/suite?token=secret', 'ssh://other@github.com/acme/suite']) {
      await repository(base, remote); assert.deepEqual((await readGitOrigins([installation(path)])).get('skill'), {});
    }
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('rejects symlinked and oversized config and never follows a traversing or symlinked branch ref', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-git-origin-'));
  try {
    const path = await skill(base); await repository(base, 'https://github.com/acme/suite');
    const config = join(base, '.git/config'); await rm(config); const other = join(base, 'other'); await writeFile(other, '[remote "origin"]\nurl = https://github.com/acme/leak\n'); await symlink(other, config);
    assert.deepEqual((await readGitOrigins([installation(path)])).get('skill'), {});
    await rm(config); await writeFile(config, 'x'.repeat(256 * 1024 + 1)); assert.deepEqual((await readGitOrigins([installation(path)])).get('skill'), {});
    await repository(base, 'https://github.com/acme/suite'); await writeFile(join(base, '.git/HEAD'), 'ref: refs/heads/../../other'); assert.equal((await readGitOrigins([installation(path)])).get('skill')?.revision, undefined);
    await mkdir(join(base, 'outside')); await writeFile(join(base, 'outside/main'), sha); await mkdir(join(base, '.git/refs')); await symlink(join(base, 'outside'), join(base, '.git/refs/heads')); await writeFile(join(base, '.git/HEAD'), 'ref: refs/heads/main'); assert.equal((await readGitOrigins([installation(path)])).get('skill')?.revision, undefined);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('has no entry outside a checkout and conservatively suppresses worktree pointers', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-git-origin-'));
  try {
    const path = await skill(base); assert.equal((await readGitOrigins([installation(path)])).has('skill'), false);
    await writeFile(join(base, '.git'), 'gitdir: ../../untrusted/worktree\n'); assert.deepEqual((await readGitOrigins([installation(path)])).get('skill'), {});
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('reads a normal worktree origin from its shared Git directory and its own HEAD', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-git-origin-'));
  try {
    const checkout = join(base, 'linked'); const path = await skill(checkout); const main = join(base, 'main'); await repository(main, 'https://github.com/acme/suite.git');
    const git = join(main, '.git/worktrees/linked'); await mkdir(git, { recursive: true }); await writeFile(join(git, 'commondir'), '../..\n'); await writeFile(join(git, 'HEAD'), 'ref: refs/heads/work\n');
    await mkdir(join(main, '.git/refs/heads'), { recursive: true }); await writeFile(join(main, '.git/refs/heads/work'), 'b'.repeat(40)); await writeFile(join(checkout, '.git'), `gitdir: ${git}\n`);
    assert.deepEqual((await readGitOrigins([installation(path)])).get('skill'), { repository: 'https://github.com/acme/suite', revision: 'b'.repeat(40), subpath: 'skills/one' });
    await rm(join(main, '.git/refs/heads/work')); await writeFile(join(main, '.git/packed-refs'), `${'c'.repeat(40)} refs/heads/work\n`);
    assert.equal((await readGitOrigins([installation(path)])).get('skill')?.revision, 'c'.repeat(40));
    await writeFile(join(git, 'commondir'), '../../../elsewhere'); assert.deepEqual((await readGitOrigins([installation(path)])).get('skill'), {});
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('reads exact packed branch refs when loose refs are absent and denies ambiguous or unsafe packed files', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-git-origin-'));
  try {
    const path = await skill(base); await repository(base, 'https://github.com/acme/suite'); await writeFile(join(base, '.git/HEAD'), 'ref: refs/heads/main\n');
    const packed = join(base, '.git/packed-refs'); await writeFile(packed, `# pack-refs with: peeled\n${sha} refs/heads/main-extra\n${'b'.repeat(40)} refs/heads/main\n^${'c'.repeat(40)}\n`);
    assert.equal((await readGitOrigins([installation(path)])).get('skill')?.revision, 'b'.repeat(40));
    await mkdir(join(base, '.git/refs/heads'), { recursive: true }); await writeFile(join(base, '.git/refs/heads/main'), sha); assert.equal((await readGitOrigins([installation(path)])).get('skill')?.revision, sha);
    await rm(join(base, '.git/refs/heads/main')); await writeFile(packed, `${sha} refs/heads/main\n${sha} refs/heads/main\n`); assert.equal((await readGitOrigins([installation(path)])).get('skill')?.revision, undefined);
    await writeFile(packed, 'invalid refs/heads/main\n'); assert.equal((await readGitOrigins([installation(path)])).get('skill')?.revision, undefined);
    await rm(packed); const outside = join(base, 'outside'); await writeFile(outside, `${sha} refs/heads/main\n`); await symlink(outside, packed); assert.equal((await readGitOrigins([installation(path)])).get('skill')?.revision, undefined);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('stops after twelve checkout ancestors', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-git-origin-'));
  try {
    await repository(base, 'https://github.com/acme/suite');
    for (const depth of [12, 13]) {
      const root = join(base, ...Array.from({ length: depth }, (_, index) => `level-${index}`)); await mkdir(root, { recursive: true }); const path = join(root, 'SKILL.md'); await writeFile(path, 'fixture');
      assert.equal((await readGitOrigins([installation(path)])).has('skill'), depth === 12);
    }
  } finally { await rm(base, { recursive: true, force: true }); }
});
