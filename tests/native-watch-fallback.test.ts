import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs, { type FSWatcher } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { watchNativeSkills } from '../server/native-watch.js';

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => boolean) { const end = Date.now() + 8000; while (!check() && Date.now() < end) await delay(20); assert.ok(check(), 'failed native watcher recovered automatically'); }
async function write(path: string, content = 'fixture') { await mkdir(dirname(path), { recursive: true }); await writeFile(path, content); }
const emfile = () => Object.assign(new Error('fixture watch exhaustion'), { code: 'EMFILE' });

test('synchronous EMFILE detects external installs, same-size edits, removals, settings and missing projects', async context => {
  const base = await mkdtemp(join(tmpdir(), 'relay-watch-fallback-')); const home = join(base, 'home'); await mkdir(home);
  let attempts = 0; let changes = 0;
  context.mock.method(fs, 'watch', () => { attempts++; throw emfile(); }); syncBuiltinESMExports();
  const watcher = watchNativeSkills({ home }, () => changes++);
  try {
    const skill = join(home, '.claude/skills/new/SKILL.md');
    await write(skill, 'first'); await until(() => changes === 1);
    await write(skill, 'other'); await until(() => changes === 2);
    await rm(dirname(skill), { recursive: true }); await until(() => changes === 3);
    await write(join(home, '.codex/config.toml'), 'fixture = true'); await until(() => changes === 4);
    const project = join(base, 'missing/project'); watcher.setProjects([project]);
    await write(join(project, '.agents/skills/new/SKILL.md')); await until(() => changes === 5);
    const registered = attempts; await delay(5700); assert.equal(attempts, registered, 'failed watches must not be repeatedly registered'); assert.equal(changes, 5);
    watcher.setProjects([]); await write(join(project, '.agents/skills/new/SKILL.md'), 'detached'); await delay(5700); assert.equal(changes, 5);
  } finally { watcher.close(); context.mock.restoreAll(); syncBuiltinESMExports(); await rm(base, { recursive: true, force: true }); }
});

test('asynchronous watcher errors preserve edits made before error delivery and remain quiet afterward', async context => {
  const base = await mkdtemp(join(tmpdir(), 'relay-watch-error-')); const home = join(base, 'home'); const skill = join(home, '.claude/skills/new/SKILL.md'); await write(skill, 'first');
  const handles: Array<FSWatcher & { closed: boolean }> = []; let changes = 0;
  context.mock.method(fs, 'watch', () => {
    const handle = Object.assign(new EventEmitter(), { closed: false, close() { this.closed = true; } }) as FSWatcher & { closed: boolean };
    handles.push(handle); return handle;
  }); syncBuiltinESMExports();
  const watcher = watchNativeSkills({ home }, () => changes++);
  try {
    // No watch event is delivered for this edit before the backend reports its failure.
    fs.writeFileSync(skill, 'other'); for (const handle of handles) handle.emit('error', emfile());
    await until(() => changes === 1); assert.ok(handles.every(handle => handle.closed));
    await delay(5700); assert.equal(changes, 1);
    watcher.close(); await write(skill, 'closed'); await delay(5700); assert.equal(changes, 1);
  } finally { watcher.close(); context.mock.restoreAll(); syncBuiltinESMExports(); await rm(base, { recursive: true, force: true }); }
});

test('fallback ignores unrelated and usage files, preserves snapshots on read errors, and stops scanning on close', async context => {
  const base = await mkdtemp(join(tmpdir(), 'relay-watch-quiet-')); const home = join(base, 'home'); const project = join(base, 'project'); const plugin = join(home, '.claude/plugins/cache/vendor/kit');
  const skill = join(plugin, 'skills/new/SKILL.md'); await write(skill, 'first'); await mkdir(project);
  let changes = 0; let reads = 0; let denied = false; const lstat = fs.lstatSync;
  context.mock.method(fs, 'watch', () => { throw emfile(); });
  context.mock.method(fs, 'lstatSync', (...args: Parameters<typeof lstat>) => { reads++; if (denied && String(args[0]) === skill) throw Object.assign(new Error('fixture transient read error'), { code: 'EACCES' }); return Reflect.apply(lstat, fs, args); }); syncBuiltinESMExports();
  const watcher = watchNativeSkills({ home }, () => changes++); watcher.setProjects([project]);
  try {
    await write(join(plugin, '.in_use/runtime')); await write(join(plugin, '.git/objects/ignored')); await write(join(plugin, 'node_modules/ignored/index.js')); await write(join(project, 'README.md'));
    await delay(5700); assert.equal(changes, 0, 'unchanged and irrelevant trees stay quiet through the maximum poll interval and debounce');
    denied = true; await write(skill, 'other'); await delay(5700); assert.equal(changes, 0, 'transient unreadable files must not look deleted');
    denied = false; await until(() => changes === 1);
    watcher.close(); const closedReads = reads; await write(skill, 'after close'); await delay(5700); assert.equal(reads, closedReads); assert.equal(changes, 1);
  } finally { watcher.close(); context.mock.restoreAll(); syncBuiltinESMExports(); await rm(base, { recursive: true, force: true }); }
});

