import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { createAgentsAdapter } from '../server/agents.js';
import { fetchReferenceSource } from '../server/github.js';
import { readInstallerSources } from '../server/installer-provenance.js';
import { verifySocket } from '../server/service.js';
import type { Snapshot } from '../src/shared/types.js';

// RELAY_EXTERNAL_TEST_CASE points to JSON: { cli: { repository, skills: [name, name] },
// copy: { repository, skill, path, renamedDirectory }, personalNativeInventory?, artifactPrefix? }.
// The default preserves the historical baseline; custom cases must use two distinct public repositories.
const repository = z.string().regex(/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
const skillName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/);
const testCaseSchema = z.object({
  cli: z.object({ repository, skills: z.tuple([skillName, skillName]).refine(names => names[0] !== names[1]) }).strict(),
  copy: z.object({ repository, skill: skillName, path: z.string().regex(/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/).refine(path => path.split('/').every(part => part !== '.' && part !== '..')), renamedDirectory: skillName }).strict(),
  personalNativeInventory: z.string().optional(),
  artifactPrefix: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/).default('new-external-skills-mac'),
}).strict().refine(input => input.cli.repository !== input.copy.repository && !input.cli.skills.includes(input.copy.skill) && input.copy.renamedDirectory !== input.copy.skill);
async function assertTextFiles(path: string): Promise<void> {
  const info = await lstat(path);
  assert.equal(info.isSymbolicLink(), false, `Fixture source must not contain symlinks: ${path}`);
  if (info.isDirectory()) {
    for (const name of await readdir(path)) await assertTextFiles(join(path, name));
    return;
  }
  assert.ok(info.isFile() && /\.(?:md|json|txt|ya?ml)$/i.test(path), `Fixture source must contain only text documents: ${path}`);
  const bytes = await readFile(path);
  assert.equal(bytes.includes(0), false, `Fixture source must not contain binary bytes: ${path}`);
  new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
const defaults = { cli: { repository: 'https://github.com/getsentry/skills', skills: ['gh-review-requests', 'pr-link-issue'] }, copy: { repository: 'https://github.com/forjd/licenses-cli', skill: 'licenses-cli', path: 'skills/licenses-cli', renamedDirectory: 'external-license-check' } };
const testCase = testCaseSchema.parse(process.env.RELAY_EXTERNAL_TEST_CASE ? JSON.parse(await readFile(resolve(process.env.RELAY_EXTERNAL_TEST_CASE), 'utf8')) : defaults);
if (process.argv.includes('--self-check')) {
  assert.equal(testCaseSchema.parse(defaults).artifactPrefix, 'new-external-skills-mac');
  assert.equal(testCaseSchema.safeParse({ ...defaults, copy: { ...defaults.copy, path: '../escape' } }).success, false);
  assert.equal(testCaseSchema.safeParse({ ...defaults, cli: { ...defaults.cli, repository: 'https://github.com/owner/repo/tree/main' } }).success, false);
  assert.equal(testCaseSchema.safeParse({ ...defaults, copy: { ...defaults.copy, repository: defaults.cli.repository } }).success, false);
  const fixture = await mkdtemp('/private/tmp/relay-external-case-check-');
  try {
    await writeFile(join(fixture, 'SKILL.md'), 'Fixture text.'); await assertTextFiles(fixture);
    await writeFile(join(fixture, 'command.sh'), 'echo do-not-execute'); await assert.rejects(assertTextFiles(fixture), /only text documents/);
    await rm(join(fixture, 'command.sh'));
    await writeFile(join(fixture, 'binary.md'), Buffer.from([0])); await assert.rejects(assertTextFiles(fixture), /binary bytes/);
  } finally { await rm(fixture, { recursive: true, force: true }); }
  console.log('External source case self-check passed: baseline, canonical repository, distinct sources and path containment.');
  process.exit(0);
}
// Real external installers + packaged macOS service. Observe files, never request scans while waiting.
assert.equal(process.platform, 'darwin', 'This smoke check targets macOS.');
const run = promisify(execFile);
const root = resolve('.');
const personalHome = homedir();
const base = await mkdtemp('/private/tmp/relay-external-mac-');
const fixtureHome = join(base, 'home');
const dataDir = join(base, 'data');
const project = join(base, 'External Skills QA');
const codexHome = join(fixtureHome, '.codex');
const claudeRoot = join(fixtureHome, '.claude');
const environment: NodeJS.ProcessEnv = { ...process.env, HOME: fixtureHome, RELAY_DATA_DIR: dataDir, CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: claudeRoot, XDG_STATE_HOME: join(base, 'state'), npm_config_cache: '/private/tmp/relay-new-skills-npm', DISABLE_TELEMETRY: '1' };
delete environment.ELECTRON_RUN_AS_NODE;
delete environment.RELAY_DEV_URL;
const cliRepository = testCase.cli.repository;
const copyRepository = testCase.copy.repository;
const names = [...testCase.cli.skills, testCase.copy.skill];
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const installationId = (agent: string, path: string) => sha(`${agent}\0\0${resolve(path)}`).slice(0, 24);
const readJson = async (path: string) => JSON.parse(await readFile(path, 'utf8'));
const cli = async <T>(tool: string, input: unknown = {}): Promise<T> => JSON.parse((await run(process.execPath, [join(root, '.electron/cli.cjs'), tool, JSON.stringify(input)], { env: environment, cwd: root, timeout: 300_000, maxBuffer: 16 * 1024 * 1024 })).stdout);
const receipts = [] as Array<{ agent: string; command: string[]; paths: string[]; elapsedMs: number }>;
const observations = [] as Array<Record<string, unknown>>;
let app: ReturnType<typeof spawn> | undefined;
let success = false;
let publicSource: Awaited<ReturnType<typeof fetchReferenceSource>> | undefined;
let cliSource: Awaited<ReturnType<typeof fetchReferenceSource>> | undefined;
const startedAt = new Date().toISOString();

async function observe(label: string, paths: Array<{ agent: string; path: string }>, repository: string, timeoutMs = 180_000) {
  const hashes = await Promise.all(paths.map(async item => sha(await readFile(item.path))));
  const ids = paths.map(item => installationId(item.agent, item.path));
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const metadata = await readJson(join(dataDir, 'library.json'));
    const cache = await readJson(join(dataDir, 'package-identity-cache.json')).catch(() => ({ repositories: {} }));
    const memberships = ids.map(id => metadata.packageMembership?.[id]);
    if (memberships.every(Boolean) && new Set(memberships).size === 1 && hashes.every(hash => cache.repositories[repository]?.entries.some((entry: { skill: string }) => entry.skill === hash))) {
      assert.equal(Object.keys(metadata.records).length, 0, 'Externally installed skills must not acquire Relay update baselines.');
      assert.equal(metadata.packageGroups.length, 0, 'No manual grouping is permitted.');
      const observation = { label, repository, observedAt: new Date().toISOString(), installationIds: ids, memberships, skillHashes: hashes, groupedBeforeAnyReadRequest: true };
      observations.push(observation);
      console.log(JSON.stringify({ phase: label, automaticallyGrouped: true, installations: paths.length }));
      return observation;
    }
    assert.ok(Date.now() < deadline, `${label}: automatic watcher grouping did not materialize before the first library request. memberships=${JSON.stringify(memberships)}, indexed=${Boolean(cache.repositories[repository])}`);
    await new Promise(resolve => setTimeout(resolve, 300));
  }
}

