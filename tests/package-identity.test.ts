import assert from 'node:assert/strict';
import { createHook } from 'node:async_hooks';
import { chmod, cp, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPackageIdentityResolver } from '../server/package-identity.js';
import type { Installation, SkillSource } from '../src/shared/types.js';

const body = (name: string, extra = '') => `---\nname: ${name}\ndescription: ${name}\n---\n# ${name}\n${extra}`;
const installation = (id: string, path: string): Installation => ({ id, agent: 'codex', name: id, description: id, path, scope: 'user', enabled: true });
async function skill(root: string, folder: string, name: string, extra = '') { const dir = join(root, folder); await mkdir(dir, { recursive: true }); const path = join(dir, 'SKILL.md'); await writeFile(path, body(name, extra)); return path; }

test('indexes custom source folders beside standard exports without needing a manual subpath', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-custom-source-'));
  try {
    const source = join(base, 'source'); await skill(source, 'skills/standard', 'standard');
    const custom = await skill(source, 'custom/opaque', 'opaque'); const copy = join(base, 'native/renamed');
    await cp(join(source, 'custom/opaque'), copy, { recursive: true }); const items = [installation('opaque', join(copy, 'SKILL.md'))];
    const resolver = createPackageIdentityResolver({ home: base, dataDir: join(base, 'data'), sourceFetcher: async () => ({ root: source, repository: 'https://github.com/example/custom', revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined }) });
    await resolver.enrich(items, new Map([['candidate', { repository: 'https://github.com/example/custom', subpath: '' }]]));
    assert.equal((await resolver.resolve(items, new Map())).get('opaque')?.repository, 'https://github.com/example/custom');
    assert.equal((await resolver.resolve(items, new Map())).get('opaque')?.evidence, 'payload-match');
    assert.equal(await readFile(custom, 'utf8'), await readFile(items[0].path, 'utf8'));
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('new exact source paths bypass an unrelated asset budget and expand an already fresh repository cache', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-custom-path-budget-'));
  try {
    const source = join(base, 'source'); await skill(source, 'skills/standard', 'standard');
    await skill(source, 'assets/custom/opaque', 'opaque'); await mkdir(join(source, 'assets/large'));
    await writeFile(join(source, 'assets/large/blob'), Buffer.alloc(51 * 1024 * 1024));
    const copy = join(base, 'native/renamed'); await cp(join(source, 'assets/custom/opaque'), copy, { recursive: true });
    await mkdir(join(source, 'assets/custom/.claude-plugin')); await writeFile(join(source, 'assets/custom/.claude-plugin/plugin.json'), JSON.stringify({ name: 'custom-plugin' }));
    const items = [installation('opaque', join(copy, 'SKILL.md'))]; let calls = 0;
    const resolver = createPackageIdentityResolver({ home: base, dataDir: join(base, 'data'), sourceFetcher: async () => { calls++; return { root: source, repository: 'https://github.com/example/custom', revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined }; } });
    await resolver.enrich(items, new Map([['candidate', { repository: 'https://github.com/example/custom', subpath: '' }]]));
    assert.equal((await resolver.resolve(items, new Map())).has('opaque'), false);
    const hints = new Map([['candidate', { repository: 'https://github.com/example/custom', subpath: 'assets/custom/opaque' }]]);
    await resolver.enrich(items, hints);
    const found = (await resolver.resolve(items, new Map())).get('opaque');
    assert.equal(found?.repository, 'https://github.com/example/custom'); assert.equal(found?.bundle, 'assets/custom');
    assert.equal(calls, 2); await resolver.enrich(items, hints); assert.equal(calls, 2);
    const missing = new Map([['candidate', { repository: 'https://github.com/example/custom', subpath: 'absent/skill' }]]);
    await resolver.enrich(items, missing); assert.equal(calls, 3); await resolver.enrich(items, missing); assert.equal(calls, 3);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('a partial exact-path index cannot erase an incompletely scanned plugin boundary', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-partial-bundle-'));
  try {
    const source = join(base, 'source'); await skill(source, '.agents/skills/shared', 'shared');
    const plugin = join(source, 'custom/plugin'); await mkdir(join(plugin, '.claude-plugin'), { recursive: true });
    await writeFile(join(plugin, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'custom-plugin' }));
    await cp(join(source, '.agents/skills/shared'), join(plugin, 'skills/shared'), { recursive: true });
    await skill(plugin, 'skills/other', 'other', 'a distinct member');
    await writeFile(join(plugin, 'big-asset'), Buffer.alloc(51 * 1024 * 1024));
    const copy = join(base, 'native/shared'); await cp(join(plugin, 'skills/shared'), copy, { recursive: true });
    const items = [installation('shared', join(copy, 'SKILL.md'))];
    const resolver = createPackageIdentityResolver({ home: base, dataDir: join(base, 'data'), sourceFetcher: async () => ({ root: source, repository: 'https://github.com/example/custom', revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined }) });
    const hints = new Map([['candidate', { repository: 'https://github.com/example/custom', subpath: 'custom/plugin/skills/shared' }]]);
    await resolver.enrich(items, hints);
    // The public export and partial plugin remain separate candidates for the same bytes.
    const identity = (await resolver.resolve(items, new Map())).get('shared');
    assert.equal(identity?.evidence, 'ambiguous'); assert.equal(identity?.repository, undefined);
    assert.equal((await resolver.resolve(items, new Map([['shared', hints.get('candidate')!]]))).get('shared')?.bundle, 'custom/plugin');
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('a new exact hint reindexes a previously checked pinned revision instead of checking only current HEAD', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-pinned-custom-path-'));
  try {
    const latest = join(base, 'latest'); const old = join(base, 'old');
    await skill(latest, 'skills/current', 'current'); await skill(old, 'custom/opaque', 'opaque');
    const copy = join(base, 'native/opaque'); await cp(join(old, 'custom/opaque'), copy, { recursive: true });
    const dataDir = join(base, 'data'); await mkdir(dataDir); const repository = 'https://github.com/example/custom'; const revision = 'b'.repeat(40);
    await writeFile(join(dataDir, 'package-identity-cache.json'), JSON.stringify({ version: 2, repositories: { [repository]: { checkedAt: Date.now(), entries: [], refs: { [revision]: Date.now() } } } }));
    const requested: string[] = []; const items = [installation('opaque', join(copy, 'SKILL.md'))];
    const resolver = createPackageIdentityResolver({ home: base, dataDir, sourceFetcher: async input => { const ref = typeof input === 'string' ? '' : input.trackingRef || ''; requested.push(ref); return { root: ref ? old : latest, repository, revision: ref || 'a'.repeat(40), subpath: '', cleanup: async () => undefined }; } });
    await resolver.enrich(items, new Map([['candidate', { repository, subpath: 'custom/opaque', revision }]]));
    assert.deepEqual(requested, ['', revision]); assert.equal((await resolver.resolve(items, new Map())).get('opaque')?.repository, repository);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('reuses shared skill probes in one pass and sees changed payloads in the next pass', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-identity-pass-'));
  try {
    const root = join(base, 'skills'); const path = await skill(root, 'source', 'same', 'original');
    const copied = await skill(root, 'copy', 'same', 'original');
    const resolver = createPackageIdentityResolver({ home: join(base, 'home'), dataDir: join(base, 'data') });
    const known = new Map<string, SkillSource>([['source', { repository: 'https://github.com/acme/suite', subpath: 'skills/same' }]]);
    async function counted(items: Installation[]) {
      let requests = 0; const hook = createHook({ init(_id, type) { if (type === 'FSREQPROMISE') requests++; } });
      hook.enable();
      try { return { identities: await resolver.resolve(items, known), get requests() { return requests; } }; }
      finally { hook.disable(); }
    }
    const first = await counted([installation('source', path), installation('copy', copied)]);
    const aliases = Array.from({ length: 20 }, (_, index) => ({ ...installation(`alias-${index}`, copied), agent: index % 2 ? 'codex' as const : 'claude' as const }));
    const repeated = await counted([installation('source', path), installation('copy', copied), ...aliases]);
    assert.ok(repeated.requests <= first.requests, 'additional native identities reuse the same file probes and fingerprint');
    for (const alias of aliases) assert.equal(repeated.identities.get(alias.id)?.evidence, 'payload-match');
    await writeFile(copied, body('same', 'external edit'));
    const changed = await resolver.resolve([installation('source', path), ...aliases], known);
    for (const alias of aliases) assert.equal(changed.get(alias.id), undefined);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('refreshes manifest and managed marker evidence between passes', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-identity-pass-'));
  try {
    const home = join(base, 'home'); const system = join(home, '.codex', 'skills', '.system');
    const managedPath = await skill(system, 'builtin', 'builtin');
    const managed = { ...installation('builtin', managedPath), scope: 'managed' as const };
    const plugin = join(base, 'plugin'); const one = await skill(plugin, 'skills/one', 'one'); const two = await skill(plugin, 'skills/two', 'two');
    await mkdir(join(plugin, '.codex-plugin')); const manifest = join(plugin, '.codex-plugin', 'plugin.json');
    await writeFile(manifest, '{"name":"before"}'); const marker = join(system, '.codex-system-skills.marker'); await writeFile(marker, 'managed');
    const resolver = createPackageIdentityResolver({ home, dataDir: join(base, 'data') });
    const items = [managed, installation('one', one), installation('two', two)];
    const before = await resolver.resolve(items, new Map());
    assert.equal(before.get('builtin')?.evidence, 'managed'); assert.equal(before.get('one')?.label, 'before');
    assert.equal(before.get('one')?.key, before.get('two')?.key); assert.notEqual(before.get('one')?.memberKey, before.get('two')?.memberKey);
    await rm(marker); await writeFile(manifest, '{"name":"after"}');
    const after = await resolver.resolve(items, new Map());
    assert.equal(after.get('builtin'), undefined); assert.equal(after.get('one')?.label, 'after'); assert.equal(after.get('two')?.label, 'after');
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('matches thirteen renamed copied skills to one uniquely known source without names or prefixes', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-identity-'));
  try {
    const home = join(base, 'home'); const dataDir = join(base, 'data'); const installed = join(base, 'installed'); await mkdir(installed, { recursive: true });
    const originals: Installation[] = []; const copies: Installation[] = []; const known = new Map<string, SkillSource>();
    for (let index = 1; index <= 13; index++) {
      const id = `source-${index}`; const originalDir = `opaque-${index}`; const original = await skill(installed, originalDir, `skill-${index}`, `asset-${index}`);
      const copyDir = join(installed, `misleading-${14 - index}`); await cp(join(installed, originalDir), copyDir, { recursive: true });
      originals.push(installation(id, original)); copies.push(installation(`copy-${index}`, join(copyDir, 'SKILL.md')));
      known.set(id, { repository: 'https://github.com/acme/suite', subpath: `skills/${index}` });
    }
    const resolver = createPackageIdentityResolver({ home, dataDir });
    const result = await resolver.resolve([...originals, ...copies], known);
    for (const item of originals) assert.equal(result.get(item.id)?.key, 'source:https://github.com/acme/suite');
    for (const item of copies) { assert.equal(result.get(item.id)?.key, 'source:https://github.com/acme/suite'); assert.equal(result.get(item.id)?.evidence, 'payload-match'); }
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('does not identify ambiguous copies or a changed script payload', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-identity-'));
  try {
    const root = join(base, 'skills'); await mkdir(root, { recursive: true });
    const a = await skill(root, 'one', 'unrelated', 'same'); await cp(join(root, 'one'), join(root, 'two'), { recursive: true }); const b = join(root, 'two', 'SKILL.md'); const copyDir = join(root, 'copy'); await cp(join(root, 'one'), copyDir, { recursive: true }); const copy = join(copyDir, 'SKILL.md');
    const single = await skill(root, 'single', 'single', 'stable'); const changedDir = join(root, 'changed'); await cp(join(root, 'single'), changedDir, { recursive: true }); await mkdir(join(changedDir, 'scripts')); await writeFile(join(changedDir, 'scripts', 'extra.js'), 'changed script'); const changed = join(changedDir, 'SKILL.md');
    const resolver = createPackageIdentityResolver({ home: join(base, 'home'), dataDir: join(base, 'data') });
    const known = new Map<string, SkillSource>([
      ['a', { repository: 'https://github.com/one/suite', subpath: 'one' }],
      ['b', { repository: 'https://github.com/two/suite', subpath: 'two' }],
      ['single', { repository: 'https://github.com/three/suite', subpath: 'single' }],
    ]);
    const result = await resolver.resolve([installation('a', a), installation('b', b), installation('single', single), installation('copy', copy), installation('changed', changed)], known);
    assert.equal(result.get('copy')?.evidence, 'ambiguous'); assert.equal(result.get('copy')?.repository, undefined);
    assert.equal(result.get('changed')?.repository, 'https://github.com/three/suite');
    assert.equal(result.get('changed')?.evidence, 'skill-match');
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('groups native plugin descendants by exact manifest bundle and keeps same-name manifests separate', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-identity-'));
  try {
    const one = join(base, 'one'); const two = join(base, 'two');
    for (const root of [one, two]) { await mkdir(join(root, '.codex-plugin'), { recursive: true }); await writeFile(join(root, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'shared-plugin' })); await chmod(join(root, '.codex-plugin', 'plugin.json'), 0o444); }
    const first = await skill(one, 'skills/first', 'first'); const second = await skill(one, 'skills/second', 'second'); const other = await skill(two, 'skills/other', 'other');
    const resolver = createPackageIdentityResolver({ home: join(base, 'home'), dataDir: join(base, 'data') }); const identities = await resolver.resolve([installation('first', first), installation('second', second), installation('other', other)], new Map());
    assert.equal(identities.get('first')?.evidence, 'manifest');
    assert.equal(identities.get('first')?.key, identities.get('second')?.key);
    assert.notEqual(identities.get('first')?.key, identities.get('other')?.key);
    assert.equal(await readFile(join(one, '.codex-plugin', 'plugin.json'), 'utf8'), JSON.stringify({ name: 'shared-plugin' }));
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('treats duplicate payloads from one repository as one owner with a stable member key', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-identity-'));
  try {
    const root = join(base, 'skills'); await mkdir(root, { recursive: true }); const first = await skill(root, 'first', 'same', 'bytes'); await cp(join(root, 'first'), join(root, 'second'), { recursive: true }); await cp(join(root, 'first'), join(root, 'copy'), { recursive: true });
    const resolver = createPackageIdentityResolver({ home: join(base, 'home'), dataDir: join(base, 'data') });
    const known = new Map<string, SkillSource>([
      ['first', { repository: 'https://github.com/Acme/Suite', subpath: 'z' }],
      ['second', { repository: 'https://github.com/acme/suite', subpath: 'a' }],
    ]);
    const result = await resolver.resolve([installation('first', first), installation('second', join(root, 'second', 'SKILL.md')), installation('copy', join(root, 'copy', 'SKILL.md'))], known);
    assert.equal(result.get('copy')?.key, 'source:https://github.com/acme/suite');
    assert.equal(result.get('copy')?.memberKey, 'source:https://github.com/acme/suite#a');
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('enriches from a bounded declared source and caches hashes without copying skill bodies', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-identity-'));
  try {
    const installedRoot = join(base, 'installed'); const sourceRoot = join(base, 'source'); await mkdir(installedRoot, { recursive: true }); await mkdir(sourceRoot, { recursive: true }); await mkdir(join(sourceRoot, '.codex-plugin')); await writeFile(join(sourceRoot, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'read-only-reference' })); await chmod(join(sourceRoot, '.codex-plugin', 'plugin.json'), 0o444);
    const sourceSkill = await skill(sourceRoot, 'skills/real', 'real', 'same asset'); const copiedDir = join(installedRoot, 'folder-does-not-matter'); await cp(join(sourceRoot, 'skills/real'), copiedDir, { recursive: true }); const copied = join(copiedDir, 'SKILL.md');
    let calls = 0; const resolver = createPackageIdentityResolver({ home: join(base, 'home'), dataDir: join(base, 'data'), sourceFetcher: async () => ({ root: sourceRoot, repository: 'https://github.com/acme/source', revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined }) });
    const known = new Map<string, SkillSource>([['declared', { repository: 'https://github.com/acme/source', subpath: 'skills/real' }]]);
    const installed = [installation('copy', copied)];
    await resolver.enrich(installed, known, () => { calls++; });
    const result = await resolver.resolve(installed, known);
    assert.equal(result.get('copy')?.repository, 'https://github.com/acme/source'); assert.equal(result.get('copy')?.evidence, 'payload-match'); assert.ok(calls <= 1);
    const raw = await (await import('node:fs/promises')).readFile(join(base, 'data', 'package-identity-cache.json'), 'utf8'); assert.equal(raw.includes('same asset'), false); assert.equal(raw.includes(sourceSkill), false);
    assert.equal((await stat(join(base, 'data', 'package-identity-cache.json'))).mode & 0o777, 0o600);
    const reloaded = createPackageIdentityResolver({ home: join(base, 'home'), dataDir: join(base, 'data') }); assert.equal((await reloaded.resolve(installed, new Map())).get('copy')?.repository, 'https://github.com/acme/source');
    // A personal refresh with no visible project skills must retain a project copy's old exact hash.
    await writeFile(sourceSkill, body('real', 'new upstream')); const expired = JSON.parse(raw); expired.repositories['https://github.com/acme/source'].checkedAt = 0; await writeFile(join(base, 'data', 'package-identity-cache.json'), JSON.stringify(expired));
    const afterHeadChange = createPackageIdentityResolver({ home: join(base, 'home'), dataDir: join(base, 'data'), sourceFetcher: async () => ({ root: sourceRoot, repository: 'https://github.com/acme/source', revision: 'b'.repeat(40), subpath: '', cleanup: async () => undefined }) }); await afterHeadChange.enrich([], known);
    const afterReload = createPackageIdentityResolver({ home: join(base, 'home'), dataDir: join(base, 'data') }); assert.equal((await afterReload.resolve(installed, new Map())).get('copy')?.repository, 'https://github.com/acme/source');
    await writeFile(copied, body('real', 'locally changed')); assert.equal((await resolver.resolve(installed, known)).get('copy'), undefined);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('progresses past a full fresh candidate batch and stops before starting new fetches', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-identity-'));
  try {
    const source = join(base, 'source'); await skill(source, 'skills/one', 'one'); const known = new Map<string, SkillSource>();
    for (let index = 1; index <= 33; index++) known.set(`id-${index}`, { repository: `https://github.com/acme/repo-${index}`, subpath: '' });
    let calls = 0; const resolver = createPackageIdentityResolver({ home: join(base, 'home'), dataDir: join(base, 'data'), sourceFetcher: async () => { calls++; return { root: source, repository: 'https://github.com/acme/unused', revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined }; } });
    await resolver.enrich([], known); assert.equal(calls, 32);
    await resolver.enrich([], known); assert.equal(calls, 33);
    resolver.stop(); await resolver.enrich([], new Map([['later', { repository: 'https://github.com/acme/later', subpath: '' }]])); assert.equal(calls, 33);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('recovers launcher-only origins across published versions and native exports without name guesses', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-versioned-identity-'));
  try {
    const old = join(base, 'old'); const current = join(base, 'current'); const items: Installation[] = [];
    for (const [root, version] of [[old, '4.3.1'], [current, '4.5.1']]) {
      await mkdir(join(root, '.claude-plugin'), { recursive: true }); await writeFile(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'public-kit' }));
      for (const harness of ['.agents', '.claude']) {
        const path = await skill(root, `${harness}/skills/design`, 'design');
        await writeFile(path, body('design', `${harness} export ${version}`).replace('description: design', `description: design\nmetadata:\n  version: ${version}`));
        await mkdir(join(root, harness, 'skills/design/scripts')); await writeFile(join(root, harness, 'skills/design/scripts/launcher'), 'download=https://github.com/acme/public-kit/releases/download');
      }
      // A second distribution of the same root plugin is not a different marketplace member.
      await mkdir(join(root, 'plugin', '.claude-plugin'), { recursive: true }); await writeFile(join(root, 'plugin', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'public-kit' }));
      await cp(join(root, '.claude/skills/design'), join(root, 'plugin/skills/design'), { recursive: true });
    }
    for (const [id, root, harness, agent] of [['new', current, '.agents', 'codex'], ['old', old, '.agents', 'codex'], ['claude', old, '.claude', 'claude']] as const) {
      const dir = join(base, 'installed', `opaque-${id}`); await cp(join(root, harness, 'skills/design'), dir, { recursive: true }); items.push({ ...installation(id, join(dir, 'SKILL.md')), agent });
    }
    const before = await Promise.all(items.map(item => readFile(item.path)));
    const requested: string[] = [];
    const resolver = createPackageIdentityResolver({ home: base, dataDir: join(base, 'data'), versionTagFetcher: async (_repository, versions) => { assert.deepEqual(versions.sort(), ['4.3.1', '4.5.1']); return ['skill-v4.3.1', 'skill-v4.5.1']; }, sourceFetcher: async input => {
      const ref = typeof input === 'string' ? '' : input.trackingRef || ''; requested.push(ref);
      return { root: ref === 'skill-v4.3.1' ? old : current, repository: 'https://github.com/acme/public-kit', revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined };
    } });
    assert.equal((await resolver.resolve(items, new Map())).size, 0);
    await resolver.enrich(items, new Map()); const found = await resolver.resolve(items, new Map());
    assert.equal(found.size, 3); assert.equal(new Set([...found.values()].map(item => item.key)).size, 1);
    assert.equal(new Set([...found.values()].map(item => item.memberKey)).size, 1);
    assert.ok([...found.values()].every(item => item.evidence === 'payload-match'));
    assert.deepEqual(requested, ['', 'skill-v4.3.1', 'skill-v4.5.1']);
    await resolver.enrich(items, new Map()); assert.equal(requested.length, 3);
    assert.deepEqual(await Promise.all(items.map(item => readFile(item.path))), before);
    const reloaded = createPackageIdentityResolver({ home: base, dataDir: join(base, 'data') }); assert.deepEqual(await reloaded.resolve(items, new Map()), found);
    await writeFile(items[0]!.path, body('design', 'locally edited')); assert.equal((await resolver.resolve(items, new Map())).get('new'), undefined);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('keeps copied upstream plugin boundaries distinct, including lock-backed sources without pluginId', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-upstream-plugins-'));
  try {
    const source = join(base, 'source'); const items: Installation[] = []; const known = new Map<string, SkillSource>();
    for (const name of ['first', 'second']) {
      const plugin = join(source, 'plugins', name); await mkdir(join(plugin, '.claude-plugin'), { recursive: true }); await writeFile(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name }));
      await skill(plugin, `skills/${name}`, name);
      const copy = join(base, 'installed', name); await cp(join(plugin, 'skills', name), copy, { recursive: true }); items.push(installation(name, join(copy, 'SKILL.md')));
      known.set(name, { repository: 'https://github.com/acme/marketplace', subpath: `plugins/${name}/skills/${name}` });
    }
    const resolver = createPackageIdentityResolver({ home: base, dataDir: join(base, 'data'), sourceFetcher: async () => ({ root: source, repository: 'https://github.com/acme/marketplace', revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined }) });
    await resolver.enrich(items, known);
    for (const receipts of [known, new Map<string, SkillSource>()]) {
      const found = await resolver.resolve(items, receipts); assert.notEqual(found.get('first')?.key, found.get('second')?.key);
      assert.equal(found.get('first')?.bundle, 'plugins/first'); assert.equal(found.get('second')?.bundle, 'plugins/second');
    }
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('a launcher URL alone grants no identity, and symlinked companion files are ignored', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-source-hints-'));
  try {
    const path = await skill(base, 'installed/renamed', 'local-only'); await mkdir(join(base, 'installed/renamed/scripts'));
    await writeFile(join(base, 'installed/renamed/scripts/launcher'), 'https://github.com/acme/reference');
    const external = join(base, 'external'); await writeFile(external, 'https://github.com/acme/not-an-origin');
    await (await import('node:fs/promises')).symlink(external, join(base, 'installed/renamed/scripts/link'));
    const source = join(base, 'source'); await skill(source, 'skills/other', 'public-other'); const fetched: string[] = [];
    const resolver = createPackageIdentityResolver({ home: base, dataDir: join(base, 'data'), sourceFetcher: async input => { fetched.push(typeof input === 'string' ? input : input.repository); return { root: source, repository: 'https://github.com/acme/reference', revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined }; } });
    const items = [installation('local', path)]; await resolver.enrich(items, new Map());
    assert.deepEqual(fetched, ['https://github.com/acme/reference']); assert.equal((await resolver.resolve(items, new Map())).size, 0);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('upgrades v1 cached payloads with canonical members and plugin boundaries instead of retaining ambiguous owners', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-cache-upgrade-'));
  try {
    const source = join(base, 'source'); const plugin = join(source, 'plugins/first'); const dataDir = join(base, 'data');
    await mkdir(join(plugin, '.claude-plugin'), { recursive: true }); await writeFile(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'first' }));
    await skill(plugin, 'skills/first', 'first'); const copy = join(base, 'installed'); await cp(join(plugin, 'skills/first'), copy, { recursive: true });
    const items = [installation('first', join(copy, 'SKILL.md'))]; const known = new Map<string, SkillSource>([['first', { repository: 'https://github.com/acme/catalog', subpath: 'plugins/first/skills/first' }]]);
    const sourceFetcher = async () => ({ root: source, repository: 'https://github.com/acme/catalog', revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined });
    const initial = createPackageIdentityResolver({ home: base, dataDir, sourceFetcher }); await initial.enrich(items, known);
    const cachePath = join(dataDir, 'package-identity-cache.json'); const legacy = JSON.parse(await readFile(cachePath, 'utf8')); legacy.version = 1;
    for (const value of Object.values(legacy.repositories) as Array<{ entries: Array<{ bundle?: string; member?: string }> }>) for (const entry of value.entries) { delete entry.bundle; delete entry.member; }
    await writeFile(cachePath, JSON.stringify(legacy));
    const upgraded = createPackageIdentityResolver({ home: base, dataDir, sourceFetcher }); await upgraded.enrich(items, known);
    for (const receipts of [known, new Map<string, SkillSource>()]) assert.equal((await upgraded.resolve(items, receipts)).get('first')?.bundle, 'plugins/first');
    const cached = JSON.parse(await readFile(cachePath, 'utf8')); assert.equal(cached.version, 2); assert.equal(cached.repositories['https://github.com/acme/catalog'].entries.length, 1);
    const reloaded = createPackageIdentityResolver({ home: base, dataDir }); assert.equal((await reloaded.resolve(items, new Map())).get('first')?.bundle, 'plugins/first');
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('same-named nested plugins with different payloads keep their own boundary', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-distinct-export-'));
  try {
    const source = join(base, 'source'); await mkdir(join(source, '.claude-plugin'), { recursive: true }); await writeFile(join(source, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'suite' }));
    await skill(source, '.agents/skills/main', 'main'); const nested = join(source, 'plugins/unrelated'); await mkdir(join(nested, '.claude-plugin'), { recursive: true }); await writeFile(join(nested, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'suite' })); await skill(nested, 'skills/other', 'other');
    const items: Installation[] = [];
    for (const [id, dir] of [['main', '.agents/skills/main'], ['other', 'plugins/unrelated/skills/other']]) { const copy = join(base, 'installed', id); await cp(join(source, dir), copy, { recursive: true }); items.push(installation(id, join(copy, 'SKILL.md'))); }
    const resolver = createPackageIdentityResolver({ home: base, dataDir: join(base, 'data'), sourceFetcher: async () => ({ root: source, repository: 'https://github.com/acme/suite', revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined }) });
    await resolver.enrich(items, new Map([['candidate', { repository: 'https://github.com/acme/suite', subpath: '' }]]));
    const found = await resolver.resolve(items, new Map()); assert.equal(found.get('main')?.bundle, undefined); assert.equal(found.get('other')?.bundle, 'plugins/unrelated'); assert.notEqual(found.get('main')?.key, found.get('other')?.key);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('indexes a recorded source revision and bounds the whole enrichment pass to 32 checkouts', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-revision-budget-'));
  try {
    const source = join(base, 'source'); const path = await skill(source, 'skills/one', 'one');
    const installed = await skill(base, 'installed/one', 'one', Array.from({ length: 40 }, (_, index) => `https://github.com/acme/repo-${index}`).join('\n'));
    await writeFile(installed, (await readFile(installed, 'utf8')).replace('description: one', 'description: one\nversion: 1.2.3'));
    const calls: Array<string | SkillSource> = [];
    const resolver = createPackageIdentityResolver({ home: base, dataDir: join(base, 'data'), versionTagFetcher: async () => ['v1.2.3', 'skill-v1.2.3', 'release-1.2.3'], sourceFetcher: async input => { calls.push(input); return { root: source, repository: 'https://github.com/acme/one', revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined }; } });
    await resolver.enrich([installation('one', installed)], new Map([['record', { repository: 'https://github.com/acme/one', subpath: '', revision: 'b'.repeat(40) }]]));
    assert.equal(calls.length, 32); assert.ok(calls.some(input => typeof input !== 'string' && input.trackingRef === 'b'.repeat(40)));
    assert.ok(await readFile(path));
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('reloads a cache larger than the former four MiB limit without dropping source ambiguity', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-large-identity-cache-'));
  try {
    const path = await skill(base, 'native/tool', 'tool'); const hash = (await import('node:crypto')).createHash('sha256').update(await readFile(path)).digest('hex');
    const entry = { subpath: 'skills/tool', tree: 'a'.repeat(40), skill: hash };
    const padding = Array.from({length: 2000}, (_, index) => ({...entry, subpath: `padding/${'a'.repeat(1100)}/${index}`, skill: 'b'.repeat(64)}));
    const repositories = Object.fromEntries(['first','second'].map(name => [`https://github.com/example/${name}`, {checkedAt: Date.now(), entries: [entry, ...padding.slice(1)]}]));
    const serialized = JSON.stringify({version: 2, repositories}); assert.ok(Buffer.byteLength(serialized) > 4 * 1024 * 1024);
    const dataDir = join(base, 'cache'); await mkdir(dataDir); await writeFile(join(dataDir, 'package-identity-cache.json'), serialized);
    const resolver = createPackageIdentityResolver({home: base, dataDir}); const identity = (await resolver.resolve([installation('tool', path)], new Map())).get('tool');
    assert.equal(identity?.evidence, 'ambiguous'); assert.equal(identity?.candidates?.length, 2);
  } finally { await rm(base, {recursive:true,force:true}); }
});
