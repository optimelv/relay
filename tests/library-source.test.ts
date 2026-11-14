import assert from 'node:assert/strict';
import test from 'node:test';
import { librarySource } from '../src/lib/library-source.js';
import type { Installation } from '../src/shared/types.js';
const installation = (repository: string) => ({ source: { repository, subpath: '' } }) as Installation;
test('known GitHub sources are exposed without credentials or invented matches', () => {
  assert.equal(librarySource({ source: 'https://github.com/emilkowalski/skills/tree/main', installations: [] }), 'https://github.com/emilkowalski/skills');
  assert.equal(librarySource({ installations: [installation('https://github.com/new/unknown.git')] }), 'https://github.com/new/unknown');
  for (const source of ['javascript:alert(1)', 'https://github.com.evil.test/a/b', 'https://user:secret@github.com/a/b', 'https://github.com/owner', 'file:///tmp/a']) assert.equal(librarySource({ source, installations: [] }), undefined);
  assert.equal(librarySource({ installations: [] }), undefined);
  assert.equal(librarySource({ installations: [installation('https://github.com/a/b'), installation('https://github.com/c/d')] }), undefined);
});
