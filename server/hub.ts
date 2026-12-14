import { randomUUID, createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parse as parseToml } from 'smol-toml';
import { z } from 'zod';
import { chmod, cp, lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { AgentUpdater, AgentUpdatePin } from './agent-updates.js';
import type { AgentInventory, AgentsAdapter, ModeChange } from './agent-contract.js';
import type { AgentStatus, AgentUpdate, AgentUpdateJob, ActionRequest, AutomaticUpdateResult, AutomaticUpdatesPolicy, ConfigureUpdatesRequest, ConfigureDescriptionsRequest, DescriptionSettings, Collection, Installation, OperationResult, PackageRecord, Project, ReviewPlan, SkillSource, Snapshot, ScanPhase, RecoveryResult } from '../src/shared/types.js';
import { assertSafeRoot, fingerprint, gitTreeHash, snapshotDiff } from './files.js';
import { inspectInstallSource } from './install-source.js';
import { checkSources, fetchReferenceSource, fetchSource, resolveSourceRevision } from './github.js';
import { parseToolRequest } from './tools.js';
import { createPackageIdentityResolver } from './package-identity.js';
import { readGitOrigins } from './git-provenance.js';
import { readInstallerSources } from './installer-provenance.js';
import { createNativePluginInstaller, type NativePluginInstaller, type NativePluginPin } from './native-plugins.js';
import { accountPluginDisclosure, createAccountPluginService, validateAccountPluginUndo, type AccountPluginService, type AccountPluginPin, type AccountPluginState } from './account-plugins.js';
import { nativeAgentRoot } from './native-roots.js';
import { codexAccountCacheSchema, type CodexAccountCache } from './codex-installed.js';
import { createDescriptionAgent, type DescribeSkills } from './description-agent.js';
import { createSkillDescriptions } from './skill-descriptions.js';
import { installationScope, projectScope } from '../src/shared/installation-scope.js';
import { organizePackage } from '../src/shared/library-organization.js';

type SourceResult = Awaited<ReturnType<typeof fetchSource>>;
type RecordInfo = { source: SkillSource; baseline?: string; skillHash?: string; state?: PackageRecord['updateState'] };
type PackageGroup = { id: string; name: string; installationIds: string[] };
type Metadata = { publicSourceLookup?: boolean; descriptions?: DescriptionSettings; automaticUpdates?: AutomaticUpdatesPolicy; updateCheckedAt?: Record<string, string>; updateAttemptAt?: string; packageMembership?: Record<string, string>; packageGroups?: PackageGroup[]; projects: Project[]; collections: Collection[]; records: Record<string, RecordInfo> };
type Step = { target: string; backup: string; before: string; after: string; root: string; previousRecord?: RecordInfo; plannedAfter?: string; temporary?: string; restored?: boolean; preserve?: boolean };
type AccountJournal = { pin: AccountPluginPin; after?: AccountPluginState | null; status: 'intent' | 'confirmed' | 'failed' | 'unknown'; undoStatus?: 'intent' | 'confirmed' | 'failed' | 'unknown' };
type Operation = { id: string; kind: ReviewPlan['kind']; steps: Step[]; complete: boolean; standalone?: boolean; undoPending?: boolean; undone?: boolean; adoption?: { path: string; before?: RecordInfo; after: RecordInfo }; accountPlugin?: AccountJournal };
type PrivatePlan = { explicitSource?: boolean; contextProject?: Project; adoption?: RecordInfo; accountPlugin?: AccountPluginPin; nativePlugin?: NativePluginPin; agentUpdate?: AgentUpdatePin; projectId?: string | null; view: ReviewPlan; installation?: Installation; change?: ModeChange; settingsPath?: string; expected?: string; root?: string; source?: SourceResult; candidates?: Array<{ id: string; path: string; target: string; subpath: string; stagedHash: string }> };
export interface HubEnvironment { describeSkills?: DescribeSkills; home: string; dataDir: string; agents: AgentsAdapter; accountPlugins?: AccountPluginService; nativePlugins?: NativePluginInstaller; agentUpdater?: AgentUpdater; sourceFetcher?: typeof fetchSource; cacheStartup?: boolean; onLibraryChanged?: () => void; updateClock?: () => number; updatePollMs?: number; catalogSearch?: Parameters<typeof createPackageIdentityResolver>[0]['catalogSearch']; repositorySearch?: Parameters<typeof createPackageIdentityResolver>[0]['repositorySearch']; historyLookup?: Parameters<typeof createPackageIdentityResolver>[0]['historyLookup']; repositoryUpstream?: Parameters<typeof createPackageIdentityResolver>[0]['repositoryUpstream'] }
const packageId = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 24);
const within = (path: string, root: string) => path === root || (!relative(root, path).startsWith(`..${sep}`) && relative(root, path) !== '..' && !isAbsolute(relative(root, path)));

async function atomicJson(path: string, data: unknown) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  await rename(tmp, path);
}
async function readJson(path: string): Promise<unknown> {
  try { return JSON.parse(await readFile(path, 'utf8')); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error(`Cannot read metadata: ${path}. Existing data has been preserved.`);
  }
}