try {
  await Promise.all([mkdir(dataDir), mkdir(project), mkdir(codexHome, { recursive: true }), mkdir(claudeRoot, { recursive: true })]);
  // Read personal evidence only to prove novelty; never seed the fixture's identity cache.
  const personalData = join(personalHome, 'Library/Application Support/Relay');
  const startingCache = await readJson(join(personalData, 'package-identity-cache.json'));
  const personalMetadata = await readFile(join(personalData, 'library.json'), 'utf8');
  for (const value of [cliRepository, copyRepository, ...names]) {
    assert.ok(!JSON.stringify(startingCache).includes(value), `Source/skill already cached: ${value}`);
    assert.ok(!personalMetadata.includes(value), `Source/skill already recorded: ${value}`);
  }
  await assert.rejects(lstat(join(dataDir, 'package-identity-cache.json')), { code: 'ENOENT' });
  const initialNative = testCase.personalNativeInventory
    ? await readJson(resolve(testCase.personalNativeInventory))
    : await createAgentsAdapter({ home: personalHome, codexCommand: '/opt/homebrew/bin/codex', claudeCommand: '/opt/homebrew/bin/claude' }).inventory();
  const initialInstallations = initialNative.installations || initialNative.packages.flatMap((pack: Snapshot['packages'][number]) => pack.installations);
  process.env.HOME = fixtureHome;
  process.env.XDG_STATE_HOME = environment.XDG_STATE_HOME;
  process.env.CODEX_HOME = codexHome;
  process.env.CLAUDE_CONFIG_DIR = claudeRoot;
  const nativeAgents = createAgentsAdapter({ home: fixtureHome, codexCommand: '/opt/homebrew/bin/codex', claudeCommand: '/opt/homebrew/bin/claude' });
  assert.ok(initialNative.agents.every((agent: Snapshot['agents'][number]) => agent.available), 'Both real native agents must be available.');
  assert.ok(initialInstallations.every((item: Snapshot['packages'][number]['installations'][number]) => !names.includes(item.name)), 'Test skills must not already be installed.');
  const externalInstallerVersion = (await run('npx', ['--yes', 'skills@latest', '--version'], { env: environment, timeout: 30_000 })).stdout.trim();
  publicSource = await fetchReferenceSource(copyRepository, join(base, 'downloads'));
  const sourceSkill = join(publicSource.root, testCase.copy.path);
  await assertTextFiles(sourceSkill);
  const sourceBytes = await readFile(join(sourceSkill, 'SKILL.md'));
  cliSource = await fetchReferenceSource(cliRepository, join(base, 'downloads'));
  const cliSkills = await Promise.all(testCase.cli.skills.map(async name => {
    const sourcePath = join(cliSource!.root, 'skills', name);
    await assertTextFiles(sourcePath);
    return { name, bytes: await readFile(join(sourcePath, 'SKILL.md')) };
  }));
  const sourceHashes = [sha(sourceBytes), ...cliSkills.map(skill => sha(skill.bytes))];
  for (const hash of sourceHashes) assert.ok(!JSON.stringify(startingCache).includes(hash), 'Selected source contents must not have been indexed beforehand.');
  for (const item of initialInstallations) {
    if (!item.path.endsWith('/SKILL.md')) continue;
    const bytes = await readFile(item.path).catch(() => undefined);
    assert.ok(!bytes || !sourceHashes.includes(sha(bytes)), 'Selected source contents must not already exist in personal native inventory.');
  }
  assert.ok(!JSON.stringify(startingCache).includes(sha(sourceBytes)), 'Manual-copy contents must not have been indexed beforehand.');
  app = spawn(join(root, 'release/Relay-darwin-arm64/Relay.app/Contents/MacOS/Relay'), ['--relay-headless'], { env: environment, cwd: root, stdio: 'ignore' });
  app.on('error', error => console.error(error.message));
  // Let this owned process acquire its socket before the CLI can launch a competing daemon.
  const startupDeadline = Date.now() + 30_000;
  while (!(await verifySocket(join(dataDir, 'relay.sock')).catch(() => undefined))) {
    assert.equal(app.exitCode, null, 'Owned test application exited during startup.');
    assert.ok(Date.now() < startupDeadline, 'Owned test application did not create its socket.');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const registered = await cli<Snapshot>('project_add', { path: project });
  const baseline = await cli<Snapshot>('library_list');
  assert.equal(baseline.selectedProjectId, null, 'Keep GUI context in Personal, project installation is inactive.');
  assert.ok(baseline.packages.every(pack => ![cliRepository, copyRepository].includes(pack.source || '')));
  await new Promise(resolve => setTimeout(resolve, 1800));

  for (const [agent, externalName, directory] of [['codex', 'codex', '.agents'], ['claude', 'claude-code', '.claude']] as const) {
    const command = ['--yes', 'skills@latest', 'add', cliRepository, '--skill', ...testCase.cli.skills, '--copy', '--yes', '--agent', externalName];
    const before = Date.now();
    await run('npx', command, { cwd: project, env: environment, timeout: 120_000, maxBuffer: 2 * 1024 * 1024 });
    const paths = names.slice(0, 2).map(name => join(project, directory, 'skills', name, 'SKILL.md'));
    for (const [index, path] of paths.entries()) { await assertTextFiles(join(project, directory, 'skills', testCase.cli.skills[index])); assert.deepEqual(await readFile(path), cliSkills[index].bytes, 'External installer must preserve selected source bytes.'); }
    receipts.push({ agent, command: ['npx', ...command], paths, elapsedMs: Date.now() - before });
    await observe(`${agent}: external skills CLI, inactive project`, paths.map(path => ({ agent, path })), cliRepository);
  }
  const projectLockBeforeCopy = sha(await readFile(join(project, 'skills-lock.json')));
  const manualPaths = [] as Array<{ agent: string; path: string }>;
  for (const [agent, home] of [['codex', codexHome], ['claude', claudeRoot]] as const) {
    const destination = join(home, 'skills', testCase.copy.renamedDirectory);
    await cp(sourceSkill, destination, { recursive: true });
    assert.deepEqual(await readFile(join(destination, 'SKILL.md')), sourceBytes);
    manualPaths.push({ agent, path: join(destination, 'SKILL.md') });
  }
  assert.equal(sha(await readFile(join(project, 'skills-lock.json'))), projectLockBeforeCopy);
  for (const home of [codexHome, claudeRoot]) await assert.rejects(lstat(join(home, 'skills', testCase.copy.renamedDirectory, '.git')), { code: 'ENOENT' });
  await observe('Codex + Claude: renamed native copy without receipt', manualPaths, copyRepository);

  const negativePaths = [] as Array<{ agent: string; path: string }>;
  for (const [agent, directory] of [['codex', '.agents'], ['claude', '.claude']] as const) {
    const destination = join(project, directory, 'skills/same-name-different-content');
    await mkdir(destination, { recursive: true });
    const path = join(destination, 'SKILL.md');
    await writeFile(path, `${sourceBytes.toString()}\nDifferent local content used for the negative attribution test.\n`);
    negativePaths.push({ agent, path });
  }
  const deadline = Date.now() + 30_000;
  for (;;) {
    const metadata = await readJson(join(dataDir, 'library.json'));
    if (negativePaths.every(item => metadata.packageMembership?.[installationId(item.agent, item.path)])) break;
    assert.ok(Date.now() < deadline, 'Negative fixture was not observed automatically.');
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  const beforeRead = await readJson(join(dataDir, 'library.json'));
  const verifiedBeforeFirstProjectReadAt = new Date().toISOString();
  const final = await cli<Snapshot>('library_list', { projectPath: project });
  const sourcePacks = final.packages.filter(pack => [cliRepository, copyRepository].includes(pack.source || ''));
  const cliPack = sourcePacks.find(pack => pack.source === cliRepository)!;
  const copyPack = sourcePacks.find(pack => pack.source === copyRepository)!;
  assert.equal(cliPack.skillCount, testCase.cli.skills.length); assert.equal(cliPack.installations.length, testCase.cli.skills.length * 2);
  assert.equal(copyPack.skillCount, 1); assert.equal(copyPack.installations.length, 2);
  for (const item of [...cliPack.installations, ...copyPack.installations]) {
    assert.ok(item.path.startsWith(base));
    assert.equal(beforeRead.packageMembership[item.id], final.packages.find(pack => pack.installations.some(i => i.id === item.id))?.id);
  }
  for (const item of negativePaths) {
    const pack = final.packages.find(pack => pack.installations.some(i => i.path === item.path));
    assert.ok(pack); assert.equal(pack.source, undefined); assert.equal(pack.grouping, 'standalone');
    assert.notEqual(pack.id, copyPack.id);
  }
  const native = await nativeAgents.inventory(project);
  for (const item of [...cliPack.installations, ...copyPack.installations]) assert.ok(native.installations.some(nativeItem => nativeItem.id === item.id));
  const externalSources = await readInstallerSources({ home: fixtureHome, projectPath: project, codexHome, claudeConfigDir: claudeRoot, stateHome: environment.XDG_STATE_HOME }, native.installations);
  for (const item of cliPack.installations) assert.equal(externalSources.get(item.id)?.repository, cliRepository, 'Actual external CLI receipts must validate complete native payloads.');
  for (const item of copyPack.installations) assert.equal(externalSources.has(item.id), false, 'Manual copies must be discovered without receipts.');
  for (const observed of observations) {
    const ids = observed.installationIds as string[]; const hashes = observed.skillHashes as string[];
    for (const [index, id] of ids.entries()) assert.equal(sha(await readFile(native.installations.find(item => item.id === id)!.path)), hashes[index], 'Relay must preserve every externally installed skill.');
  }
  for (const item of manualPaths) assert.deepEqual(await readFile(item.path), sourceBytes, 'Relay must preserve external native bytes.');
  const afterMetadata = await readJson(join(dataDir, 'library.json'));
  assert.equal(Object.keys(afterMetadata.records).length, 0); assert.equal(afterMetadata.packageGroups.length, 0);
  const GUI = await cli<Snapshot>('library_list'); assert.equal(GUI.selectedProjectId, null);
  const evidence = { testCase, startedAt, completedAt: new Date().toISOString(), platform: process.platform, architecture: process.arch, app: 'packaged Apple Silicon Relay', fixture: { base, dataDir, project, codexHome, claudeRoot, retainedForBrowser: process.argv.includes('--keep') }, baseline: { newSkillsAbsentFromNativeAgents: true, newSourcesAbsentFromCacheAndMetadata: true, personalCacheRepositoriesChecked: Object.keys(startingCache.repositories).length, fixtureCacheInitiallyEmpty: true, relaySourceRecords: 0, manualGroups: 0, GUISelectedProject: null }, agentVersions: native.agents, externalInstallerVersion, verifiedExternalReceipts: cliPack.installations.length, manualCopyReceiptCount: 0, sourceSafety: { textOnly: true, sourceHashes, cliRevision: cliSource.revision, noSkillCommandsOrHooksExecuted: true }, receipts, manualCopy: { repository: copyRepository, revision: publicSource.revision, copiedPath: testCase.copy.path, receipt: false, folderRenamed: true, paths: manualPaths, nativeBytesUnchanged: true }, observations, verifiedBeforeFirstProjectReadAt, firstProjectReadAt: final.scannedAt, packages: sourcePacks, negativeCase: { sameNameDifferentBytes: true, standalone: true, paths: negativePaths }, nativeAgentDiscovery: { codex: 'Real codex app-server skills/list', claude: 'Real Claude CLI availability + native skill-directory discovery' }, sourceRecords: Object.keys(afterMetadata.records).length, manualGroups: afterMetadata.packageGroups.length, GUIContextPreserved: true };
  await writeFile(join(root, 'artifacts', `${testCase.artifactPrefix}-verification.json`), JSON.stringify(evidence, null, 2) + '\n');
  await writeFile(join(root, 'artifacts', `${testCase.artifactPrefix}-snapshot.json`), JSON.stringify(final, null, 2) + '\n');
  await writeFile(join(base, 'browser-environment.json'), JSON.stringify({ RELAY_DATA_DIR: dataDir, RELAY_PREVIEW_PORT: '5194', projectId: registered.projects.find(item => item.path === project)?.id }, null, 2));
  success = true;
  console.log(JSON.stringify({ success: true, skills: 3, nativeInstallations: 6, automaticGroupingBeforeRead: true, wrongSameNameMatches: 0, base, dataDir, browserPort: 5194 }));
} finally {
  await publicSource?.cleanup();
  await cliSource?.cleanup();
  if (!success || !process.argv.includes('--keep')) {
    if (app && app.exitCode === null) {
      app.kill('SIGTERM');
      await new Promise<void>(resolve => {
        const timer = setTimeout(() => { app!.kill('SIGKILL'); }, 35_000);
        app!.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    }
    await rm(base, { recursive: true, force: true });
  } else app?.unref();
}
