import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { bundle, marker, parse, compareVersions, destination, status, decide, transact } from '../installer/lifecycle.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'relay-install-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = join(dir, bundle);
  const inspect = path => JSON.parse(readFileSync(join(path, 'signature'), 'utf8'));
  const check = () => status(dir, inspect);
  function put(version, options = {}) {
    const expected = check();
    const copy = (_, target) => {
      mkdirSync(target);
      writeFileSync(join(target, 'signature'), JSON.stringify({ version, hash: 'verified-' + version }));
    };
    transact({ dir, expected, version, candidate: version, inspect, copy, running: () => false, ...options });
  }
  return { dir, app, inspect, put, check };
}

test('installer commands are explicit, with no default installation or implicit downgrade', () => {
  assert.equal(parse([]).command, 'help');
  for (const bad of [['drop'], ['update', '--force'], ['install', '--app-dir', '/'], ['uninstall', '--app-dir', '..'], ['doctor', '--app-dir']])
    assert.throws(() => parse(bad));
  assert.equal(parse(['install', '--app-dir', '/tmp/My Apps']).directory, '/tmp/My Apps');
  assert.equal(compareVersions('0.12.0', '0.2.3'), 1);
  assert.throws(() => compareVersions('1.0.0/../', '0.2.3'));
  assert.equal(decide('install', null, '1.0.0'), 'build');
  assert.equal(decide('uninstall', null, '1.0.0'), 'absent');
  assert.throws(() => decide('update', null, '1.0.0'), /not installed/);
  const old = { version: '1.1.0' };
  assert.equal(decide('install', old, '1.1.0'), 'current');
  assert.equal(decide('doctor', old, '1.2.0'), 'upgrade available');
  assert.equal(decide('update', old, '1.2.0'), 'build');
  assert.throws(() => decide('install', old, '1.2.0'), /update instead/);
  assert.throws(() => decide('update', old, '1.0.0'), /downgrade/);
});

test('install, update and remove only the owned bundle and receipt', t => {
  const { dir, app, check, put } = fixture(t);
  const sibling = join(dir, 'unrelated');
  writeFileSync(sibling, 'private');
  put('0.1.0');
  assert.equal(check().version, '0.1.0');
  put('0.2.0');
  assert.equal(check().version, '0.2.0');
  put(null);
  assert.equal(check(), null);
  assert.equal(existsSync(app), false);
  assert.equal(readFileSync(sibling, 'utf8'), 'private');
});

test('reject conflicting copies, symlinks, unmanaged bundles and stale receipts', t => {
  const a = fixture(t), b = fixture(t);
  const dirs = [a.dir, b.dir];
  mkdirSync(a.app);
  assert.throws(a.check, /original installer/);
  assert.throws(() => destination(b.dir, dirs), /Existing Relay/);
  symlinkSync(a.app, b.app);
  assert.throws(b.check, /linked app/);
  assert.throws(() => destination(undefined, dirs), /Multiple/);
  writeFileSync(join(a.dir, marker), 'invalid');
  assert.throws(a.check, /Invalid Relay/);
  const c = fixture(t);
  c.put('1.0.0');
  writeFileSync(join(c.app, 'signature'), JSON.stringify({ version: '1.0.0', hash: 'unrelated' }));
  assert.throws(() => c.put(null), /changed outside/);
  assert.ok(existsSync(c.app));
});

test('overlapping operations and interrupted installs never remove an existing app', t => {
  const { app, dir, put, check } = fixture(t);
  put('1.0.0');
  assert.throws(() => put(null, { running: () => true }), /Quit/);
  assert.throws(() => put('2.0.0', { expected: null }), /changed while/);
  assert.throws(() => put('2.0.0', { version: '2.1.0' }), /version/);
  assert.throws(() => put('2.0.0', { copy: () => { throw new Error('disk full'); } }), /disk full/);
  mkdirSync(join(dir, '.relay-transaction.noindex'));
  assert.throws(() => put(null), /interrupted/);
  assert.ok(existsSync(app));
  assert.equal(check().version, '1.0.0');
});

test('failed final verification restores old app and receipt, including first-install failure', t => {
  for (const prior of [null, '1.0.0']) {
    const { app, put, inspect, check } = fixture(t);
    if (prior) put(prior);
    assert.throws(() => put('1.1.0', { inspect(path) {
      const current = inspect(path);
      if (path === app && current.version === '1.1.0') throw new Error('signature error');
      return current;
    } }), /signature error/);
    assert.equal(check()?.version ?? null, prior);
  }
});
