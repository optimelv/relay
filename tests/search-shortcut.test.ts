import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { searchShortcut, shortcutPreference } from '../server/search-shortcut.js';
import { quickMatches, quickSearchRows, type SearchShortcut } from '../src/shared/quick-search.js';
import type { Installation, Snapshot } from '../src/shared/types.js';

function setup(initial: SearchShortcut = 'Alt+R') {
  const handlers = new Map<string, () => void>();
  const registry = {
    register(key: string, handler: () => void) {
      if (handlers.has(key)) return false;
      handlers.set(key, handler);
      return true;
    },
    unregister(key: string) { handlers.delete(key); },
  };
  const store = { load: () => initial, save: (key: SearchShortcut) => { initial = key; } };
  let opens = 0;
  const create = () => searchShortcut(registry, store, () => opens++);
  return { handlers, registry, store, create, opens: () => opens };
}

test('global search is opt-out, persists changes and releases only its own shortcut', () => {
  const { handlers, create, opens } = setup();
  const first = create();
  assert.equal(handlers.size, 0); // a headless MCP launch never starts the shortcut
  assert.deepEqual(first.start(), { preference: 'Alt+R', active: true });
  first.start();
  handlers.get('Alt+R')!();
  assert.equal(opens(), 1);
  first.configure('Alt+Command+R');
  assert.deepEqual([...handlers.keys()], ['Alt+Command+R']);
  first.dispose();
  const second = create();
  assert.deepEqual(second.start(), { preference: 'Alt+Command+R', active: true });
  second.configure('off');
  second.dispose();
  assert.deepEqual(create().start(), { preference: 'off', active: false });
  assert.equal(handlers.size, 0);
});

test('a busy shortcut stays with its owner, retry succeeds when available', () => {
  const { handlers, create } = setup();
  const otherApp = () => {};
  handlers.set('Alt+R', otherApp);
  const binding = create();
  assert.deepEqual(binding.start(), { preference: 'Alt+R', active: false });
  assert.throws(() => binding.configure('Alt+R'), /unavailable/);
  assert.equal(handlers.get('Alt+R'), otherApp);
  handlers.delete('Alt+R');
  assert.equal(binding.configure('Alt+R').active, true);
  handlers.set('Alt+Command+R', otherApp);
  assert.throws(() => binding.configure('Alt+Command+R'), /unavailable/);
  assert.deepEqual(binding.status(), { preference: 'Alt+R', active: true });
  binding.dispose();
  assert.equal(handlers.get('Alt+Command+R'), otherApp);
});

test('failed shortcut saves roll back a new registration and preserve the old binding', () => {
  const { handlers, store, create } = setup();
  const binding = create();
  binding.start();
  store.save = () => { throw new Error('disk full'); };
  assert.throws(() => binding.configure('Alt+Command+R'), /unchanged/);
  assert.throws(() => binding.configure('off'), /unchanged/);
  assert.deepEqual([...handlers.keys()], ['Alt+R']);
  assert.deepEqual(binding.status(), { preference: 'Alt+R', active: true });
});

test('preferences survive restart and invalid files never claim a key', t => {
  const dir = mkdtempSync(join(tmpdir(), 'relay-shortcut-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(shortcutPreference(dir).load(), 'Alt+R');
  for (const key of ['Alt+Command+R', 'off', 'Alt+R'] as const) {
    shortcutPreference(dir).save(key);
    assert.equal(shortcutPreference(dir).load(), key);
  }
  for (const invalid of ['{', '"Command+R"', 'null']) {
    writeFileSync(join(dir, 'search-shortcut.json'), invalid);
    assert.equal(shortcutPreference(dir).load(), 'off');
  }
});

const file: Installation = {
  id: 'a', name: 'write-letters', description: 'Draft targeted cover letters.', agent: 'codex',
  enabled: true, path: '/private/fixture/write-letters/SKILL.md', scope: 'user',
};
function view(installations: Installation[]): Snapshot {
  return {
    agents: [], collections: [], projects: [{ id: 'foo', name: 'Atlas', path: '/private/Atlas' }],
    packages: [{ id: 'p', name: 'Career', skillCount: installations.length, description: '', collectionIds: [], updateState: 'unknown', installations }],
    warnings: [], selectedProjectId: 'foo', scannedAt: '',
  };
}

test('search shares a result across agents, keeps scopes distinct and hides private paths and non-skills', () => {
  const rows = quickSearchRows(view([file, { ...file, agent: 'claude', id: 'b' },
    { ...file, id: 'c', scope: 'project', projectPath: '/private/Atlas' },
    { ...file, id: 'd', path: '/private/fixture/plugin.json' }]));
  assert.equal(rows.length, 3);
  assert.doesNotMatch(JSON.stringify(rows), /\/private/);
  const result = quickMatches(rows, ['codex', 'claude'], 'cover letter');
  assert.deepEqual(result.map(r => [r.row.scope, r.agents]), [['Personal', ['codex', 'claude']], ['Project / Atlas', ['codex']]]);
  assert.deepEqual(quickMatches(rows, ['claude'], 'career').map(r => r.row.id), ['b']);
});

test('name matches rank ahead of metadata, hidden agents cannot add matches', () => {
  const rows = quickSearchRows(view([file, { ...file, name: 'cover', id: 'z' },
    { ...file, name: 'cover-letter', id: 'n' }, { ...file, agent: 'claude', id: 'b', description: 'Internships' }]));
  assert.deepEqual(quickMatches(rows, ['codex'], 'cover').map(r => r.row.id), ['z', 'n', 'a']);
  assert.equal(quickMatches(rows, ['codex'], 'internships').length, 0);
  assert.equal(quickMatches(rows, ['claude'], 'cover').length, 0);
});
