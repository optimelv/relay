import assert from 'node:assert/strict';
import test from 'node:test';
import { libraryColor, sourceColorIdentity } from '../src/lib/library-color.js';
import type { PackageRecord } from '../src/shared/types.js';
const pack = (source?: string): PackageRecord => ({ id: 'opaque-native-id', name: 'Unknown library', source, description: '', installations: [], collectionIds: [], skillCount: 0, updateState: 'unknown' });
test('new unknown source colors survive names, IDs, topic, ordering and agents', () => {
  const original = pack('https://github.com/never-seen-author/pottery-tools');
  const expected = libraryColor(original);
  assert.equal(libraryColor({ ...original, id: 'different-native-agent-id', name: 'Renamed library' }), expected);
  assert.equal(libraryColor(JSON.parse(JSON.stringify(original))), expected);
  assert.equal(libraryColor(pack('git@github.com:Never-Seen-Author/Pottery-Tools.git')), expected);
  assert.equal(libraryColor(pack('https://github.com/never-seen-author/pottery-tools/tree/main/skills?x=1#readme')), expected);
});
test('declared installation sources share identity and local-only records have a stable fallback', () => {
  const source = pack('https://codeberg.org/new-author/library.git');
  const local = { ...pack(), installations: [{ source: { repository: source.source, subpath: 'skills/one' } }] } as PackageRecord;
  assert.equal(libraryColor(local), libraryColor(source));
  assert.equal(sourceColorIdentity(pack()), 'local:opaque-native-id');
  assert.equal(libraryColor(pack()), libraryColor(pack()));
  assert.ok(new Set(Array.from({ length: 40 }, (_, i) => libraryColor(pack(`https://example.org/new-source-${i}`)))).size >= 8);
});
