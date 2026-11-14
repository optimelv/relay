import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { createAgentsAdapter } from '../server/agents.js';
import { createPackageIdentityResolver } from '../server/package-identity.js';

const dataDir = await mkdtemp('/private/tmp/relay-identity-native-');
const resolver = createPackageIdentityResolver({ home: homedir(), dataDir });
try {
  const native = await createAgentsAdapter({ home: homedir() }).inventory();
  const sample = native.installations.filter(item => item.name === 'cavecrew' || item.name === 'caveman' || item.name.startsWith('caveman-'));
  assert.equal(sample.length, 14, 'Acceptance sample must contain the fourteen actual standalone Caveman skills');
  const bytes = async () => Promise.all(sample.map(async item => createHash('sha256').update(await readFile(item.path)).digest('hex')));
  const before = await bytes();
  const known = new Map();
  assert.equal((await resolver.resolve(sample, known)).size, 0, 'No manual package or source entries are supplied');
  await resolver.enrich(sample, known);
  const found = await resolver.resolve(sample, known);
  assert.equal(found.size, sample.length);
  assert.equal(new Set([...found.values()].map(item => item.key)).size, 1, 'All members must resolve automatically to one source');
  assert.deepEqual(await bytes(), before);
  const reloaded = createPackageIdentityResolver({ home: homedir(), dataDir });
  assert.deepEqual(await reloaded.resolve(sample, known), found);
  const result = { automatic: true, manualGroups: 0, sourceRecords: 0, physicalSkills: sample.length, packages: 1, repository: [...found.values()][0]!.repository, fullContentsMatched: [...found.values()].filter(item => item.evidence === 'payload-match').length, skillTextMatched: [...found.values()].filter(item => item.evidence === 'skill-match').length, filesUnchanged: true, cacheReload: true };
  await writeFile('artifacts/automatic-identity-evidence.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally { resolver.stop(); await rm(dataDir, { recursive: true, force: true }); }
