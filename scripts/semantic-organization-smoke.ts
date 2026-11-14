import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createAgentsAdapter } from '../server/agents.js';
import { createDescriptionAgent } from '../server/description-agent.js';
import { parseFrontmatter } from '../vendor/frontmatter.js';
import { createHub } from '../server/hub.js';
import { organizePackage } from '../src/shared/library-organization.js';
import type { Snapshot } from '../src/shared/types.js';

// Real Codex inference; inventory and writes are isolated to disposable native-layout fixtures.
if (process.env.CODEX_HOME || process.env.CLAUDE_CONFIG_DIR) throw new Error('Run this isolated smoke test without custom native config roots.');
const base = await mkdtemp('/private/tmp/relay-semantic-organization-');
const home = join(base, 'home'); const dataDir = join(base, 'data');
const paths = [join(home, '.agents/skills/nacre-q71/SKILL.md'), join(home, '.claude/skills/opal-f49/SKILL.md'), join(home, '.claude/skills/cobalt-x18/SKILL.md')];
const originals = new Map<string, string>();
async function external(index: number, description: string) { const path = paths[index]; const name = path.split('/').at(-2)!; const text = `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n# Isolated fixture\n`; await mkdir(join(path, '..'), { recursive: true }); await writeFile(path, text); originals.set(path, text); }
const agents = createAgentsAdapter({ home, run: async (_command, args) => ({ stdout: args[0] === '--version' ? '1.0.0\n' : args[0] === 'plugin' ? '[]' : '{}', stderr: '', code: 0 }), codexSkills: async () => { const text = await readFile(paths[0], 'utf8').catch(() => ''); const { data } = parseFrontmatter(text); return { data: [{ cwd: home, errors: [], skills: text ? [{ name: data.name, description: data.description, path: paths[0], scope: 'user', enabled: true, pluginId: null }] : [] }] }; } });
const hub = await createHub({ home, dataDir, agents, describeSkills: createDescriptionAgent({ home: homedir(), codexCommand: process.env.RELAY_CODEX_COMMAND || '/opt/homebrew/bin/codex' }) });
async function settled() { const deadline = Date.now() + 150_000; let snapshot: Snapshot; do { snapshot = await hub.scan(); if (snapshot.descriptions?.error) throw new Error(snapshot.descriptions.error); if (!snapshot.descriptions?.pending) return snapshot; await new Promise(resolve => setTimeout(resolve, 1000)); } while (Date.now() < deadline); throw new Error('Real model did not settle'); }
const find = (snapshot: Snapshot, index: number) => snapshot.packages.flatMap(pack => pack.installations).find(item => item.path === paths[index])!;
const evidence: Record<string, unknown> = { fixture: 'Isolated native-layout directories; real saved Codex account; no personal skill writes', startedAt: new Date().toISOString() };
try {
  await hub.configureDescriptions({ provider: 'codex' });
  await external(0, 'Compare stable-isotope signatures in ancient pottery to infer where it was made.');
  await external(1, 'Convert paragraphs from Finnish to fluent English, retaining tone and meaning.');
  const initial = await hub.scan();
  assert.ok(find(initial, 0) && find(initial, 1), 'Both fixture agents must expose the newly written files before semantic evaluation');
  assert.ok(initial.packages.every(pack => organizePackage({ ...pack, installations: pack.installations.map(item => ({ ...item, classification: undefined })) }).topics.includes('unsorted')), 'Neutral names and unfamiliar vocabulary must not pass merely through old keyword rules');
  const first = await settled();
  assert.ok(find(first, 0).classification?.topics.includes('research'));
  assert.ok(find(first, 1).classification?.topics.includes('writing'));
  evidence.first = [find(first, 0), find(first, 1)].map(item => ({ name: item.name, agent: item.agent, description: item.shortDescription?.text, classification: item.classification }));
  await external(0, 'Remove clicks and background hiss from spoken recordings while retaining the speaker’s voice.');
  await external(2, 'Estimate a shop’s margin after rent, wages and taxes.');
  const second = await settled();
  assert.ok(find(second, 0).classification?.topics.includes('media'));
  assert.ok(find(second, 2).classification?.topics.includes('business'));
  evidence.changedAndAdded = [find(second, 0), find(second, 2)].map(item => ({ name: item.name, agent: item.agent, description: item.shortDescription?.text, classification: item.classification }));
  for (const [path, bytes] of originals) assert.equal(await readFile(path, 'utf8'), bytes);
  const cache = join(dataDir, 'skill-descriptions.json'); const hash = () => readFile(cache).then(bytes => createHash('sha256').update(bytes).digest('hex'));
  const before = await hash(); await hub.scan(); assert.equal(await hash(), before);
  evidence.nativeFilesUnchanged = true; evidence.cachedRescanUnchanged = true; evidence.completedAt = new Date().toISOString();
  const output = resolve('artifacts/agent-organization-2026-10-21/unknown-skills-live.json'); await mkdir(join(output, '..'), { recursive: true }); await writeFile(output, JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
} finally { await hub.dispose(); await rm(base, { recursive: true, force: true }); }
