import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogSelection, installedCatalogPackage } from '../src/lib/catalog-selection.js';
import type { CatalogSkill, PackageRecord, PlanItem } from '../src/shared/types.js';

const skill: CatalogSkill = { id: 'example/suite/review', source: 'example/suite', skillId: 'review', name: 'Review code', repository: 'https://github.com/example/suite', url: 'https://skills.sh/example/suite/review' };
const item = (id: string, directory: string, name = 'Review code', conflict = false): PlanItem => ({ id, name, conflict, description: '', destination: `/home/.agents/skills/${directory}` });

test('catalog selection chooses one exact directory, never the whole repository or a conflicting match', () => {
  assert.deepEqual(catalogSelection([item('a', 'review'), item('b', 'other')], skill), ['a']);
  assert.deepEqual(catalogSelection([item('a', 'review', 'Renamed')], skill), ['a']);
  assert.deepEqual(catalogSelection([item('a', 'review', 'Review code', true), item('b', 'other')], skill), []);
  assert.deepEqual(catalogSelection([item('a', 'other'), item('b', 'another')], skill), []);
  assert.deepEqual(catalogSelection([item('a', 'other', 'Other task')], skill), []);
  assert.deepEqual(catalogSelection([], skill), []);
  assert.deepEqual(catalogSelection([item('a', 'other')], skill), ['a']);
});

test('installed indication needs an installation source and exact skill path, never just a package name or inferred grouping', () => {
  const pack: PackageRecord = { id: 'pack', name: 'Review code', description: '', source: skill.repository, skillCount: 1, collectionIds: [], updateState: 'unknown', installations: [{ id: 'install', name: skill.name, agent: 'codex', description: '', path: '/native/SKILL.md', scope: 'user', enabled: true }] };
  assert.equal(installedCatalogPackage([pack], skill), undefined);
  pack.installations[0].source = { repository: skill.repository, subpath: 'skills/other' };
  assert.equal(installedCatalogPackage([pack], skill), undefined);
  pack.installations[0].source = { repository: skill.repository + '.git', subpath: 'skills/review' };
  assert.equal(installedCatalogPackage([pack], skill), pack);
  pack.installations[0].source.subpath += '/SKILL.md';
  assert.equal(installedCatalogPackage([pack], skill), pack);
  pack.installations[0].source.repository = 'https://github.com/other/suite';
  assert.equal(installedCatalogPackage([pack], skill), undefined);
});


test('verified external provenance identifies a skill already in the native library before adoption', () => {
  const pack: PackageRecord = { id: 'external', name: 'Local name', description: '', skillCount: 1, collectionIds: [], updateState: 'unknown', installations: [{ id: 'native', name: 'Local name', agent: 'claude', description: '', path: '/native/SKILL.md', scope: 'user', enabled: true, adoptableSource: { repository: skill.repository, subpath: 'skills/review' } }] };
  assert.equal(installedCatalogPackage([pack], skill), pack);
  pack.installations[0].adoptableSource!.subpath = 'skills/other';
  assert.equal(installedCatalogPackage([pack], skill), undefined);
});