test('healthy watchers do not start a metadata polling loop', async context => {
  const base = await mkdtemp(join(tmpdir(), 'relay-watch-healthy-')); const home = join(base, 'home'); await write(join(home, '.claude/skills/new/SKILL.md'));
  let reads = 0; const lstat = fs.lstatSync;
  context.mock.method(fs, 'watch', () => Object.assign(new EventEmitter(), { close() {} }) as FSWatcher);
  context.mock.method(fs, 'lstatSync', (...args: Parameters<typeof lstat>) => { reads++; return Reflect.apply(lstat, fs, args); }); syncBuiltinESMExports();
  const watcher = watchNativeSkills({ home }, () => assert.fail('quiet healthy watcher must not publish'));
  try { await delay(450); const baseline = reads; await delay(5700); assert.equal(reads, baseline); }
  finally { watcher.close(); context.mock.restoreAll(); syncBuiltinESMExports(); await rm(base, { recursive: true, force: true }); }
});

test('an unreadable initial snapshot reconciles once when the native file becomes readable', async context => {
  const base = await mkdtemp(join(tmpdir(), 'relay-watch-initial-read-')); const home = join(base, 'home'); const skill = join(home, '.claude/skills/new/SKILL.md'); await write(skill);
  let denied = true; let changes = 0; const lstat = fs.lstatSync;
  context.mock.method(fs, 'watch', () => { throw emfile(); });
  context.mock.method(fs, 'lstatSync', (...args: Parameters<typeof lstat>) => { if (denied && String(args[0]) === skill) throw Object.assign(new Error('fixture initial read error'), { code: 'EACCES' }); return Reflect.apply(lstat, fs, args); }); syncBuiltinESMExports();
  const watcher = watchNativeSkills({ home }, () => changes++);
  try {
    await delay(5700); assert.equal(changes, 0);
    await write(skill, 'changed while unreadable'); denied = false; await until(() => changes === 1);
    await delay(5700); assert.equal(changes, 1);
  } finally { watcher.close(); context.mock.restoreAll(); syncBuiltinESMExports(); await rm(base, { recursive: true, force: true }); }
});

test('quiet fallback backs off to five seconds and actual changes or native events restore one second', async context => {
  const base = await mkdtemp(join(tmpdir(), 'relay-watch-backoff-')); const home = join(base, 'home'); const skill = join(home, '.claude/skills/new/SKILL.md'); const plugins = join(home, '.codex/plugins'); await write(skill); await mkdir(plugins, { recursive: true });
  let reads = 0; let changes = 0; let nativeEvent: ((event: string, filename: string) => void) | undefined; const lstat = fs.lstatSync;
  context.mock.method(fs, 'watch', (path: fs.PathLike, _options: unknown, listener: typeof nativeEvent) => { if (String(path) !== plugins) throw emfile(); nativeEvent = listener; return Object.assign(new EventEmitter(), { close() {} }) as FSWatcher; });
  context.mock.method(fs, 'lstatSync', (...args: Parameters<typeof lstat>) => { if (String(args[0]) === skill) reads++; return Reflect.apply(lstat, fs, args); }); syncBuiltinESMExports();
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const watcher = watchNativeSkills({ home }, () => changes++);
  try {
    let previous = reads;
    for (const interval of [1000, 2000, 4000, 5000]) {
      context.mock.timers.tick(interval - 1); assert.equal(reads, previous, `no early metadata poll before ${interval}ms`);
      context.mock.timers.tick(1); assert.equal(reads, ++previous);
    }
    fs.writeFileSync(skill, 'first edit'); context.mock.timers.tick(5000); assert.equal(reads, ++previous);
    context.mock.timers.tick(300); assert.equal(changes, 1);
    fs.writeFileSync(skill, 'second edit'); context.mock.timers.tick(700); assert.equal(reads, ++previous, 'actual change restores a one-second poll');
    context.mock.timers.tick(300); assert.equal(changes, 2);
    context.mock.timers.tick(700); context.mock.timers.tick(2000); context.mock.timers.tick(4000);
    previous = reads; nativeEvent!('change', 'manifest.json'); context.mock.timers.tick(1000);
    assert.equal(reads, previous + 1, 'native event pulls a pending five-second poll forward');
  } finally { watcher.close(); context.mock.timers.reset(); context.mock.restoreAll(); syncBuiltinESMExports(); await rm(base, { recursive: true, force: true }); }
});

test('registration reconciles a second root and an immediate file edit when macOS coalesces events', async context => {
  const base = await mkdtemp(join(tmpdir(), 'relay-watch-rebind-'));
  const home = join(base, 'home');
  const codexHome = join(base, 'one');
  const claudeConfigDir = join(base, 'two');
  await mkdir(home);
  let onParent: ((event: string, file: string) => void) | undefined;
  context.mock.method(fs, 'watch', (path: string, _options: object, listener: typeof onParent) => {
    if (path === base) onParent = listener;
    return Object.assign(new EventEmitter(), { close() {} }) as FSWatcher;
  });
  syncBuiltinESMExports();
  let changes = 0;
  const watcher = watchNativeSkills({ home, codexHome, claudeConfigDir }, () => changes++);
  try {
    await delay(450);
    await write(join(codexHome, 'skills/first/SKILL.md'));
    assert.ok(onParent);
    onParent('rename', 'one');
    await until(() => changes === 1);
    // No OS events arrive for either of these changes.
    const file = join(claudeConfigDir, 'skills/second/SKILL.md');
    await write(file, 'one');
    await until(() => changes === 2);
    await write(file, 'two');
    await until(() => changes === 3);
    await delay(650);
    assert.equal(changes, 3);
  } finally { watcher.close(); context.mock.restoreAll(); syncBuiltinESMExports(); await rm(base, { recursive: true, force: true }); }
});
