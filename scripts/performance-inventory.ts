import assert from 'node:assert/strict';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { callRelay } from '../server/client.js';
import type { Snapshot } from '../src/shared/types.js';

function counts(snapshot: Snapshot) {
  const installations = snapshot.packages.flatMap(pack => pack.installations);
  const skillEntries = installations.filter(item => item.path.endsWith('/SKILL.md'));
  const containers = installations.filter(item => !item.path.endsWith('/SKILL.md'));
  assert.equal(skillEntries.length + containers.length, installations.length);
  return { scannedAt: snapshot.scannedAt, packages: snapshot.packages.length, installationRows: installations.length,
    rawSkillEntries: skillEntries.length, containerEntries: containers.length,
    groupedSkills: snapshot.packages.reduce((sum, pack) => sum + pack.skillCount, 0),
    codexSkillEntries: skillEntries.filter(item => item.agent === 'codex').length, claudeSkillEntries: skillEntries.filter(item => item.agent === 'claude').length,
    zeroSkillPackages: snapshot.packages.filter(pack => pack.skillCount === 0).map(pack => ({ name: pack.name, grouping: pack.grouping, installationRows: pack.installations.length })),
  };
}
const current = await callRelay({ tool: 'library_list', input: {} }, { autoStart: false }) as Snapshot;
const previous = JSON.parse(await readFile(join(process.cwd(), 'artifacts', 'automatic-native-library.json'), 'utf8')) as Snapshot;
const paths = await Promise.all(current.packages.flatMap(pack => pack.installations).filter(item => item.path.endsWith('/SKILL.md')).map(item => realpath(item.path).catch(() => item.path)));
const result = { measuredAt: new Date().toISOString(), mode: 'read-only live library RPC; earlier cached snapshot included only for count interpretation', previous: counts(previous), current: { ...counts(current), distinctCanonicalSkillFiles: new Set(paths).size } };
await writeFile(join(process.cwd(), 'artifacts', 'performance-inventory-counts.json'), JSON.stringify(result, null, 2) + '\n');
process.stdout.write(JSON.stringify(result, null, 2) + '\n');
