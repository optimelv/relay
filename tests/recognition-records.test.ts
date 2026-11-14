import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fingerprint } from '../server/files.js';
import { createHub } from '../server/hub.js';
import type { Installation } from '../src/shared/types.js';

const body = (name: string) => `---\nname: ${name}\ndescription: fixture\n---\n# ${name}\n`;

test('a replaced native path loses its old source and current status without deleting tracked undo metadata', async () => {
  const base = await mkdtemp('/private/tmp/relay-recognition-records-');
  const home = join(base, 'home'); const dataDir = join(base, 'data'); const path = join(home, '.agents/skills/same-path/SKILL.md');
  let name = 'original';
  const item = (): Installation => ({ id: 'native', agent: 'codex', name, path, description: '', scope: 'user', enabled: true });
  let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    await mkdir(dirname(path), { recursive: true }); await mkdir(dataDir);
    await writeFile(path, body(name)); await writeFile(join(dirname(path), 'run.sh'), 'original script');
    const original = join(base, 'source/skills/original'); await mkdir(original, { recursive: true });
    await writeFile(join(original, 'SKILL.md'), body(name)); await writeFile(join(original, 'run.sh'), 'original script');
    const source = { repository: 'https://github.com/example/original', subpath: 'skills/original' };
    const baseline = await fingerprint(dirname(path));
    await writeFile(join(dataDir, 'library.json'), JSON.stringify({ projects: [], collections: [], records: { [path]: { source, baseline, state: 'current' } } }));
    hub = await createHub({ home, dataDir, sourceFetcher: async () => ({ root: join(base, 'source'), repository: 'https://github.com/example/original', revision: 'a'.repeat(40), subpath: '', cleanup: async () => undefined }), agents: { inventory: async () => ({ agents: [], warnings: [], installations: [item()] }), modeTarget: () => ({ scopeLabel: 'unused', warnings: [] }), setMode: async () => undefined } });
    assert.equal((await hub.scan()).packages[0].source, source.repository);
    // A clean legacy baseline safely supplies a body hash for future companion-file edits.
    await writeFile(join(dirname(path), 'run.sh'), 'deliberately edited script');
    const edited = (await hub.scan()).packages[0];
    assert.equal(edited.source, source.repository); assert.equal(edited.updateState, 'modified');
    name = 'replacement'; await writeFile(path, body(name));
    const replaced = (await hub.scan()).packages[0];
    assert.equal(replaced.source, undefined); assert.equal(replaced.installations[0].source, undefined);
    assert.equal(replaced.updateState, 'modified'); assert.equal(replaced.name, name);
    const saved = JSON.parse(await readFile(join(dataDir, 'library.json'), 'utf8')).records[path];
    assert.deepEqual(saved.source, source); assert.equal(saved.baseline, baseline);
    assert.equal(saved.skillHash, createHash('sha256').update(body('original')).digest('hex'));
    const plan = await hub.previewAction({ installationId: 'native', action: 'update' });
    assert.equal(plan.canApply, false); assert.equal(plan.localModified, true);
  } finally { await hub?.dispose(); await rm(base, { recursive: true, force: true }); }
});

test('an already changed legacy installation is not adopted from an old source record', async () => {
  const base = await mkdtemp('/private/tmp/relay-recognition-legacy-');
  const home = join(base, 'home'); const dataDir = join(base, 'data'); const path = join(home, '.agents/skills/replaced/SKILL.md');
  let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    await mkdir(dirname(path), { recursive: true }); await mkdir(dataDir); await writeFile(path, body('replacement'));
    await writeFile(join(dataDir, 'library.json'), JSON.stringify({ projects: [], collections: [], records: { [path]: { source: { repository: 'https://github.com/example/original', subpath: 'skills/original' }, baseline: 'a'.repeat(64), state: 'current' } } }));
    hub = await createHub({ home, dataDir, agents: { inventory: async () => ({ agents: [], warnings: [], installations: [{ id: 'native', agent: 'codex', name: 'replacement', path, description: '', scope: 'user', enabled: true }] }), modeTarget: () => ({ scopeLabel: 'unused', warnings: [] }), setMode: async () => undefined } });
    const view = (await hub.scan()).packages[0]; assert.equal(view.source, undefined); assert.equal(view.updateState, 'modified');
    assert.equal(JSON.parse(await readFile(join(dataDir, 'library.json'), 'utf8')).records[path].skillHash, undefined);
  } finally { await hub?.dispose(); await rm(base, { recursive: true, force: true }); }
});
