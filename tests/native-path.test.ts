import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { nativePath } from '../server/native-path.js';

test('GUI launch retains inherited precedence and makes native npm shebang runtimes available', async () => {
  const base = await mkdtemp('/private/tmp/relay-native-path-');
  try {
    const bin = join(base, '.local/bin'); await mkdir(bin, { recursive: true });
    const node = join(bin, 'node'); await writeFile(node, '#!/bin/sh\nprintf "fixture-node"\n'); await chmod(node, 0o700);
    const cli = join(base, 'codex'); await writeFile(cli, '#!/usr/bin/env node\n'); await chmod(cli, 0o700);
    await assert.rejects(promisify(execFile)(cli, [], { env: { PATH: '/usr/bin:/bin' } }));
    const path = nativePath(base, '/usr/bin:/bin:/usr/bin');
    assert.equal(path.split(':')[0], '/usr/bin'); assert.equal(path.split(':').filter(part => part === '/usr/bin').length, 1);
    assert.equal((await promisify(execFile)(cli, [], { env: { PATH: path } })).stdout, 'fixture-node');
  } finally { await rm(base, { recursive: true, force: true }); }
});