async function ownsModeChange(step: Step, change: ModeChange): Promise<boolean> {
  try {
    const before = step.before === 'absent' ? '' : await readFile(step.backup, 'utf8');
    const after = await readFile(step.target, 'utf8');
    const unrelated = (contents: string) => {
      const value = (change.installation.agent === 'codex' ? parseToml(contents) : JSON.parse(contents || '{}')) as Record<string, unknown>;
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Unsupported settings');
      const table = change.installation.agent === 'codex' ? 'skills' : change.installation.pluginId ? 'enabledPlugins' : 'skillOverrides';
      const entries = value[table];
      if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
        const settings = entries as Record<string, unknown>;
        if (change.installation.agent === 'codex' && Array.isArray(settings.config)) {
          const configs = settings.config.flatMap(entry => {
            if (!entry || typeof entry !== 'object' || entry.path !== change.installation.path) return [entry];
            delete entry.enabled;
            return Object.keys(entry).length === 1 ? [] : [entry];
          });
          if (configs.length) settings.config = configs;
          else delete settings.config;
        } else if (change.installation.agent === 'claude') delete settings[change.installation.pluginId || change.installation.name];
        if (!Object.keys(settings).length) delete value[table];
      }
      return value;
    };
    return isDeepStrictEqual(unrelated(before), unrelated(after)) && (change.installation.agent !== 'codex' || isDeepStrictEqual(before.match(/#.*$/gm) || [], after.match(/#.*$/gm) || []));
  } catch { return false; }
}

export async function createHub(env: HubEnvironment) {
  const dataDir = resolve(env.dataDir);
  const nativePlugins = env.nativePlugins || createNativePluginInstaller({ home: env.home, dataDir, sourceFetcher: env.sourceFetcher });
  const accountPlugins = env.accountPlugins || createAccountPluginService({ cwd: env.home });
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const metadataPath = join(dataDir, 'library.json');
  const accountCachePath = join(dataDir, 'codex-account-inventory.json');
  const startupPath = join(dataDir, 'startup-library.json');
  const stagingPath = join(dataDir, 'staging');
  const recovery: RecoveryResult[] = [];
  let accountCache: CodexAccountCache | undefined;
  let cacheWarning: string | undefined;
  try {
    const info = await lstat(accountCachePath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 5_000_000) throw new Error('Invalid inventory cache file');
    accountCache = codexAccountCacheSchema.parse(JSON.parse(await readFile(accountCachePath, 'utf8')));
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') cacheWarning = 'The saved Codex account inventory could not be validated; it was not reused.'; }
  const loaded = await readJson(metadataPath);
  if (loaded && (!Array.isArray((loaded as Metadata).projects) || !Array.isArray((loaded as Metadata).collections) || !(loaded as Metadata).records)) throw new Error('Invalid library metadata; restore library.json before continuing.');
  const metadata: Metadata = loaded as Metadata || { projects: [], collections: [], records: {} };
  metadata.descriptions = z.object({ provider: z.enum(['off', 'codex', 'claude']) }).strict().parse(metadata.descriptions || { provider: 'off' });
  metadata.publicSourceLookup = z.boolean().parse(metadata.publicSourceLookup ?? false);
  metadata.packageGroups ||= [];
  if (!Array.isArray(metadata.packageGroups) || metadata.packageGroups.some(group => typeof group.id !== 'string' || typeof group.name !== 'string' || !Array.isArray(group.installationIds) || group.installationIds.some(id => typeof id !== 'string'))) throw new Error('Invalid local package groups. Existing metadata was preserved.');
  metadata.packageMembership ||= {};
  if (typeof metadata.packageMembership !== 'object' || Array.isArray(metadata.packageMembership) || Object.values(metadata.packageMembership).some(id => typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id))) throw new Error('Invalid package membership metadata. Existing data was preserved.');
  const modeSchema = z.enum(['off', 'check', 'auto']);
  const timestamp = z.string().datetime();
  metadata.automaticUpdates = z.object({ mode: modeSchema, overrides: z.record(z.string().min(1).max(128), modeSchema), lastRun: z.object({ at: timestamp, results: z.array(z.object({ installationId: z.string(), name: z.string(), status: z.enum(['blocked', 'error', 'current', 'available', 'updated']), message: z.string().optional(), undoId: z.string().optional() }).strict()) }).strict().optional() }).strict().parse(metadata.automaticUpdates || { mode: 'off', overrides: {} });
  metadata.updateCheckedAt = z.record(z.string(), timestamp).parse(metadata.updateCheckedAt || {});
  if (metadata.updateAttemptAt !== undefined) timestamp.parse(metadata.updateAttemptAt);
  const policy = metadata.automaticUpdates;
  const policyView = () => structuredClone(policy);
  const now = env.updateClock || Date.now;
  const day = 24 * 60 * 60 * 1000;
  const identityResolver = createPackageIdentityResolver({ ...env, codexHome: process.env.CODEX_HOME });
  let discovery: Promise<void> | undefined;
  let queuedDiscovery: { items: Map<string, Installation>; known: Map<string, SkillSource> } | undefined;
  let disposed = false;
  const descriptions = await createSkillDescriptions({ dataDir, describe: env.describeSkills || createDescriptionAgent({ home: env.home }), changed: () => { if (!disposed) env.onLibraryChanged?.(); } });
  const plans = new Map<string, PrivatePlan>();
  let selectedProjectId: string | null = null;
  let transientProject: Project | undefined;
  let inventory: Installation[] = [];
  let inventorySources = new Map<string, SkillSource>();
  let lastSnapshot: Snapshot | undefined;
  const externalUpdateChecks = new Map<string, { source: SkillSource; fingerprint: string; state: 'current' | 'available' }>();
  const skillUpdateChecks = new Map<string | null, NonNullable<Snapshot['skillUpdateCheck']>>();
  const agentUpdateJobs = new Map<Installation['agent'], AgentUpdateJob>();
  const agentUpdateTasks = new Set<Promise<void>>();
  const updatingAgent = () => [...agentUpdateJobs.values()].some(job => job.status === 'running');
  const assertNoAgentUpdate = () => { if (updatingAgent()) throw new Error('A CLI update is running. Wait for it to finish before changing agent files.'); };
  const withUpdateJobs = (snapshot: Snapshot): Snapshot => ({ ...snapshot, agents: snapshot.agents.map(agent => ({ ...agent, updateJob: agentUpdateJobs.get(agent.id) })) });
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => { const next = queue.then(task, task); queue = next.catch(() => undefined); return next; };
  const save = () => atomicJson(metadataPath, metadata);
  const project = (id?: string | null) => {
    if (!id) return undefined;
    const found = metadata.projects.find(item => item.id === id) || (transientProject?.id === id ? transientProject : undefined);
    if (!found) throw new Error('Project is no longer registered.');
    return found;
  };
  const skillRoot = (agent: Installation['agent'], projectPath?: string) => projectPath
    ? join(projectPath, agent === 'codex' ? '.agents' : '.claude', 'skills')
    : agent === 'codex' ? join(env.home, '.agents', 'skills') : join(nativeAgentRoot(env.home, 'claude'), 'skills');
  function skillRoots(agent: Installation['agent'], readOnly = false) {
    let nativeRoot: string;
    try { nativeRoot = nativeAgentRoot(env.home, agent); }
    catch (error) { if (!readOnly) throw error; nativeRoot = join(env.home, agent === 'codex' ? '.codex' : '.claude'); }
    return [agent === 'codex' ? join(env.home, '.agents', 'skills') : join(nativeRoot, 'skills'), ...(agent === 'codex' ? [join(nativeRoot, 'skills')] : []), ...[...metadata.projects, ...(transientProject ? [transientProject] : [])].flatMap(p => [skillRoot(agent, p.path), ...(agent === 'codex' ? [join(p.path, '.codex', 'skills')] : [])])];
  }
  function allowedRoot(item: Installation) {
    if (item.staleAt) throw new Error('The native inventory is stale. Refresh it before changing this installation.');
    const roots = skillRoots(item.agent);
    const target = dirname(item.path);
    const found = roots.find(root => within(target, root) && target !== root && dirname(target) === root);
    if (!found || item.pluginId || item.scope === 'managed' || item.scope === 'plugin' || item.readOnlyReason) throw new Error(item.readOnlyReason || 'This installation is owned by its agent/plugin and cannot be replaced by Relay.');
    return found;
  }
  // Use the journals we already read for crash recovery. A later check or a
  // dismissed toast must not be able to erase a reversible local change.
  const history = new Map<string, { at: number; paths: string[]; kind: 'install' | 'update' | 'remove' | 'adopt' }>();
  function rememberChange(op: Operation, at = Date.now()) {
    if (!op.complete || op.undone || op.standalone === false || op.steps.some(step => step.preserve)) return;
    if (op.kind !== 'install' && op.kind !== 'update' && op.kind !== 'remove' && op.kind !== 'adopt') return;
    const paths = op.adoption ? [dirname(op.adoption.path)] : op.steps.map(step => step.target);
    if (paths.length && paths.every(path => typeof path === 'string' && isAbsolute(path))) history.set(op.id, { at, paths, kind: op.kind });
  }
  function recentChanges(id: string | null) {
    const active = project(id);
    const roots = new Map<string, { agent: Installation['agent']; scope: string }>();
    for (const agent of ['codex', 'claude'] as const) {
      for (const root of skillRoots(agent, true).slice(0, agent === 'codex' ? 2 : 1)) roots.set(root, { agent, scope: 'Personal' });
      if (active) {
        const target = { agent, scope: projectScope(active.path) };
        roots.set(skillRoot(agent, active.path), target);
        if (agent === 'codex') roots.set(join(active.path, '.codex', 'skills'), target);
      }
    }
    const seen = new Set<string>();
    const changes: NonNullable<Snapshot['recentChanges']> = [];
    for (const [undoId, { at, paths, kind }] of [...history].reverse().sort((a, b) => b[1].at - a[1].at)) {
      const root = dirname(paths[0]);
      const target = roots.get(root);
      if (!target || !paths.every(path => dirname(path) === root)) continue;
      const superseded = paths.some(path => seen.has(path));
      paths.forEach(path => seen.add(path));
      if (superseded) continue;
      changes.push({ undoId, kind, ...target, at: new Date(at).toISOString(), name: paths.length === 1 ? basename(paths[0]) : `${paths.length} skills` });
      if (changes.length === 10) break;
    }
    return changes;
  }
  async function recoverInterruptedOperations() {
    const base = join(dataDir, 'operations');
    await assertSafeRoot(base, dataDir);
    const entries = await readdir(base, { withFileTypes: true }).catch(error => {
      if (error?.code === 'ENOENT') return [];
      throw error;
    });
    const roots = [...skillRoots('codex', true), ...skillRoots('claude', true)];
    const isHash = (value: string) => value === 'absent' || /^[a-f0-9]{64}$/.test(value);
    for (const entry of entries) {
      if (!entry.isDirectory() || !z.uuid().safeParse(entry.name).success) continue;
      const dir = join(base, entry.name);
      const path = join(dir, 'operation.json');
      let name = 'Skill change';
      try {
        await assertSafeRoot(path, base);
        const stat = await lstat(path);
        if (!stat.isFile() || stat.size > 5_000_000) throw new Error('Invalid journal file');
        const operation = await readJson(path) as Operation;
        if (operation.id !== entry.name || typeof operation.complete !== 'boolean' || !Array.isArray(operation.steps)) throw new Error('Invalid journal');
        if (operation.complete && !operation.undoPending) { rememberChange(operation, stat.mtimeMs); continue; }
        if (!operation.steps.length) continue;
        name = basename(operation.steps[0].target);
        if (operation.standalone === false || operation.accountPlugin || operation.adoption || !['install', 'update', 'remove'].includes(operation.kind)) throw new Error('Requires manual recovery');
        const checks = [];
        for (const [index, step] of operation.steps.entries()) {
          if (!roots.includes(step.root) || dirname(step.target) !== step.root || basename(step.target).startsWith('.') ||
            step.target !== join(step.root, basename(step.target)) || step.backup !== join(dir, String(index)) ||
            step.preserve || !isHash(step.before)) throw new Error('Invalid journal destination');
          await assertSafeRoot(step.target, step.root);
          await assertSafeRoot(step.backup, dir);
          const current = await fingerprint(step.target);
          const backup = await fingerprint(step.backup);
          const intended = step.plannedAfter ?? step.after;
          const archive = step.backup + '.interrupted';
          if (step.temporary) {
            if (dirname(step.temporary) !== step.root || !/^\.relay-[a-f0-9-]{36}$/.test(basename(step.temporary))) throw new Error('Invalid staging path');
            await assertSafeRoot(step.temporary, step.root);
            if (await fingerprint(step.temporary) !== 'absent' && await fingerprint(step.backup + '.staged') !== 'absent') throw new Error('Archived stage already exists');
          }
          if (current !== step.before && (backup !== step.before || (current !== 'absent' && current !== intended))) throw new Error('Local files changed');
          if (current !== step.before && current !== 'absent' && await fingerprint(archive) !== 'absent') throw new Error('Archived files already exist');
          const recordPath = join(step.target, 'SKILL.md');
          const record = metadata.records[recordPath];
          if (record && !isDeepStrictEqual(record, step.previousRecord) && record.baseline !== intended) throw new Error('Source record changed');
          checks.push({ step, current, backup, archive, recordPath });
        }
        for (const { step, current, backup, archive, recordPath } of checks.reverse()) {
          if (step.temporary && await fingerprint(step.temporary) !== 'absent') {
            await rename(step.temporary, step.backup + '.staged');
          }
          if (current !== step.before) {
            if (await fingerprint(step.target) !== current || await fingerprint(step.backup) !== backup) throw new Error('Files changed during recovery');
            if (current !== 'absent') await rename(step.target, archive);
            if (step.before !== 'absent') {
              if (await fingerprint(step.target) !== 'absent') throw new Error('Installation reappeared during recovery');
              await rename(step.backup, step.target);
            }
          }
          if (step.previousRecord) metadata.records[recordPath] = step.previousRecord;
          else delete metadata.records[recordPath];
        }
        for (const result of policy.lastRun?.results || []) if (result.undoId === operation.id) delete result.undoId;
        await save();
        operation.complete = true;
        operation.undone = true;
        delete operation.undoPending;
        await atomicJson(path, operation);
        recovery.push({ id: entry.name, name, status: 'restored' });
      } catch {
        recovery.push({ id: entry.name, name, status: 'needs-review' });
      }
    }
  }
  async function initialSnapshot(): Promise<Snapshot> {
    const initial: Snapshot = {
      cached: true, recovery: [...recovery], projects: metadata.projects, collections: metadata.collections,
      agents: [{ id: 'codex', name: 'Codex', available: false }, { id: 'claude', name: 'Claude Code', available: false }],
      packages: [], selectedProjectId: null, scannedAt: '', warnings: [],
    };
    if (!env.cacheStartup) return initial;
    try {
      const stat = await lstat(startupPath);
      if (!stat.isFile() || stat.size > 8_000_000) return initial;
      const cache = await readJson(startupPath) as Pick<Snapshot, 'packages' | 'scannedAt'> | undefined;
      if (!cache || !z.iso.datetime().safeParse(cache.scannedAt).success || !Array.isArray(cache.packages)) return initial;
      if (!cache.packages.every(pack => pack && typeof pack.id === 'string' && typeof pack.name === 'string' &&
        typeof pack.description === 'string' && Array.isArray(pack.collectionIds) && Array.isArray(pack.installations) &&
        pack.installations.every(item => item && typeof item.id === 'string' && typeof item.name === 'string' &&
          typeof item.description === 'string' && typeof item.path === 'string' && ['codex', 'claude'].includes(item.agent)))) return initial;
      return { ...initial, scannedAt: cache.scannedAt, packages: cache.packages };
    } catch { return initial; }
  }

  async function cachePersonalSnapshot(snapshot: Snapshot) {
    if (!env.cacheStartup || snapshot.selectedProjectId !== null || snapshot.warnings.some(warning => /could not read|permission denied|unreadable/i.test(warning))) return;
    const packages = snapshot.packages.filter(pack => !pack.installations.some(item => item.pluginOrigin === 'account'))
      .map(pack => ({ ...pack, updateState: 'unknown', installations: pack.installations.map(item => ({
        ...item, enabled: null, mode: undefined, updateState: 'unknown', adoptableSource: undefined,
      })) }));
    await atomicJson(startupPath, { packages, scannedAt: snapshot.scannedAt }).catch(() => undefined);
  }

  function sourceFor(item: Installation) {
    return metadata.records[item.path];
  }
  function startDiscovery(items: Installation[], known: Map<string, SkillSource>) {
    if (disposed || !metadata.publicSourceLookup) return;
    queuedDiscovery ||= { items: new Map(), known: new Map() };
    for (const item of items) { queuedDiscovery.items.set(item.id, { ...item }); queuedDiscovery.known.delete(item.id); }
    for (const [id, source] of known) queuedDiscovery.known.set(id, source);
    if (discovery) return;
    const batch = queuedDiscovery; queuedDiscovery = undefined;
    let pending = false;
    discovery = (async () => { for (let pass = 0; pass < 4 && !disposed && metadata.publicSourceLookup; pass++) { pending = await identityResolver.enrich([...batch.items.values()], batch.known, () => { if (!disposed) env.onLibraryChanged?.(); }); if (!pending) break; } })()
      .catch(() => undefined).finally(() => { discovery = undefined; if (queuedDiscovery && !disposed) startDiscovery([], new Map()); if (pending && !disposed) env.onLibraryChanged?.(); });
  }
  async function preserveAccountInventory(result: AgentInventory, projectPath?: string): Promise<Snapshot['codexAccountInventory']> {
    const health = result.codexAccountInventory;
    if (!health) return undefined;
    if (cacheWarning) result.warnings.push(cacheWarning);
    const key = createHash('sha256').update(`${resolve(env.home)}\0${projectPath ? resolve(projectPath) : ''}`).digest('hex');
    if (accountCache && accountCache.context !== health.context) {
      accountCache = undefined;
      await rm(accountCachePath, { force: true }).catch(() => result.warnings.push('The previous account inventory cache could not be removed; it will not be reused.'));
    }
    const previous = accountCache?.inventories[key];
    const previousIds = new Set(previous?.installations.map(item => item.pluginId));
    if (health.confirmed) {
      const confirmedAt = new Date(now()).toISOString();
      const accountIds = new Set(result.installations.filter(item => item.pluginOrigin === 'account').map(item => item.pluginId));
      result.installations = result.installations.filter(item => item.pluginOrigin === 'account' || !previousIds.has(item.pluginId!) || accountIds.has(item.pluginId));
      if (health.context) {
        accountCache ||= { version: 1, context: health.context, inventories: {} };
        const candidate = codexAccountCacheSchema.safeParse({ ...accountCache, inventories: { ...accountCache.inventories, [key]: { confirmedAt, installations: result.installations.filter(item => item.pluginOrigin === 'account'), marketplaces: (result.marketplaces || []).filter(item => item.origin === 'account') } } });
        if (candidate.success) {
          accountCache = candidate.data;
          try {
            if (Buffer.byteLength(JSON.stringify(accountCache, null, 2)) > 5_000_000) throw new Error('Inventory cache exceeds metadata limit');
            await atomicJson(accountCachePath, accountCache);
            cacheWarning = undefined;
          } catch {
            await rm(accountCachePath, { force: true }).catch(() => undefined);
            result.warnings.push('The confirmed Codex account inventory could not be saved; restart recovery is unavailable.');
          }
        } else {
          accountCache = undefined;
          await rm(accountCachePath, { force: true }).catch(() => undefined);
          result.warnings.push('The confirmed Codex account inventory could not be saved because its metadata failed validation.');
        }
      }
      return { status: 'fresh', confirmedAt };
    }
    result.installations = result.installations.filter(item => item.pluginOrigin !== 'account' && !previousIds.has(item.pluginId!));
    result.marketplaces = (result.marketplaces || []).filter(item => item.origin !== 'account' && !previous?.marketplaces.some(market => market.id === item.id));
    if (!previous) return { status: 'unavailable' };
    result.installations.push(...structuredClone(previous.installations).map(item => ({ ...item, enabled: null, mode: undefined, staleAt: previous.confirmedAt, readOnlyReason: 'Codex account inventory could not be confirmed. Refresh it before changing this installation.' })));
    result.marketplaces.push(...structuredClone(previous.marketplaces).map(item => ({ ...item, staleAt: previous.confirmedAt })));
    result.warnings.push(`Codex account inventory could not be confirmed. Showing the read-only inventory last confirmed at ${previous.confirmedAt}.`);
    return { status: 'stale', confirmedAt: previous.confirmedAt };
  }
  function assertFreshAccountInventory() {
    if (lastSnapshot?.codexAccountInventory && lastSnapshot.codexAccountInventory.status !== 'fresh') throw new Error('Codex account inventory could not be confirmed. Refresh it before making account changes.');
  }
  async function scan(id: string | null = selectedProjectId, discover = true, onProgress?: (phase: ScanPhase) => void): Promise<Snapshot> {
    // Progress is local read-only telemetry for this exact caller. Observers
    // must never turn a successful inventory into a failed operation.
    const report = (phase: ScanPhase) => { try { onProgress?.(phase); } catch {} };
    report('agents');
    selectedProjectId = id;
    const selected = project(id);
    const result = await env.agents.inventory(selected?.path);
    report('sources');
    const codexAccountInventory = await preserveAccountInventory(result, selected?.path);
    inventory = descriptions.attach([...new Map(result.installations.map(item => [item.id, item])).values()], metadata.descriptions!.provider);
    descriptions.enqueue(inventory, metadata.descriptions!.provider);
    const groups = new Map<string, Installation[]>();
    const canonicalPaths = new Map(await Promise.all(inventory.map(async item => [item.id, await realpath(item.path).catch(() => item.path)] as const)));
    const localGroups = new Map(metadata.packageGroups!.flatMap(group => group.installationIds.map(id => [id, group] as const)));
    const knownSources = await readInstallerSources({ home: env.home, projectPath: selected?.path, claudeConfigDir: process.env.CLAUDE_CONFIG_DIR, codexHome: process.env.CODEX_HOME, stateHome: process.env.XDG_STATE_HOME }, inventory);
    const gitOrigins = await readGitOrigins(inventory);
    for (const item of inventory) {
      const info = sourceFor(item);
      const receipt = knownSources.get(item.id);
      const origin = gitOrigins.get(item.id);
      if (!info && !item.staleAt && !item.readOnlyReason && !item.pluginId && ['user', 'project'].includes(item.scope)) {
        if (receipt) item.adoptableSource = receipt;
        else if (origin?.repository && origin.revision && origin.subpath !== undefined) {
          item.adoptableSource = { repository: origin.repository, subpath: origin.subpath, revision: origin.revision };
          knownSources.set(item.id, item.adoptableSource);
        }
      }
      if (info) {
        const unchanged = Boolean(info.baseline && await fingerprint(dirname(item.path)).catch(() => '') === info.baseline);
        const skillHash = createHash('sha256').update(await readFile(item.path).catch(() => Buffer.alloc(0))).digest('hex');
        if (unchanged) info.skillHash ||= skillHash;
        // Local drift is a view of this scan. Keep the last confirmed upstream
        // result so reverting an edit cannot turn an available update into "current".
        item.updateState = !unchanged ? (info.baseline ? 'modified' : 'unknown')
          : info.state === 'modified' ? 'unknown' : info.state || 'unknown';
        // A reused native path alone does not establish the replacement skill's origin.
        if (unchanged || info.skillHash === skillHash) { item.source = info.source; knownSources.set(item.id, info.source); }
      } else item.updateState = 'unknown';
    }
    inventorySources = knownSources;
    const identities = await identityResolver.resolve(inventory, knownSources);
    for (const item of inventory) {
      if (sourceFor(item) || item.staleAt || item.readOnlyReason || item.pluginId || !['user', 'project'].includes(item.scope)) continue;
      item.adoptableSource ||= identities.get(item.id)?.verifiedPayload;
      const check = externalUpdateChecks.get(item.path);
      if (!check) continue;
      if (isDeepStrictEqual(check.source, item.adoptableSource) && check.fingerprint === await fingerprint(dirname(item.path)).catch(() => '')) item.updateState = check.state;
      else externalUpdateChecks.delete(item.path);
    }
    report('organizing');
    const previousMembership = { ...metadata.packageMembership };
    const legacyMoves = new Map<string, Set<string>>();
    for (const item of inventory) {
      const local = localGroups.get(item.id);
      const identity = identities.get(item.id);
      const repository = item.source?.repository || identity?.repository;
      const key = local ? `local:${local.id}` : item.pluginId ? `plugin:${item.agent}:${item.pluginId}`
        : identity?.evidence === 'manifest' ? identity.key : repository ? `repo:${repository.toLowerCase()}${identity?.bundle ? `#bundle:${identity.bundle}` : ''}`
        : identity?.key || `skill-file:${canonicalPaths.get(item.id)}`;
      const nextId = packageId(key);
      for (const collection of metadata.collections) {
        const legacyIds = previousMembership[item.id] ? [] : [packageId(`installation:${item.id}`), packageId(`skill-file:${canonicalPaths.get(item.id)}`)];
        for (const legacyId of legacyIds) legacyMoves.set(legacyId, new Set([...(legacyMoves.get(legacyId) || []), nextId]));
        const oldIds = [previousMembership[item.id], ...legacyIds].filter(Boolean);
        if (collection.packageIds.some(id => oldIds.includes(id))) collection.packageIds = [...new Set([...collection.packageIds, nextId])];
      }
      metadata.packageMembership![item.id] = nextId;
      groups.set(key, [...groups.get(key) || [], item]);
    }
    for (const [legacyId, nextIds] of legacyMoves) if (nextIds.size === 1 && !nextIds.has(legacyId)) for (const collection of metadata.collections) collection.packageIds = collection.packageIds.filter(id => id !== legacyId);
    // Keep invisible project members; remove a replaced ID only after every known member moved.
    const previousMembers = new Map<string, string[]>();
    for (const [id, oldId] of Object.entries(previousMembership)) {
      const members = previousMembers.get(oldId);
      if (members) members.push(id); else previousMembers.set(oldId, [id]);
    }
    for (const [oldId, members] of previousMembers) {
      const newIds = new Set(members.map(id => metadata.packageMembership![id]));
      if (newIds.size === 1 && !newIds.has(oldId)) for (const collection of metadata.collections) collection.packageIds = collection.packageIds.filter(id => id !== oldId);
    }
    const packages: PackageRecord[] = [...groups.entries()].map(([key, items]) => {
      const local = key.startsWith('local:') ? localGroups.get(items[0].id) : undefined;
      const identity = identities.get(items[0].id);
      const source = local || key.startsWith('plugin:') || identity?.evidence === 'manifest' ? undefined : items.find(item => item.source)?.source?.repository || identity?.repository;
      const identityEvidence: PackageRecord['identityEvidence'] = !local && !key.startsWith('plugin:') ? identity?.evidence === 'managed' || identity?.evidence === 'ambiguous' ? identity.evidence : items.some(item => identities.get(item.id)?.evidence === 'skill-match' && !item.source) ? 'skill-match' : items.some(item => identities.get(item.id)?.evidence === 'payload-match') ? 'payload-match' : identity?.evidence === 'manifest' ? 'manifest' : undefined : undefined;
      const grouping: PackageRecord['grouping'] = local ? 'local' : identity?.displayGroup ? 'content' : identity?.evidence === 'managed' ? 'managed' : key.startsWith('repo:') ? 'repository' : key.startsWith('plugin:') || identity?.evidence === 'manifest' ? 'plugin' : 'standalone';
      const id = packageId(key);
      const states = items.map(item => item.updateState || 'unknown');
      const updateState: PackageRecord['updateState'] = states.includes('modified') ? 'modified' : states.includes('available') ? 'available' : states.every(state => state === 'current') ? 'current' : 'unknown';
      return { id, name: local?.name || (source ? identity?.bundle ? identity.label : source.split('/').slice(-2).join('/') : items.find(item => item.scope === 'plugin')?.displayName || items[0].pluginId || identity?.label || items[0].name), grouping, identityEvidence, sourceCandidates: identity?.candidates, description: local ? `${new Set(items.map(item => canonicalPaths.get(item.id))).size} installed skills grouped in Relay.` : grouping === 'managed' ? 'Skills provided and managed by Codex.' : items.find(item => item.scope === 'plugin')?.description || items[0].description, source, installations: items, skillCount: new Set(items.filter(item => basename(item.path) === 'SKILL.md').map(item => identities.get(item.id)?.memberKey || (item.source ? `source:${item.source.repository.toLowerCase()}#${item.source.subpath}` : canonicalPaths.get(item.id)))).size, collectionIds: metadata.collections.filter(c => c.packageIds.includes(id)).map(c => c.id), updateState };
    }).map(pack => ({ ...pack, organization: organizePackage(pack) })).sort((a, b) => a.name.localeCompare(b.name));
    lastSnapshot = { recentChanges: recentChanges(selectedProjectId), recovery: [...recovery], skillUpdateCheck: skillUpdateChecks.get(id), publicSourceLookup: metadata.publicSourceLookup, descriptions: descriptions.status(metadata.descriptions!.provider), codexAccountInventory, automaticUpdates: policyView(), agents: result.agents.map(agent => ({ ...agent, update: env.agentUpdater?.status()[agent.id], updateJob: agentUpdateJobs.get(agent.id) })), marketplaces: result.marketplaces, packages, projects: metadata.projects, collections: metadata.collections, selectedProjectId, scannedAt: new Date().toISOString(), warnings: result.warnings };
    await save();
    await cachePersonalSnapshot(lastSnapshot);
    if (discover && env.onLibraryChanged) startDiscovery(inventory, knownSources);
    return lastSnapshot;
  }
  async function refreshNative(): Promise<Snapshot> {
    const selected = selectedProjectId;
    let view = { selectedProjectId, inventory, inventorySources, lastSnapshot };
    const items = new Map<string, Installation>(); const known = new Map<string, SkillSource>();
    try {
      for (const id of [null, ...metadata.projects.map(item => item.id)]) {
        await scan(id, false);
        for (const item of inventory) items.set(item.id, item);
        for (const [id, source] of inventorySources) known.set(id, source);
        if (id === selected) view = { selectedProjectId, inventory, inventorySources, lastSnapshot };
      }
      if (env.onLibraryChanged) startDiscovery([...items.values()], known);
      return view.lastSnapshot!;
    } finally {
      ({ selectedProjectId, inventory, inventorySources, lastSnapshot } = view);
    }
  }
  async function sharedTarget(item: Installation): Promise<boolean> {
    const target = dirname(item.path);
    const stat = await lstat(target);
    if (stat.isSymbolicLink()) return false;
    const canonical = await realpath(target);
    for (const other of inventory) {
      if (other.id !== item.id && await realpath(dirname(other.path)).catch(() => '') === canonical) return true;
    }
    const roots = [...skillRoots('codex', true), ...skillRoots('claude', true)];
    for (const root of roots) for (const name of await readdir(root).catch(() => [] as string[])) {
      const other = join(root, name);
      if (other !== target && await realpath(other).catch(() => '') === canonical) return true;
    }
    return false;
  }
  const addPlan = (plan: Omit<PrivatePlan, 'view'> & { view: Omit<ReviewPlan, 'id'> }): ReviewPlan => {
    const targetScope = plan.change
      ? (plan.change.settingScope === 'project-local' ? projectScope(plan.change.projectPath) : 'Personal settings')
      : plan.installation ? installationScope(plan.installation, project(selectedProjectId)?.name) : undefined;
    const view = { targetScope, ...plan.view, id: randomUUID() };
    if (plans.size >= 100) throw new Error('Too many pending plans. Restart Relay to discard unused plans.');
    plans.set(view.id, { contextProject: transientProject, ...plan, projectId: plan.projectId === undefined ? selectedProjectId : plan.projectId, view });
    return view;
  };
  async function discardPlan(id: string): Promise<void> {
    z.uuid().parse(id);
    const plan = plans.get(id);
    if (!plan) return;
    await plan.source?.cleanup();
    await plan.nativePlugin?.cleanup();
    plans.delete(id);
  }
  async function configureSourceLookup(enabled: boolean): Promise<Snapshot> {
    const previous = metadata.publicSourceLookup;
    metadata.publicSourceLookup = z.boolean().parse(enabled);
    try { await save(); } catch (error) { metadata.publicSourceLookup = previous; throw error; }
    if (!enabled) { queuedDiscovery = undefined; await discovery; }
    return scan(selectedProjectId, enabled);
  }
  async function configureDescriptions(input: ConfigureDescriptionsRequest): Promise<Snapshot> {
    const next = z.object({ provider: z.enum(['off', 'codex', 'claude']), retry: z.boolean().optional() }).strict().parse(input);
    const previous = metadata.descriptions;
    metadata.descriptions = { provider: next.provider };
    try { await save(); } catch (error) { metadata.descriptions = previous; throw error; }
    await descriptions.configure(next.provider, next.retry);
    const snapshot = await refreshNative();
    return { ...snapshot, descriptions: descriptions.status(next.provider) };
  }
  function withCliStatus(agent: AgentStatus, update: AgentUpdate | undefined): AgentStatus {
    if (!update) return agent;
    const verified = Boolean(update.currentVersion) && !update.needsRepair;
    return { ...agent, update, version: verified ? update.currentVersion : undefined, available: verified && agent.available, error: verified ? (!agent.available && agent.update && (!agent.update.currentVersion || agent.update.needsRepair) ? 'Refresh the library to confirm the agent connection.' : agent.error) : update.disabledReason || (update.needsRepair ? 'Native CLI needs repair.' : 'CLI version could not be verified.') };
  }
  async function refreshAfterAgentUpdate(agent: Installation['agent'], fallback: Snapshot): Promise<Snapshot> {
    try { return await scan(selectedProjectId, false); }
    catch {
      const previous = lastSnapshot || fallback;
      lastSnapshot = withUpdateJobs({ ...previous, agents: previous.agents.map(item => item.id === agent ? withCliStatus(item, env.agentUpdater!.status()[agent]) : item), warnings: [...new Set([...previous.warnings, 'CLI update finished; library refresh failed. Refresh to inspect the actual state.'])] });
      return lastSnapshot;
    }
  }
  async function checkAgentUpdates(force = false): Promise<Snapshot> {
    if (updatingAgent()) return withUpdateJobs(lastSnapshot || await scan(selectedProjectId, false));
    const updates = await env.agentUpdater?.check(force);
    const snapshot = lastSnapshot || await scan(selectedProjectId, false);
    lastSnapshot = { ...snapshot, agents: snapshot.agents.map(agent => withCliStatus(agent, updates?.[agent.id])) };
    return lastSnapshot;
  }
  async function previewAgentUpdate(agent: Installation['agent']): Promise<ReviewPlan> {
    assertNoAgentUpdate();
    if (!env.agentUpdater) throw new Error('Native CLI updates are not available in this environment.');
    const result = await env.agentUpdater.preview(agent);
    return addPlan({ agentUpdate: result.pin, view: result.view });
  }
  async function previewNativePlugin(input: Parameters<NativePluginInstaller['preview']>[0]): Promise<ReviewPlan> {
    const pin = await nativePlugins.preview(input);
    try { return addPlan({ nativePlugin: pin, view: pin.view }); }
    catch (error) { await pin.cleanup(); throw error; }
  }
  function accountPlan(pin: AccountPluginPin): ReviewPlan {
    const { items: _items, ...view } = pin.view;
    const label = typeof pin.review.interface?.displayName === 'string' ? pin.review.interface.displayName : pin.name;
    return addPlan({ accountPlugin: pin, projectId: selectedProjectId, view: { ...view, title: `${pin.action === 'install' ? 'Install' : 'Remove'} ${label}`, scopeLabel: 'Codex account · all projects', accountDetails: {
      ...accountPluginDisclosure(pin.review),
      pluginId: pin.pluginId, remotePluginId: pin.remotePluginId, version: pin.version,
      developer: typeof pin.review.interface?.developerName === 'string' ? pin.review.interface.developerName : undefined,
      skills: pin.review.skills.map(skill => skill.name), hooks: pin.review.hooks.map(hook => `${hook.eventName}: ${hook.key}`), apps: pin.review.apps.map(app => app.name),
      mcpServers: pin.review.mcpServers, scheduledTasks: pin.review.scheduledTasks.length,
      appTemplates: pin.review.appTemplates.map(item => typeof item.name === 'string' ? item.name : typeof item.displayName === 'string' ? item.displayName : 'App template'),
      undo: 'Undo uses Codex to reverse this account change. It stops if the plugin state or reviewed version changes. External connections and authorizations cannot be restored.',
    } } });
  }
  async function previewAccountPlugin(input: { pluginId: string }): Promise<ReviewPlan> {
    if (accountCache || lastSnapshot?.codexAccountInventory) { await scan(selectedProjectId, false); assertFreshAccountInventory(); }
    return accountPlan(await accountPlugins.previewInstall(input.pluginId));
  }
  async function previewInstall(input: { url: string; agent: Installation['agent']; scope: 'user' | 'project'; projectId?: string }): Promise<ReviewPlan> {
    const selected = input.scope === 'project' ? project(input.projectId) : undefined;
    if (input.scope === 'project' && !selected) throw new Error('Choose a project to install into.');
    if (input.agent === 'claude' && process.env.CLAUDE_CONFIG_DIR && !isAbsolute(process.env.CLAUDE_CONFIG_DIR)) throw new Error('CLAUDE_CONFIG_DIR must be absolute.');
    const root = skillRoot(input.agent, selected?.path);
    await assertSafeRoot(root, selected?.path || (input.agent === 'codex' ? env.home : nativeAgentRoot(env.home, 'claude')));
    const source = await (env.sourceFetcher || fetchReferenceSource)(input.url.trim(), join(dataDir, 'staging'));
    try {
      const { skills, pluginSource, nativeIds, skipped } = await inspectInstallSource(source.root, source.subpath, source.directSkill, input.agent, source.repository);
      const native = selected ? [] : nativeIds;
      if (!skills.length && !native.length) {
        if (pluginSource) throw new Error(nativeIds.length
          ? 'This plugin has no standalone skills. Choose Personal to review the complete plugin.'
          : 'No standalone skills found. Install the complete plugin through your agent’s marketplace.');
        throw new Error('No SKILL.md found at this GitHub location.');
      }
      const folderName = (skill: typeof skills[number]) => skill.path === source.root ? skill.name : basename(skill.path);
      if (skills.some(skill => !/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(folderName(skill)))) throw new Error('This source uses a skill folder name Relay cannot safely install.');
      // The usual macOS filesystem is case-insensitive. Never let two items
      // claim one destination, even when the checkout came from a case-sensitive disk.
      const key = (skill: typeof skills[number]) => folderName(skill).toLowerCase();
      const targets = new Map<string, number>();
      for (const skill of skills) targets.set(key(skill), (targets.get(key(skill)) || 0) + 1);
      const candidates = [];
      const items = [];
      for (const skill of skills) {
        const id = randomUUID();
        const target = join(root, folderName(skill));
        const duplicate = targets.get(key(skill))! > 1;
        const conflict = await fingerprint(target) !== 'absent';
        if (!conflict) candidates.push({ id, path: skill.path, subpath: skill.subpath, target, stagedHash: await fingerprint(skill.path) });
        items.push({ id, name: skill.name, description: skill.description, destination: target, conflict,
          ...(duplicate ? { duplicate: true } : {}), ...(duplicate || pluginSource ? { plugin: skill.plugin, subpath: skill.subpath } : {}) });
      }
      const summary = !items.length ? 'This source offers complete plugins only.'
        : pluginSource ? 'Only selected skill folders will be copied. Plugin hooks and MCP servers stay off.'
        : items.some(item => item.conflict) ? 'Existing files stay in place. Only skills with a free destination can be installed.' : 'Choose which skills to install.';
      return addPlan({ root, source, candidates, projectId: selected?.id ?? selectedProjectId, view: {
        kind: 'install', title: items.length ? 'Install skills' : 'Review plugins', summary, agent: input.agent,
        targetScope: selected ? projectScope(selected.path) : 'Personal', scopeLabel: root,
        ...(pluginSource || skipped.length ? { pluginSource: { repository: source.repository, nativeIds: native, skipped } } : {}),
        warnings: items.length ? ['Review the source before installing. Skill files may instruct the agent to run bundled commands.'] : [],
        items, revision: source.revision, canApply: items.some(item => !item.conflict),
      } });
    } catch (error) { await source.cleanup(); throw error; }
  }
  async function verifyExternalSource(item: Installation, target: string): Promise<SkillSource> {
    const source = item.adoptableSource;
    if (!source) throw new Error('The GitHub source is unknown. Relay cannot safely update this skill.');
    if (await lstat(join(target, '.git')).catch(() => undefined)) throw new Error('This skill is a Git checkout root. Update it with Git to preserve the repository.');
    const nativeTree = await gitTreeHash(target, true);
    if (source.treeHash) {
      if (nativeTree !== source.treeHash) throw new Error('The installed files differ from the verified payload. Local changes were preserved.');
    } else if (source.revision) {
      const pinned = await (env.sourceFetcher || fetchReferenceSource)({ ...source, trackingRef: source.revision }, join(dataDir, 'staging'));
      try {
        const match = (await inspectInstallSource(pinned.root, pinned.subpath)).skills.find(skill => skill.subpath === source.subpath);
        if (!match || nativeTree !== await gitTreeHash(match.path)) throw new Error('The installed files differ from the Git origin revision. Local changes were preserved.');
      } finally { await pinned.cleanup(); }
    } else if (!inventorySources.has(item.id)) throw new Error('The verified source is no longer available.');
    return source;
  }
  async function previewAction(input: ActionRequest, discover = true, scannedItem?: Installation, includeDiff = true, readOnly?: (source: SkillSource) => Promise<SourceResult>): Promise<ReviewPlan> {
    if (!scannedItem) await scan(input.projectId || selectedProjectId, discover);
    const item = scannedItem || inventory.find(item => item.id === input.installationId);
    if (!item) throw new Error('Installation not found. Refresh the library.');
    if (item.staleAt) throw new Error('The native inventory is stale. Refresh it before changing this installation.');
    if (item.pluginOrigin === 'account') {
      assertFreshAccountInventory();
      if (input.action !== 'remove' || item.scope !== 'plugin' || !item.pluginId || !item.remotePluginId) throw new Error('Account plugin skills and settings are managed by Codex. Choose the complete plugin installation to remove it.');
      return accountPlan(await accountPlugins.previewRemove(item.pluginId));
    }
    if (input.action === 'remove' && item.agent === 'codex' && item.scope === 'plugin' && item.pluginId) {
      const pin = await nativePlugins.previewRemove(item.pluginId);
      try { return addPlan({ installation: item, nativePlugin: pin, view: pin.view }); }
      catch (error) { await pin.cleanup(); throw error; }
    }
    if (input.action === 'mode') {
      if (!input.mode) throw new Error('Choose a mode.');
      const settingScope = input.settingScope || 'user';
      const selected = settingScope === 'project-local' ? project(input.projectId) : undefined;
      if (settingScope === 'project-local' && !selected) throw new Error('Choose a project first.');
      if (item.agent === 'claude' && settingScope === 'project-local' && await isWorktree(selected!.path)) throw new Error('Claude settings in a Git worktree may resolve to the main checkout. Open the main checkout to change this mode safely.');
      const change: ModeChange = { installation: item, mode: input.mode, settingScope, projectPath: selected?.path };
      const target = env.agents.modeTarget(change);
      if (!target.path) throw new Error(target.warnings.join(' ') || 'This agent configuration is read-only.');
      const root = settingScope === 'project-local' ? selected!.path : nativeAgentRoot(env.home, item.agent);
      await assertSafeRoot(target.path, root);
      const expected = await fingerprint(target.path);
      const warnings = [...target.warnings];
      if (settingScope === 'project-local' && expected === 'absent') warnings.push('This creates .claude/settings.local.json. Check your repository ignores before committing it.');
      const supports = item.agent === 'codex' || item.pluginId ? input.mode === 'on' || input.mode === 'off' : true;
      return addPlan({ installation: item, change, settingsPath: target.path, expected, root, view: { kind: 'mode', title: `${input.mode === 'off' ? 'Disable' : 'Set mode for'} ${item.name}`, summary: `Set ${item.name} to ${input.mode}.`, scopeLabel: `${target.scopeLabel}: ${target.path}`, agent: item.agent, warnings, canApply: supports && item.scope !== 'managed' } });
    }
    const root = allowedRoot(item);
    const target = dirname(item.path);
    await assertSafeRoot(dirname(target), root);
    if (await sharedTarget(item)) throw new Error('Another installed skill points to this same directory. Relay blocks replacement/removal to protect that shared installation.');
    const expected = await fingerprint(target);
    if (expected === 'absent') throw new Error('Skill directory no longer exists.');
    if (input.action === 'remove') return addPlan({ installation: item, expected, root, view: { kind: 'remove', title: `Remove ${item.name}`, summary: 'Only this copy will be removed. You can undo this change in Updates.', agent: item.agent, scopeLabel: target, warnings: [], canApply: true } });
    const targetInfo = await lstat(target);
    if (targetInfo.isSymbolicLink()) throw new Error('This installation is a symlink. Update its original installation instead.');
    if (input.sourceUrl && input.action !== 'adopt') throw new Error('Use the source link when reviewing adoption.');
    if (input.action === 'adopt') {
      if (metadata.records[item.path]) throw new Error('This installation already has a recorded source.');
      let verified: SkillSource;
      if (input.sourceUrl) {
        if (await lstat(join(target, '.git')).catch(() => undefined)) throw new Error('Use Git to manage this checkout.');
        const treeHash = await gitTreeHash(target, true);
        const pinned = await (env.sourceFetcher || fetchReferenceSource)(input.sourceUrl, stagingPath);
        try {
          const matches = [];
          for (const skill of (await inspectInstallSource(pinned.root, pinned.subpath, pinned.directSkill)).skills) {
            if (await gitTreeHash(skill.path, true) === treeHash) matches.push(skill);
          }
          if (matches.length !== 1) throw new Error('This link does not uniquely match the installed files. Link to the exact skill folder and installed revision.');
          verified = {
            repository: pinned.repository, subpath: matches[0].subpath, treeHash,
            trackingRef: pinned.trackingRef && !/^[a-f0-9]{40}$/i.test(pinned.trackingRef) ? pinned.trackingRef : undefined,
          };
        } finally { await pinned.cleanup(); }
      } else verified = await verifyExternalSource(item, target);
      const source = await (env.sourceFetcher || fetchReferenceSource)(verified, stagingPath);
      try {
        const next = (await inspectInstallSource(source.root, source.subpath)).skills.find(skill => skill.subpath === verified.subpath);
        if (!next) throw new Error('The source no longer contains this skill.');
        const changes = await snapshotDiff(target, next.path);
        const changed = await gitTreeHash(next.path) !== await gitTreeHash(target);
        const adoption: RecordInfo = { source: { repository: source.repository, subpath: next.subpath, revision: source.revision, trackingRef: source.trackingRef }, baseline: expected, skillHash: createHash('sha256').update(await readFile(item.path)).digest('hex'), state: changed ? 'available' : 'current' };
        return addPlan({ installation: item, expected, root, source, adoption, explicitSource: Boolean(input.sourceUrl), view: { kind: 'adopt', title: `Manage ${item.name}`, summary: 'Record this verified source for updates. Installed files stay in place.', agent: item.agent, scopeLabel: target, warnings: [`Verified source: ${verified.repository}`, ...(changed ? ['An upstream update is available after recording the source.'] : [])], changes, revision: source.revision, canApply: true } });
      } catch (error) { await source.cleanup(); throw error; }
    }
    const info = metadata.records[item.path];
    const verified = info?.source || await verifyExternalSource(item, target);
    const source = readOnly ? await readOnly(verified) : await (env.sourceFetcher || fetchReferenceSource)(verified, stagingPath);
    try {
      const { skills } = await inspectInstallSource(source.root, source.subpath);
      const next = skills.find(skill => skill.subpath === verified.subpath);
      if (!next) throw new Error('The source no longer contains this skill.');
      // Keep the installed directory's access boundary when replacing its contents.
      if (!readOnly) await chmod(next.path, targetInfo.mode & 0o777);
      const nextHash = readOnly ? '' : await fingerprint(next.path);
      const samePayload = await gitTreeHash(target) === await gitTreeHash(next.path);
      const localModified = Boolean(info && (info.baseline ? expected !== info.baseline : !samePayload));
      if (info) {
        if (samePayload && !localModified) { info.baseline = expected; info.state = 'current'; info.source.revision = source.revision; }
        else if (!localModified) info.state = 'available';
        await save();
      }
      return addPlan({ installation: item, expected, root, source, candidates: [{ id: 'update', path: next.path, target, subpath: next.subpath, stagedHash: nextHash }], view: { kind: 'update', title: `Update ${item.name}`, summary: localModified ? 'Local files differ from the recorded installation, or no reliable baseline is available. Replacement is blocked.' : samePayload ? 'This skill matches the current source.' : 'Review changes to the skill and its bundled files.', agent: item.agent, scopeLabel: target, warnings: localModified ? ['Keep your local edits. Resolve them before applying an update.'] : info ? [] : [`Verified source: ${verified.repository}. Applying this update records the source for future checks.`], changes: includeDiff ? await snapshotDiff(target, next.path) : undefined, revision: source.revision, localModified, canApply: !localModified && !samePayload } });
    } catch (error) { await source.cleanup(); throw error; }
  }
  async function refreshAfterChange(discover: boolean): Promise<Snapshot> {
    try { return await scan(selectedProjectId, discover); }
    catch {
      const previous = lastSnapshot?.selectedProjectId === selectedProjectId ? lastSnapshot : await initialSnapshot();
      const warning = 'Library refresh failed. Refresh to see the saved changes.';
      return { ...previous, cached: true, selectedProjectId, automaticUpdates: policyView(), recentChanges: recentChanges(selectedProjectId),
        warnings: [...new Set([...previous.warnings, warning])] };
    }
  }
  async function applyPlan(id: string, itemIds?: string[], discover = true, background = false): Promise<OperationResult> {
    if (disposed) throw new Error('Relay is closing.');
    assertNoAgentUpdate();
    const plan = plans.get(id);
    if (background && !plan?.agentUpdate) throw new Error('Only reviewed CLI updates can run in the background.');
    if (!plan || !plan.view.canApply) throw new Error('This plan is unavailable or cannot be applied.');
    if (plan.contextProject) transientProject = plan.contextProject;
    if (plan.accountPlugin) {
      if (itemIds?.length) throw new Error('Account plugins are installed as a complete package; do not select individual skills.');
      await scan(plan.projectId ?? selectedProjectId, false);
      assertFreshAccountInventory();
      const operation: Operation = { id: randomUUID(), kind: plan.view.kind, steps: [], complete: false, accountPlugin: { pin: plan.accountPlugin, status: 'intent' } };
      const path = join(dataDir, 'operations', operation.id, 'operation.json');
      await atomicJson(path, operation);
      // Consume before sending a remote mutation: an interrupted response must never resend it.
      plans.delete(id);
      let result: Awaited<ReturnType<AccountPluginService['apply']>>;
      try { result = await accountPlugins.apply(plan.accountPlugin); }
      catch (error) {
        operation.accountPlugin!.status = Boolean((error as { outcomeUnknown?: boolean })?.outcomeUnknown) ? 'unknown' : 'failed';
        await atomicJson(path, operation);
        throw new Error(`${error instanceof Error ? error.message : String(error)} This review was consumed. Refresh the library and create a new preview before trying again.`, { cause: error });
      }
      operation.accountPlugin!.after = result.after; operation.accountPlugin!.status = 'confirmed'; operation.complete = true;
      await atomicJson(path, operation);
      const snapshot = await scan(selectedProjectId, false).catch(() => ({ ...lastSnapshot!, warnings: [...lastSnapshot!.warnings, 'Account change succeeded, but the library refresh failed. Refresh to inspect the current state.'] }));
      const auth = result.appsNeedingAuth.length ? ` Connect ${result.appsNeedingAuth.join(', ')} in Codex to finish setup.` : '';
      return { snapshot, message: `Account plugin ${plan.accountPlugin.action === 'install' ? 'installed' : 'removed'}.${auth}`, undoId: operation.id };
    }
    if (plan.agentUpdate) {
      if (!lastSnapshot) await scan(selectedProjectId, false);
      if (disposed) throw new Error('Relay is closing.');
      // Consume before starting: an interrupted native updater must never be retried blindly.
      plans.delete(id);
      if (background) {
        const agent = plan.view.agent;
        const job: AgentUpdateJob = { id: randomUUID(), status: 'running', startedAt: new Date().toISOString(), targetVersion: plan.agentUpdate.latestVersion };
        agentUpdateJobs.set(agent, job);
        lastSnapshot = withUpdateJobs(lastSnapshot!);
        const startedSnapshot = structuredClone(lastSnapshot);
        const task = Promise.resolve().then(async () => {
          try {
            job.message = await env.agentUpdater!.apply(plan.agentUpdate!);
            job.status = env.agentUpdater!.status()[agent]?.currentVersion === job.targetVersion ? 'completed' : 'failed';
          } catch (error) { job.status = 'failed'; job.message = error instanceof Error ? error.message : String(error); }
          job.finishedAt = new Date().toISOString();
          await serial(() => refreshAfterAgentUpdate(agent, startedSnapshot));
          env.onLibraryChanged?.();
        }).finally(() => agentUpdateTasks.delete(task));
        agentUpdateTasks.add(task);
        env.onLibraryChanged?.();
        return { snapshot: structuredClone(lastSnapshot), message: `${agent === 'codex' ? 'Codex' : 'Claude Code'} is updating in the background.` };
      }
      const previous = lastSnapshot!;
      let message: string;
      try { message = await env.agentUpdater!.apply(plan.agentUpdate); }
      catch (error) { await refreshAfterAgentUpdate(plan.view.agent, previous); throw error; }
      const snapshot = await refreshAfterAgentUpdate(plan.view.agent, previous);
      return { snapshot, message };
    }
    if (plan.contextProject) transientProject = plan.contextProject;
    await scan(plan.projectId ?? null, discover);
    if (inventory.some(item => item.staleAt && (item.id === plan.installation?.id || item.pluginId === plan.nativePlugin?.pluginId))) throw new Error('Codex account inventory is stale. Refresh it before applying this plan.');
    const externalReview = plan.adoption || (plan.view.kind === 'update' && plan.installation?.adoptableSource && !plan.installation.source);
    const externalItem = externalReview && inventory.find(item => item.id === plan.installation!.id && item.path === plan.installation!.path);
    if (externalReview && (!externalItem || metadata.records[externalItem.path] ||
      (!plan.explicitSource && (!externalItem.adoptableSource || !isDeepStrictEqual(externalItem.adoptableSource, plan.installation!.adoptableSource))))) {
      throw new Error('The verified source changed after review. Create a new plan.');
    }
    if (plan.adoption && externalItem) {
      const item = externalItem;
      if (allowedRoot(item) !== plan.root || await sharedTarget(item)) throw new Error('The installation changed after review. Create a new plan.');
      await assertSafeRoot(dirname(item.path), plan.root!);
      if (await fingerprint(dirname(item.path)) !== plan.expected) throw new Error('Files changed after review. Create a new plan.');
      const operation: Operation = { id: randomUUID(), kind: 'adopt', steps: [], complete: false, adoption: { path: item.path, after: plan.adoption } };
      const journal = join(dataDir, 'operations', operation.id, 'operation.json');
      await atomicJson(journal, operation);
      metadata.records[item.path] = plan.adoption;
      try { await save(); } catch (error) { delete metadata.records[item.path]; throw error; }
      operation.complete = true; await atomicJson(journal, operation);
      rememberChange(operation);
      plans.delete(id); await plan.source?.cleanup().catch(() => undefined);
      return { snapshot: await refreshAfterChange(discover), message: 'Source recorded. Updates are available through Relay.', undoId: operation.id };
    }
    if (plan.view.pluginSource && !itemIds?.length) throw new Error('Select the exact skills to install from this plugin source.');
    const selectedCandidates = plan.view.kind === 'install' ? (plan.candidates || []).filter(candidate => (itemIds || plan.view.items!.filter(item => !item.conflict).map(item => item.id)).includes(candidate.id)) : plan.candidates || [];
    if (new Set(selectedCandidates.map(item => item.target.toLowerCase())).size !== selectedCandidates.length) {
      throw new Error('Select only one skill per destination.');
    }
    if (plan.view.kind === 'install' && (!selectedCandidates.length || itemIds?.some(id => !plan.view.items!.some(item => item.id === id && !item.conflict)))) throw new Error('Select at least one nonconflicting skill from this plan.');
    const operation: Operation = {
      id: randomUUID(), kind: plan.view.kind, steps: [], complete: false,
      standalone: !plan.nativePlugin && ['install', 'update', 'remove'].includes(plan.view.kind),
    };
    const operationDir = join(dataDir, 'operations', operation.id);
    await mkdir(operationDir, { recursive: true, mode: 0o700 });
    const journal = () => atomicJson(join(operationDir, 'operation.json'), operation);
    const addStep = async (target: string, root: string, expected: string, plannedAfter?: string) => {
      await assertSafeRoot(dirname(target), root);
      if (await fingerprint(target) !== expected) throw new Error('Files changed after review. Create a new plan.');
      const step: Step = { target, root, backup: join(operationDir, String(operation.steps.length)), before: expected, after: 'pending', plannedAfter, previousRecord: metadata.records[join(target, 'SKILL.md')] };
      operation.steps.push(step);
      if (plannedAfter && plannedAfter !== 'absent') step.temporary = join(root, '.relay-' + randomUUID());
      await journal();
      return step;
    };
    try {
      for (const candidate of selectedCandidates) {
        await assertSafeRoot(dirname(candidate.target), plan.root!);
        await assertSafeRoot(candidate.path, plan.source!.root);
        if (await fingerprint(candidate.path) !== candidate.stagedHash) throw new Error('The downloaded source changed after review. Create a new plan.');
        if (await fingerprint(candidate.target) !== (plan.view.kind === 'install' ? 'absent' : plan.expected!)) throw new Error('Files changed after review. Create a new plan.');
      }
      if (plan.nativePlugin) {
        for (const target of plan.nativePlugin.targets) {
          const step = await addStep(target.path, target.root, target.before);
          if (step.before !== 'absent') {
            await cp(step.target, step.backup, { recursive: true, dereference: false, preserveTimestamps: true });
            if (await fingerprint(step.backup) !== step.before) throw new Error('Native plugin files changed during backup. Create a new plan.');
          }
        }
        try {
          await nativePlugins.apply(plan.nativePlugin);
          if (plan.nativePlugin.view.agent === 'codex') {
            const configStep = operation.steps.find(step => step.target.endsWith('/config.toml'))!;
            const before = configStep.before === 'absent' ? '' : await readFile(configStep.backup, 'utf8');
            const after = await readFile(configStep.target, 'utf8');
            const unrelated = (contents: string) => {
              const value = parseToml(contents) as Record<string, unknown>;
              for (const [table, key] of [['plugins', plan.nativePlugin!.pluginId], ...(plan.nativePlugin!.registration ? [['marketplaces', plan.nativePlugin!.pluginId.split('@')[1]]] : [])]) {
                const entries = value[table];
                if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
                  delete (entries as Record<string, unknown>)[key];
                  if (!Object.keys(entries).length) delete value[table];
                }
              }
              return value;
            };
            // Conservatively include hash text inside strings so comment edits cannot be lost by undo.
            if (!isDeepStrictEqual(unrelated(before), unrelated(after)) || !isDeepStrictEqual(before.match(/#.*$/gm) || [], after.match(/#.*$/gm) || [])) throw new Error('Unrelated Codex configuration changed during the native plugin operation.');
          }
        }
        finally {
          const writes = plan.nativePlugin.writes;
          for (const step of operation.steps) {
            step.after = await fingerprint(step.target);
            if (writes && step.after !== (writes.get(step.target) ?? step.before)) step.preserve = true;
          }
          await journal();
          if (operation.steps.some(step => step.preserve)) throw new Error('Native plugin files changed during installation.');
        }
      } else if (plan.change && plan.settingsPath) {
        await assertSafeRoot(plan.settingsPath, plan.root!);
        const step = await addStep(plan.settingsPath, plan.root!, plan.expected!);
        if (step.before !== 'absent') {
          await cp(step.target, step.backup, { dereference: false });
          if (await fingerprint(step.backup) !== step.before) throw new Error('Configuration changed during backup. Create a new plan.');
        }
        if (await fingerprint(step.target) !== step.before) throw new Error('Configuration changed after review. Create a new plan.');
        step.preserve = true; await journal();
        try { await env.agents.setMode(plan.change); }
        finally {
          step.after = await fingerprint(step.target);
          step.preserve = step.after !== step.before && !await ownsModeChange(step, plan.change);
          await journal();
        }
        if (step.preserve) throw new Error('Unrelated configuration changed during the setting operation.');
      } else if (plan.view.kind === 'remove') {
        if (await sharedTarget(plan.installation!)) throw new Error('A shared installation appeared after review. Refresh the library.');
        const step = await addStep(dirname(plan.installation!.path), plan.root!, plan.expected!, 'absent');
        await rename(step.target, step.backup);
        if (await fingerprint(step.backup) !== step.before) { await rename(step.backup, step.target); throw new Error('Files changed during removal. No change was kept.'); }
        step.after = 'absent';
        delete metadata.records[plan.installation!.path];
        await journal();
      } else {
        if (plan.installation && await sharedTarget(plan.installation)) throw new Error('A shared installation appeared after review. Refresh the library.');
        for (const candidate of selectedCandidates) {
          const step = await addStep(candidate.target, plan.root!, plan.view.kind === 'install' ? 'absent' : plan.expected!, candidate.stagedHash);
          await mkdir(dirname(step.target), { recursive: true });
          const temporary = step.temporary!;
          // Own this directory before attempting a copy. Partial copies and
          // failed renames must not leave a second skill in the live root.
          await mkdir(temporary, { mode: 0o700 });
          try {
            await cp(candidate.path, temporary, { recursive: true, dereference: false, preserveTimestamps: true, force: false });
            await chmod(temporary, (await lstat(candidate.path)).mode & 0o777);
            if (await fingerprint(temporary) !== candidate.stagedHash) throw new Error('Downloaded source changed during preparation. Create a new plan.');
            if (step.before !== 'absent') {
              await rename(step.target, step.backup);
              if (await fingerprint(step.backup) !== step.before) { await rename(step.backup, step.target); throw new Error('Files changed during replacement. No change was kept.'); }
            }
            if (await fingerprint(step.target) !== 'absent') throw new Error('Destination appeared after review. Installation stopped.');
            await rename(temporary, step.target);
          } catch (error) {
            await rm(temporary, { recursive: true, force: true });
            throw error;
          }
          step.after = candidate.stagedHash;
          if (await fingerprint(step.target) !== step.after) throw new Error('Installed files changed during the operation. The original backup has been preserved.');
          metadata.records[join(step.target, 'SKILL.md')] = { source: { repository: plan.source!.repository, subpath: candidate.subpath, revision: plan.source!.revision, trackingRef: plan.source!.trackingRef }, baseline: step.after, skillHash: createHash('sha256').update(await readFile(join(step.target, 'SKILL.md'))).digest('hex'), state: 'current' };
          await journal();
        }
      }
      await save();
      operation.complete = true;
      await journal();
      rememberChange(operation);
      plans.delete(id);
    } catch (error) {
      for (const step of [...operation.steps].reverse()) {
        if (step.preserve || (plan.nativePlugin && step.after === step.before)) continue;
        // A native CLI can merge concurrent config edits; a whole-file rollback cannot identify ours.
        if (plan.nativePlugin && step.target.endsWith('/config.toml') && await fingerprint(step.target) !== step.before) continue;
        const backupHash = await fingerprint(step.backup);
        if (step.after === 'pending' && step.before !== 'absent' && backupHash === step.before && await fingerprint(step.target) === 'absent') await rename(step.backup, step.target);
        if (step.after !== 'pending' && await fingerprint(step.target) === step.after) {
          if (step.after !== 'absent') await rm(step.target, { recursive: true, force: true });
          if (step.before !== 'absent' && await fingerprint(step.backup) !== 'absent') await rename(step.backup, step.target);
          if (step.previousRecord) metadata.records[join(step.target, 'SKILL.md')] = step.previousRecord;
          else delete metadata.records[join(step.target, 'SKILL.md')];
        }
      }
      await save();
    if (operation.steps.some(step => step.preserve)) throw new Error('Setting operation could not be safely confirmed. The current configuration and its original backup were preserved to protect concurrent edits. Refresh the library and create a new preview before trying again.', { cause: error });
      if (plan.nativePlugin && operation.steps.some(step => step.target.endsWith('/config.toml') && step.after !== step.before && step.after !== 'pending')) throw new Error('Native plugin operation failed. Changed Codex configuration was preserved to protect concurrent edits; its original backup is retained in the operation journal. Refresh before retrying.');
      throw error;
    }
    const message = plan.nativePlugin ? `Native plugin ${plan.nativePlugin.action === 'install' ? 'installed' : 'removed'}.` : plan.view.kind === 'remove' ? 'Installation removed.' : plan.view.kind === 'mode' || plan.view.kind === 'plugin' ? 'Setting applied.' : `${selectedCandidates.length} skill${selectedCandidates.length === 1 ? '' : 's'} ${plan.view.kind === 'update' ? 'updated' : 'installed'}.`;
    await plan.source?.cleanup().catch(() => undefined);
    await plan.nativePlugin?.cleanup().catch(() => undefined);
    const snapshot = await refreshAfterChange(discover);
    return { snapshot, message, undoId: operation.id };
  }
  async function undo(id: string): Promise<OperationResult> {
    assertNoAgentUpdate();
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid undo operation.');
    const path = join(dataDir, 'operations', id, 'operation.json');
    const operation = await readJson(path) as Operation | undefined;
    if (!operation?.complete || operation.undone || operation.id !== id) throw new Error('This operation cannot be undone.');
    if (operation.adoption) {
      const { path: skillPath, before, after } = operation.adoption;
      // A check may update availability and the commit of an identical payload.
      // Neither changes the adopted source, its tracking branch or baseline.
      const current = metadata.records[skillPath];
      // Compare only durable identity. Optional keys absent from the journal
      // (notably a default branch) can still exist as undefined in memory.
      const identity = (record: RecordInfo) => ({
        ...record, state: undefined,
        source: { ...record.source, revision: undefined, trackingRef: record.source.trackingRef, treeHash: record.source.treeHash },
      });
      if (!current || !isDeepStrictEqual(identity(current), identity(after))) throw new Error('Source metadata changed since adoption. Undo is blocked.');
      if (before) metadata.records[skillPath] = before; else delete metadata.records[skillPath];
      try { await save(); } catch (error) { metadata.records[skillPath] = current; throw error; }
      operation.undone = true; await atomicJson(path, operation);
      history.delete(id);
      return { snapshot: await refreshAfterChange(false), message: 'Source adoption undone. Installed files were preserved.' };
    }
    if (operation.steps.some(step => step.preserve)) throw new Error('Undo is blocked because this configuration contains changes Relay does not own. The current file and backup were preserved.');
    if (operation.accountPlugin) {
      await scan(selectedProjectId, false);
      assertFreshAccountInventory();
      const record = operation.accountPlugin;
      if (record.status !== 'confirmed' || !Object.hasOwn(record, 'after') || operation.steps.length || record.undoStatus === 'intent' || record.undoStatus === 'unknown') throw new Error('Account undo could not be confirmed. Refresh the native account state before recovery; do not retry this mutation.');
      validateAccountPluginUndo({ pin: record.pin, after: record.after });
      record.undoStatus = 'intent'; await atomicJson(path, operation);
      try { await accountPlugins.undo({ pin: record.pin, after: record.after! }); }
      catch (error) {
        record.undoStatus = Boolean((error as { outcomeUnknown?: boolean })?.outcomeUnknown) ? 'unknown' : 'failed';
        await atomicJson(path, operation); throw error;
      }
      record.undoStatus = 'confirmed'; operation.undone = true; await atomicJson(path, operation);
      const snapshot = await scan(selectedProjectId, false).catch(() => ({ ...lastSnapshot!, warnings: [...lastSnapshot!.warnings, 'Account state was restored, but the library refresh failed. Refresh to inspect the current state.'] }));
      return { snapshot, message: 'Previous account installation state restored.' };
    }
    for (const step of operation.steps.filter(step => !step.restored)) {
      await assertSafeRoot(dirname(step.target), step.root);
      if (await fingerprint(step.target) !== step.after) throw new Error('Files changed since this operation. Undo is blocked to protect those changes.');
      if (step.before !== 'absent' && await fingerprint(step.backup) !== step.before) throw new Error('The backup changed. Undo is blocked.');
    }
    if (operation.standalone) {
      operation.undoPending = true;
      await atomicJson(path, operation);
    }
    for (const step of [...operation.steps].reverse().filter(step => !step.restored)) {
      await assertSafeRoot(dirname(step.target), step.root);
      if (await fingerprint(step.target) !== step.after) throw new Error('Files changed during undo. Remaining changes were kept.');
      if (step.before !== 'absent' && await fingerprint(step.backup) !== step.before) throw new Error('Backup changed during undo.');
      if (step.after !== 'absent') await rename(step.target, `${step.backup}.undone`);
      if (step.before !== 'absent') {
        try { await rename(step.backup, step.target); }
        catch (error) {
          if (step.after !== 'absent' && await fingerprint(step.target) === 'absent') await rename(`${step.backup}.undone`, step.target);
          throw error;
        }
      }
      if (step.previousRecord) metadata.records[join(step.target, 'SKILL.md')] = step.previousRecord;
      else delete metadata.records[join(step.target, 'SKILL.md')];
      step.restored = true;
      await atomicJson(path, operation);
      await save();
    }
    for (const result of policy.lastRun?.results || []) if (result.undoId === id) delete result.undoId;
    operation.undone = true;
    delete operation.undoPending;
    await atomicJson(path, operation);
    await save();
    history.delete(id);
    return { snapshot: await refreshAfterChange(false), message: 'Previous state restored.' };
  }
  async function addProject(path: string, discover = true) {
    const canonical = await realpath(path);
    if (!(await lstat(canonical)).isDirectory()) throw new Error('Choose a project directory.');
    const root = await projectRoot(canonical);
    let item = metadata.projects.find(p => p.path === root);
    if (!item) { item = { id: randomUUID(), name: basename(root), path: root }; metadata.projects.push(item); }
    return scan(item.id, discover);
  }
  async function createCollection(name: string) {
    const clean = name.trim();
    if (!clean || clean.length > 60) throw new Error('Use a collection name with 1–60 characters.');
    metadata.collections.push({ id: randomUUID(), name: clean, packageIds: [] });
    return scan();
  }
  async function assignCollection(id: string, collectionId: string | null) {
    if (!lastSnapshot?.packages.some(p => p.id === id)) throw new Error('Package is no longer available.');
    if (collectionId && !metadata.collections.some(c => c.id === collectionId)) throw new Error('Collection is no longer available.');
    for (const c of metadata.collections) c.packageIds = c.packageIds.filter(value => value !== id);
    if (collectionId) metadata.collections.find(c => c.id === collectionId)!.packageIds.push(id);
    return scan();
  }
  async function checkUpdates(rescan = true) {
    if (rescan) await scan();
    const standalone = inventory.filter(item => !item.readOnlyReason && !item.staleAt && !item.pluginId && ['user', 'project'].includes(item.scope));
    const pending = standalone.filter(item => sourceFor(item) || item.adoptableSource);
    const result = { checked: 0, unverified: standalone.length - pending.length, failures: [] as string[] };
    const revisions = new Map<string, Promise<string>>();
    const sources = checkSources(stagingPath, pending.map(item => sourceFor(item)?.source || item.adoptableSource!), env.sourceFetcher);
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
      while (pending.length) {
        const item = pending.shift()!;
        try {
          const record = sourceFor(item);
          const source = record?.source || item.adoptableSource!;
          if (!env.sourceFetcher) {
            const key = JSON.stringify([source.repository.toLowerCase(), source.trackingRef]);
            let revision = revisions.get(key);
            if (!revision) { revision = resolveSourceRevision(source); revisions.set(key, revision); }
            if (await revision === record?.source.revision && item.updateState === 'current' && record.baseline) {
              result.checked++;
              continue;
            }
          }
          const plan = await previewAction({ installationId: item.id, action: 'update' }, false, item, false, sources.read);
          if (!record && item.adoptableSource) externalUpdateChecks.set(item.path, { source: item.adoptableSource, fingerprint: plans.get(plan.id)!.expected!, state: plan.canApply ? 'available' : 'current' });
          await discardPlan(plan.id);
          result.checked++;
        } catch (error) {
          externalUpdateChecks.delete(item.path);
          result.failures.push(`${item.name}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    })).finally(sources.dispose);
    skillUpdateChecks.set(selectedProjectId, result);
    return scan(undefined, false);
  }
  async function configureUpdates(input: ConfigureUpdatesRequest): Promise<Snapshot> {
    const { mode, installationId, projectId } = z.object({ mode: z.enum(['off', 'check', 'auto', 'inherit']), installationId: z.string().min(1).max(128).optional(), projectId: z.string().min(1).max(128).optional() }).strict().parse(input);
    if (!installationId && mode === 'inherit') throw new Error('inherit requires an installationId.');
    if (installationId) {
      await scan(projectId || selectedProjectId, false);
      if (!inventory.some(item => item.id === installationId)) throw new Error('Installation not found in this context. Refresh the library.');
      if (policy.overrides[installationId] === (mode === 'inherit' ? undefined : mode)) return scan(selectedProjectId, false);
      if (mode === 'inherit') delete policy.overrides[installationId];
      else policy.overrides[installationId] = mode;
      delete metadata.updateCheckedAt![installationId];
    } else {
      if (policy.mode === mode) return scan(selectedProjectId, false);
      policy.mode = mode as AutomaticUpdatesPolicy['mode'];
      metadata.updateCheckedAt = {};
    }
    delete metadata.updateAttemptAt;
    await save();
    return scan(selectedProjectId, false);
  }
  async function runAutomaticUpdates(force = false): Promise<Snapshot> {
    if (disposed) throw new Error('Relay is closing.');
    if (updatingAgent()) return withUpdateJobs(lastSnapshot || await scan(selectedProjectId, false));
    const enabled = policy.mode !== 'off' || Object.values(policy.overrides).some(mode => mode !== 'off');
    // A disabled scheduler does not scan, fetch, write metadata or notify the renderer.
    if (!enabled || (!force && metadata.updateAttemptAt && now() - Date.parse(metadata.updateAttemptAt) < day)) return lastSnapshot ? { ...lastSnapshot, automaticUpdates: policyView() } : scan(selectedProjectId, false);
    const previous = { selectedProjectId, inventory, inventorySources, lastSnapshot, transientProject };
    let completed = false;
    const results: AutomaticUpdateResult[] = [];
    const seen = new Set<string>();
    const at = new Date(now()).toISOString();
    metadata.updateAttemptAt = at;
    await save();
    try {
      for (const contextId of [null, ...metadata.projects.map(project => project.id)]) {
        if (disposed) break;
        try { await scan(contextId, false); }
        catch (error) {
          results.push({ installationId: `context:${contextId || 'personal'}`, name: contextId ? project(contextId)!.name : 'Personal', status: 'error', message: error instanceof Error ? error.message : String(error) });
          continue;
        }
        const sources = checkSources(stagingPath, inventory.flatMap(item => sourceFor(item)?.source || []), env.sourceFetcher);
        try {
          for (const item of [...inventory]) {
            const mode = policy.overrides[item.id] || policy.mode;
            if (disposed || seen.has(item.id) || mode === 'off') continue;
            seen.add(item.id);
            if (!force && metadata.updateCheckedAt![item.id] && now() - Date.parse(metadata.updateCheckedAt![item.id]) < day) continue;
            metadata.updateCheckedAt![item.id] = at;
            await save();
            const result: AutomaticUpdateResult = { installationId: item.id, name: item.name, status: 'blocked' };
            let plan: ReviewPlan | undefined;
            try {
              // Identity/display matches never establish replacement authority or a baseline.
              const root = allowedRoot(item);
              await assertSafeRoot(root, root);
              if (await sharedTarget(item)) throw new Error('A shared installation cannot be replaced.');
              if ((await lstat(dirname(item.path))).isSymbolicLink()) throw new Error('This installation is a symlink. Update its original installation instead.');
              const info = sourceFor(item);
              if (!info?.source || !info.baseline) throw new Error('No tracked source and reliable installation baseline. Record a verified source before enabling automatic updates.');
              if (await fingerprint(dirname(item.path)) !== info.baseline) throw new Error('Local files differ from the installation baseline. Replacement is blocked.');
              result.status = 'error';
              // Internal calls keep the shared queue free of nested serial wrappers.
              selectedProjectId = contextId;
              plan = await previewAction({ installationId: item.id, action: 'update', projectId: contextId || undefined }, false, item, false, mode === 'check' ? sources.read : undefined);
              if (plan.localModified) { result.status = 'blocked'; result.message = plan.summary; }
              else if (!plan.canApply) { result.status = 'current'; result.message = plan.summary; }
              else if (mode === 'check') { result.status = 'available'; result.message = 'Update available; check mode leaves files unchanged.'; }
              else if (!disposed) {
                const applied = await applyPlan(plan.id, undefined, false);
                result.status = 'updated'; result.message = applied.message; result.undoId = applied.undoId;
              }
            } catch (error) { result.message = error instanceof Error ? error.message : String(error); }
            finally { if (plan && plans.has(plan.id)) { await plans.get(plan.id)?.source?.cleanup().catch(() => undefined); plans.delete(plan.id); } }
            results.push(result);
          }
        } finally { await sources.dispose(); }
      }
      if (results.length) policy.lastRun = { at, results };
      await save();
      const snapshot = await scan(previous.selectedProjectId, false);
      completed = true;
      if (results.length && !disposed) env.onLibraryChanged?.();
      return snapshot;
    } finally {
      if (!completed) ({ selectedProjectId, inventory, inventorySources, lastSnapshot } = previous);
    }
  }
  let scheduled: Promise<Snapshot> | undefined;
  const tick = () => {
    if (disposed || scheduled || (policy.mode === 'off' && Object.values(policy.overrides).every(mode => mode === 'off'))) return;
    scheduled = serial(() => runAutomaticUpdates()).catch(() => lastSnapshot!).finally(() => { scheduled = undefined; });
  };
  await recoverInterruptedOperations();
  const updateTimer = setInterval(tick, env.updatePollMs ?? 60_000);
  updateTimer.unref();
  // All transports share one mutation queue, while agent calls keep their own project view.
  async function agentCall(request: unknown): Promise<unknown> {
    const { tool, input } = parseToolRequest(request);
    if (tool === 'status_ping') return { ready: !disposed };
    const args = input as Record<string, any>;
    const previous = { selectedProjectId, inventory, inventorySources, lastSnapshot, transientProject };
    try {
      const nativeCall = tool === 'sources_configure' || tool === 'descriptions_configure' || tool === 'plugin_install_preview' || tool === 'account_plugin_install_preview' || tool === 'plan_discard' || tool === 'agent_updates_check' || tool === 'agent_update_preview' || (tool === 'plan_apply' && (plans.get(args.planId)?.view.kind === 'agent-update' || !!plans.get(args.planId)?.accountPlugin));
      if (nativeCall) { /* Native CLI operations preserve the current library context. */ }
      else if (args.projectPath) {
        const canonical = await realpath(args.projectPath);
        if (!(await lstat(canonical)).isDirectory()) throw new Error('Choose a project directory.');
        const root = await projectRoot(canonical);
        transientProject = metadata.projects.find(item => item.path === root) || { id: packageId(`context:${root}`), name: basename(root), path: root };
        await scan(transientProject.id, !tool.startsWith('updates_') && tool !== 'sources_check');
      } else await scan(null, !tool.startsWith('updates_') && tool !== 'sources_check');
      switch (tool) {
        case 'sources_configure': return await configureSourceLookup(args.enabled);
        case 'descriptions_configure': return await configureDescriptions(args as ConfigureDescriptionsRequest);
        case 'library_list': return lastSnapshot;
        case 'sources_check': {
          if (!args.sources?.length) {
            startDiscovery(inventory, inventorySources);
            return { ...lastSnapshot, sourceDiscovery: discovery ? 'running' : 'idle' };
          }
          while (discovery) await discovery;
          const candidates = new Map<string, SkillSource>(((args.sources || []) as Array<{ repository: string; revision?: string }>).map((source, index) => [`candidate:${index}`, { ...source, subpath: '' }]));
          // Index only the supplied repositories. Passing the inventory here also
          // authorizes searches by local name, Git origin, history and upstream.
          await identityResolver.enrich([], candidates, env.onLibraryChanged);
          return await scan(selectedProjectId, false);
        }
        case 'project_add': return await addProject(args.path);
        case 'collection_create': return await createCollection(args.name);
        case 'collection_assign': return await assignCollection(args.packageId, args.collectionId);
        case 'package_group': {
          const ids = [...new Set(args.installationIds as string[])];
          if (ids.length < 2 || ids.some(id => !inventory.some(item => item.id === id))) throw new Error('Choose at least two current installation IDs from this context.');
          const matching = metadata.packageGroups!.find(group => group.name === args.name && group.installationIds.length === ids.length && group.installationIds.every(id => ids.includes(id)));
          const previousIds = lastSnapshot!.packages.filter(pack => pack.installations.every(item => ids.includes(item.id))).map(pack => pack.id);
          let group = matching;
          if (!group) {
            for (const group of metadata.packageGroups!) group.installationIds = group.installationIds.filter(id => !ids.includes(id));
            metadata.packageGroups = metadata.packageGroups!.filter(group => group.installationIds.length);
            group = { id: randomUUID(), name: args.name, installationIds: ids };
            metadata.packageGroups.push(group);
          }
          for (const collection of metadata.collections) if (collection.packageIds.some(id => previousIds.includes(id))) collection.packageIds = [...new Set([...collection.packageIds.filter(id => !previousIds.includes(id)), packageId(`local:${group.id}`)])];
          return await scan();
        }
        case 'package_ungroup': {
          const group = metadata.packageGroups!.find(group => packageId(`local:${group.id}`) === args.packageId);
          if (!group) throw new Error('This is not a local package group.');
          if (group.installationIds.some(id => !inventory.some(item => item.id === id))) throw new Error('Some group members are outside this context. Use the original project context before ungrouping.');
          metadata.packageGroups = metadata.packageGroups!.filter(item => item !== group);
          const next = await scan();
          const memberPackages = next.packages.filter(pack => pack.installations.some(item => group.installationIds.includes(item.id))).map(pack => pack.id);
          for (const collection of metadata.collections) if (collection.packageIds.includes(args.packageId)) collection.packageIds = [...new Set([...collection.packageIds.filter(id => id !== args.packageId), ...memberPackages])];
          return await scan();
        }
        case 'plugin_install_preview': return await previewNativePlugin({ agent: args.agent, pluginId: args.pluginId, marketplaceSource: args.marketplaceSource });
        case 'account_plugin_install_preview': return await previewAccountPlugin({ pluginId: args.pluginId });
        case 'skill_install_preview': return await previewInstall({ ...args, projectId: selectedProjectId || undefined } as Parameters<typeof previewInstall>[0]);
        case 'skill_action_preview': return await previewAction({ ...args, projectId: selectedProjectId || undefined } as ActionRequest);
        case 'plan_apply':
          if (plans.get(args.planId)?.view.kind === 'install' && !args.itemIds?.length) throw new Error('Select explicit itemIds for an installation plan.');
          return await applyPlan(args.planId, args.itemIds, true, args.background);
        case 'plan_discard': await discardPlan(args.planId); return { discarded: true };
        case 'operation_undo': return await undo(args.operationId);
        case 'agent_updates_check': return await checkAgentUpdates(args.force);
        case 'agent_update_preview': return await previewAgentUpdate(args.agent);
        case 'updates_check': return await checkUpdates(false);
        case 'updates_configure': return await configureUpdates({ mode: args.mode, installationId: args.installationId, projectId: selectedProjectId || undefined });
        case 'updates_run': return await runAutomaticUpdates(true);
        default: throw new Error('This tool is not part of the local library.');
      }
    } finally {
      transientProject = previous.transientProject;
      selectedProjectId = previous.selectedProjectId;
      inventory = previous.inventory;
      inventorySources = previous.inventorySources;
      lastSnapshot = previous.lastSnapshot;
    }
  }
  return {
    initialSnapshot,
    // Wait for any transient MCP/project scope to be restored. Opening search
    // must not start another agent scan when a committed inventory exists.
    searchSnapshot: () => serial(async () => lastSnapshot ?? scan(selectedProjectId, false)),
    recoveryJournal: (id: string) => recovery.some(item => item.id === id && item.status === 'needs-review')
      ? join(dataDir, 'operations', id, 'operation.json') : undefined,
    scan: (id?: string | null, candidate?: Snapshot, onProgress?: (phase: ScanPhase) => void) => serial(() => candidate && candidate === lastSnapshot && candidate.selectedProjectId === id ? Promise.resolve(candidate) : scan(id, true, onProgress)),
    refreshNative: () => serial(refreshNative),
    addProject: (path: string) => serial(() => addProject(path)),
    createCollection: (name: string) => serial(() => createCollection(name)),
    assignCollection: (id: string, collectionId: string | null) => serial(() => assignCollection(id, collectionId)),
    previewInstall: (input: Parameters<typeof previewInstall>[0]) => serial(() => previewInstall(input)),
    previewNativePlugin: (input: Parameters<typeof previewNativePlugin>[0]) => serial(() => previewNativePlugin(input)),
    previewAccountPlugin: (input: { pluginId: string }) => serial(() => previewAccountPlugin(input)),
    previewAction: (input: ActionRequest) => serial(() => previewAction(input)),
    applyPlan: (id: string, items?: string[], background = false) => serial(() => applyPlan(id, items, true, background)),
    discardPlan: (id: string) => serial(() => discardPlan(id)),
    undo: (id: string) => serial(() => undo(id)),
    checkUpdates: () => serial(checkUpdates),
    checkAgentUpdates: (force = false) => serial(() => checkAgentUpdates(force)),
    previewAgentUpdate: (agent: Installation['agent']) => serial(() => previewAgentUpdate(agent)),
    configureSourceLookup: (enabled: boolean) => serial(() => configureSourceLookup(enabled)),
    configureDescriptions: (input: ConfigureDescriptionsRequest) => serial(() => configureDescriptions(input)),
    configureUpdates: (input: ConfigureUpdatesRequest) => serial(() => configureUpdates(input)),
    runAutomaticUpdates: () => serial(() => runAutomaticUpdates(true)),
    agentCall: (request: unknown) => serial(() => agentCall(request)),
    dispose: async () => { disposed = true; clearInterval(updateTimer); identityResolver.stop(); await descriptions.dispose(); await discovery; await Promise.all(agentUpdateTasks); return serial(async () => { for (const plan of plans.values()) { await plan.source?.cleanup(); await plan.nativePlugin?.cleanup(); } plans.clear(); }); },
  };
}

// Git scope queries read metadata only; repo configuration is ignored and no checkout is performed.
async function gitScope(path: string, arg: string): Promise<string | undefined> {
  const { execFile } = await import('node:child_process');
  return new Promise(resolveResult => execFile('git', ['-c', 'safe.directory=*', '-C', path, 'rev-parse', arg], { timeout: 5000, env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_SYSTEM: '/dev/null' } }, (error, stdout) => resolveResult(error ? undefined : stdout.trim())));
}
async function projectRoot(path: string) { const root = await gitScope(path, '--show-toplevel'); return root ? realpath(root) : path; }
async function isWorktree(path: string) { const gitDir = await gitScope(path, '--git-dir'); const common = await gitScope(path, '--git-common-dir'); return Boolean(gitDir && common && resolve(path, gitDir) !== resolve(path, common)); }
