import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { findHistoricalSkillRevisionViaGit } from '../server/github.js';

const repository = 'https://github.com/example/skills';
const path = 'skills/public/SKILL.md';
const sha = 'a'.repeat(40); const older = 'b'.repeat(40);
const bytes = Buffer.from([0x61, 0x0a, 0xff, 0x62]);
const hash = createHash('sha256').update(bytes).digest('hex');
const result = (value: Buffer | string = '', code = 0) => ({ stdout: String(value), bytes: Buffer.isBuffer(value) ? value : Buffer.from(value), code });

test('uses isolated shallow filtered Git history and compares raw bytes without uploading them', async () => {
  const staging = await mkdtemp(join(tmpdir(), 'relay-git-history-test-')); const commands: string[][] = [];
  try {
    const found = await findHistoricalSkillRevisionViaGit(repository, path, [hash], staging, async (args, cwd, limits) => {
      commands.push(args); assert.ok(cwd?.startsWith(staging)); assert.ok(limits!.timeoutMs <= 30_000);
      assert.ok(args.includes('core.hooksPath=/dev/null')); assert.ok(args.includes('http.followRedirects=false'));
      assert.equal(args.some(arg => arg.includes(hash)), false);
      if (args.includes('clone')) { assert.ok(args.includes('--filter=blob:none')); assert.ok(args.includes('--no-checkout')); assert.ok(args.includes('--depth')); assert.ok(args.includes('256')); assert.ok(args.includes('--no-recurse-submodules')); return result(); }
      if (args.includes('log')) { assert.deepEqual(args.slice(-6), ['log', '-10', '--format=%H', 'HEAD', '--', path]); return result(`${sha}\n${older}\n`); }
      if (args.includes('ls-tree')) return result(`100644 blob ${sha}\t${path}\n`);
      if (args.includes('-s')) return result('4\n');
      assert.equal(limits!.outputLimit, 256 * 1024);
      return result(args.at(-1)!.startsWith(older) ? bytes : Buffer.from('new'));
    });
    assert.equal(found, older); assert.ok(commands.length <= 32); assert.deepEqual(await readdir(staging), []);
  } finally { await rm(staging, { recursive: true, force: true }); }
});

test('invalid public inputs fail before staging or network work', async () => {
  const never = async () => { throw new Error('unexpected command'); };
  for (const repo of ['file:///tmp/source', `${repository}.git`, `${repository}/tree/main`, 'https://user:secret@github.com/example/skills']) await assert.rejects(findHistoricalSkillRevisionViaGit(repo, path, [hash], '/unreachable/relay', never), /clean public/);
  for (const skillPath of ['../SKILL.md', '/SKILL.md', 'a/../SKILL.md', 'README.md']) await assert.rejects(findHistoricalSkillRevisionViaGit(repository, skillPath, [hash], '/unreachable/relay', never), /safe repository/);
  await assert.rejects(findHistoricalSkillRevisionViaGit(repository, path, ['bad'], '/unreachable/relay', never), /SHA256/);
});

test('empty history, deletion commits and nonmatching payloads stay unknown and staging is removed', async () => {
  const staging = await mkdtemp(join(tmpdir(), 'relay-git-history-test-'));
  try {
    for (const kind of ['empty', 'deleted', 'unmatched']) {
      assert.equal(await findHistoricalSkillRevisionViaGit(repository, path, [hash], staging, async args => {
        if (args.includes('log')) return result(kind === 'empty' ? '' : `${sha}\n`);
        if (args.includes('ls-tree')) return result(kind === 'deleted' ? '' : `100644 blob ${sha}\t${path}\n`);
        if (args.includes('-s')) return result('9\n');
        if (args.includes('blob')) return result('unmatched');
        return result();
      }), undefined);
      assert.deepEqual(await readdir(staging), []);
    }
  } finally { await rm(staging, { recursive: true, force: true }); }
});

test('clone failure, malformed history, oversize and command limit errors preserve cleanup', async () => {
  const staging = await mkdtemp(join(tmpdir(), 'relay-git-history-test-'));
  try {
    for (const failure of ['clone', 'history', 'symlink', 'size', 'limit']) {
      await assert.rejects(findHistoricalSkillRevisionViaGit(repository, path, [hash], staging, async args => {
        if (args.includes('clone')) return result('', failure === 'clone' ? 1 : 0);
        if (args.includes('log')) return result(failure === 'history' ? 'malformed\n' : `${sha}\n`);
        if (args.includes('ls-tree')) return result(`${failure === 'symlink' ? '120000' : '100644'} blob ${sha}\t${path}\n`);
        if (args.includes('-s')) return result(failure === 'size' ? `${256 * 1024 + 1}\n` : '4\n');
        throw new Error('Git command exceeded limits');
      }), /failed|Invalid|limit|regular Git blob/);
      assert.deepEqual(await readdir(staging), []);
    }
  } finally { await rm(staging, { recursive: true, force: true }); }
});
