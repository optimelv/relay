import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs, { type FSWatcher, type WatchListener } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { watchNativeSkills } from '../server/native-watch.js';

// Immediate recursive traversal per filesystem event would fail this burst regression.
test('native plugin event bursts defer directory traversal and publish one refresh', async context => {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-watch-storm-')); const home = join(base, 'home');
  const plugins = join(home, '.codex/plugins'); await mkdir(join(plugins, 'cache/vendor/kit/1/skills/hello'), { recursive: true });
  const listeners = new Map<string, WatchListener<string>>();
  const readdir = fs.readdirSync; let scans = 0; let changes = 0;
  context.mock.method(fs, 'watch', (path: fs.PathLike, _options: unknown, listener: WatchListener<string>) => {
    listeners.set(String(path), listener);
    return Object.assign(new EventEmitter(), { close() {} }) as FSWatcher;
  });
  context.mock.method(fs, 'readdirSync', (...args: Parameters<typeof readdir>) => { scans++; return Reflect.apply(readdir, fs, args); });
  syncBuiltinESMExports();
  const watcher = watchNativeSkills({ home }, () => changes++);
  try {
    const listener = listeners.get(plugins)!; assert.ok(listener);
    const initialScans = scans;
    for (let index = 0; index < 1000; index++) listener('rename', `cache/vendor/kit/1/skills/hello/file-${index}.md`);
    assert.equal(scans, initialScans, 'filesystem callbacks must leave recursive traversal to the debounce timer');
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(changes, 1); assert.ok(scans > initialScans);
    assert.ok(scans < initialScans * 4, 'one burst must not traverse native directories per event');
  } finally {
    watcher.close(); context.mock.restoreAll(); syncBuiltinESMExports(); await rm(base, { recursive: true, force: true });
  }
});

test('equivalent project snapshots avoid native traversal while events and new projects still refresh', async context => {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-watch-projects-')); const home = join(base, 'home');
  const first = join(base, 'first'); const second = join(base, 'second');
  await Promise.all([join(home, '.codex/plugins/cache/fixture/skills/tool'), first, second].map(path => mkdir(path, { recursive: true })));
  const listeners = new Map<string, WatchListener<string>>();
  const readdir = fs.readdirSync; let scans = 0; let changes = 0;
  context.mock.method(fs, 'watch', (path: fs.PathLike, _options: unknown, listener: WatchListener<string>) => {
    listeners.set(String(path), listener);
    return Object.assign(new EventEmitter(), { close() {} }) as FSWatcher;
  });
  context.mock.method(fs, 'readdirSync', (...args: Parameters<typeof readdir>) => { scans++; return Reflect.apply(readdir, fs, args); });
  syncBuiltinESMExports();
  const watcher = watchNativeSkills({ home }, () => changes++);
  try {
    const initial = scans; watcher.setProjects([]);
    assert.equal(scans, initial, 'the initial empty project snapshot must reuse constructor registration');
    watcher.setProjects([first, second]); assert.ok(scans > initial);
    await new Promise(resolve => setTimeout(resolve, 400));
    const registered = scans;
    watcher.setProjects([second, join(first, '.'), first]); watcher.setProjects([first, second]);
    assert.equal(scans, registered, 'order, duplicate roots and equivalent absolute paths must not retraverse native files');
    listeners.get(join(home, '.codex/plugins'))!('rename', 'cache/fixture/skills/new/SKILL.md');
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(changes, 1); assert.ok(scans > registered, 'native events must still discover changed directories');
    const refreshed = scans; watcher.setProjects([first]);
    assert.ok(scans > refreshed, 'removing a project must rebuild observation');
  } finally {
    watcher.close(); context.mock.restoreAll(); syncBuiltinESMExports(); await rm(base, { recursive: true, force: true });
  }
});
