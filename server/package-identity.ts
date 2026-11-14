import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, readdir, realpath, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import type { Installation, SkillSource } from '../src/shared/types.js';
import { fetchReferenceSource, fetchVersionTags } from './github.js';
import { gitTreeHash } from './files.js';
import { parseFrontmatter } from '../vendor/frontmatter.js';
import type { CatalogSkill } from './catalog.js';
import { readGitOrigins } from './git-provenance.js';

const FILE_LIMIT = 2_000;
const BYTE_LIMIT = 50 * 1024 * 1024;
const DEPTH_LIMIT = 12;
const TEXT_LIMIT = 256 * 1024;
const CACHE_TTL = 24 * 60 * 60 * 1000;
const CACHE_BYTES = 16 * 1024 * 1024;
const CANDIDATE_LIMIT = 32;

export interface DisplayIdentity {
  key: string;
  label: string;
  repository?: string;
  bundle?: string;
  evidence: 'manifest' | 'managed' | 'ambiguous' | 'payload-match' | 'skill-match';
  candidates?: string[];
  displayGroup?: boolean;
  memberKey: string;
  verifiedPayload?: SkillSource;
}

type SourceResult = { root: string; repository: string; revision: string; trackingRef?: string; subpath: string; cleanup(): Promise<void> };
type SourceFetcher = (input: string | SkillSource, stagingParent: string) => Promise<SourceResult>;
type Fingerprint = { tree: string; skill: string; symlinks?: boolean; gitMetadata?: boolean };
type CachedEntry = { subpath: string; tree: string; skill: string; member?: string; bundle?: string };
type DisplayBundle = { revision: string; exportPath: string; label: string; members: Array<{ member: string; tree: string; skill: string }> };
type Cache = { version: 2; repositories: Record<string, { checkedAt: number; requestedAt?: number; entries: CachedEntry[]; displayBundles?: DisplayBundle[]; versions?: Record<string, number>; refs?: Record<string, number>; paths?: Record<string, number> }>; queries?: Record<string, { checkedAt: number; repositories: string[] }>; history?: Record<string, number>; upstreams?: Record<string, { repository: string; checkedAt: number }> };

export interface PackageIdentityEnvironment {
  home: string;
  dataDir: string;
  sourceFetcher?: SourceFetcher;
  versionTagFetcher?: typeof fetchVersionTags;
  catalogSearch?: (input: { query: string; limit?: number }) => Promise<CatalogSkill[]>;
  repositorySearch?: (query: string) => Promise<string[]>;
  historyLookup?: (repository: string, path: string, hashes: string[]) => Promise<string | undefined>;
  repositoryUpstream?: (repository: string) => Promise<string>;
  codexHome?: string;
}

function sha(value: Buffer | string): string { return createHash('sha256').update(value).digest('hex'); }
function canonicalRepository(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const input = value.replace(/^git\+/, '').replace(/\.git$/, '');
  try {
    const url = new URL(input);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password || url.search || url.hash) return undefined;
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length !== 2 || !parts.every(part => /^[A-Za-z0-9_.-]+$/.test(part))) return undefined;
    return `https://github.com/${parts[0]!.toLowerCase()}/${parts[1]!.toLowerCase()}`;
  } catch { return undefined; }
}
function sourceIdentity(source: SkillSource | undefined): { repository: string; subpath: string } | undefined {
  const repository = canonicalRepository(source?.repository);
  if (!repository) return undefined;
  const subpath = source?.subpath || '';
  if (!/^[A-Za-z0-9._/-]*$/.test(subpath) || subpath.split('/').some(part => part === '..' || part === '.')) return undefined;
  return { repository, subpath };
}
function sourceLabel(repository: string): string { return repository.slice('https://github.com/'.length); }
function sourceDisplay(repository: string, subpath: string, evidence: DisplayIdentity['evidence'], bundle?: string, member = subpath): DisplayIdentity {
  return { key: `source:${repository}${bundle ? `#bundle:${bundle}` : ''}`, label: `${sourceLabel(repository)}${bundle ? ` · ${bundle}` : ''}`, repository, bundle, evidence, memberKey: `source:${repository}${bundle ? `#bundle:${bundle}` : ''}#${member}` };
}
function isWithin(path: string, root: string) { return path === root || path.startsWith(`${root}${sep}`); }
function unique<T>(items: T[]): T[] { return [...new Set(items)]; }
type Owner = { repository: string; subpath: string; bundle?: string; member?: string };
function pickOwner(candidates: Owner[], upstreams: Cache['upstreams'] = {}): Owner | undefined {
  candidates = candidates.map(owner => {
    const repository = upstreams?.[owner.repository]?.repository;
    // A fork relation alone is insufficient: this exact payload must also match its upstream.
    return repository && candidates.some(candidate => candidate.repository === repository && candidate.bundle === owner.bundle && candidate.member === owner.member) ? { ...owner, repository } : owner;
  });
  const repositories = unique(candidates.map(item => `${item.repository}#${item.bundle || ''}`)); if (repositories.length !== 1) return undefined;
  return candidates.slice().sort((a, b) => a.subpath.localeCompare(b.subpath))[0];
}

async function fingerprintSkill(dir: string): Promise<Fingerprint | undefined> {
  const resolvedRoot = await realpath(dir).catch(() => undefined); if (!resolvedRoot) return undefined;
  const root: string = resolvedRoot;
  let files = 0; let bytes = 0; let symlinks = false; let gitMetadata = false;
  async function visit(path: string, depth: number): Promise<boolean> {
    if (depth > DEPTH_LIMIT) return false;
    const info = await lstat(path).catch(() => undefined); if (!info) return false;
    if (basename(path) === '.git') gitMetadata = true;
    if (info.isSymbolicLink()) { symlinks = true; return true; }
    const canonical = await realpath(path).catch(() => undefined); if (!canonical || !isWithin(canonical, root)) return false;
    if (info.isDirectory()) {
      const entries = await readdir(path); entries.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
      for (const name of entries) if (!(await visit(join(path, name), depth + 1))) return false;
      return true;
    }
    if (!info.isFile() || ++files > FILE_LIMIT || (bytes += info.size) > BYTE_LIMIT) return false;
    return true;
  }
  const skillPath = join(root, 'SKILL.md'); const skillInfo = await lstat(skillPath).catch(() => undefined);
  if (!skillInfo?.isFile() || skillInfo.isSymbolicLink() || !(await visit(root, 0))) return undefined;
  return { tree: await gitTreeHash(root), skill: sha(await readFile(skillPath)), symlinks, gitMetadata };
}

type ManifestProbe = { root: string; bundle: string; label: string };
type IdentityPass = {
  paths: Map<string, Promise<string | undefined>>;
  manifests: Map<string, Promise<ManifestProbe | undefined>>;
  fingerprints: Map<string, Promise<Fingerprint | undefined>>;
};
const identityPass = (): IdentityPass => ({ paths: new Map(), manifests: new Map(), fingerprints: new Map() });
function canonicalPath(path: string, pass: IdentityPass): Promise<string | undefined> {
  if (!pass.paths.has(path)) pass.paths.set(path, realpath(path).catch(() => undefined));
  return pass.paths.get(path)!;
}
async function manifestIdentity(canonicalSkill: string, pass: IdentityPass): Promise<DisplayIdentity | undefined> {
  let current = dirname(canonicalSkill);
  for (let depth = 0; depth <= DEPTH_LIMIT; depth++, current = dirname(current)) {
    if (!pass.manifests.has(current)) {
      const ancestor = current;
      pass.manifests.set(ancestor, (async () => {
        for (const marker of ['.codex-plugin', '.claude-plugin']) {
          const manifest = join(ancestor, marker, 'plugin.json');
          try {
            const parsed = JSON.parse(await readFile(manifest, 'utf8')) as { name?: unknown };
            if (typeof parsed.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(parsed.name)) continue;
            const root = await canonicalPath(ancestor, pass); if (!root) continue;
            return { root, bundle: await realpath(manifest), label: parsed.name };
          } catch { /* no usable manifest at this ancestor */ }
        }
        return undefined;
      })());
    }
    const manifest = await pass.manifests.get(current);
    if (manifest && isWithin(canonicalSkill, manifest.root)) return { key: `manifest:${manifest.bundle}`, label: manifest.label, evidence: 'manifest', memberKey: `manifest:${manifest.bundle}#${relative(manifest.root, dirname(canonicalSkill))}` };
    if (dirname(current) === current) break;
  }
  return undefined;
}

function cachePath(dataDir: string) { return join(dataDir, 'package-identity-cache.json'); }
async function loadCache(dataDir: string): Promise<Cache> {
  try {
    const info = await lstat(cachePath(dataDir)); if (!info.isFile() || info.isSymbolicLink() || info.size > CACHE_BYTES) throw new Error('Invalid cache');
    const value = JSON.parse(await readFile(cachePath(dataDir), 'utf8')) as Omit<Cache, 'version'> & { version: 1 | 2 };
    if (![1, 2].includes(value?.version) || !value.repositories || typeof value.repositories !== 'object' || Array.isArray(value.repositories)) throw new Error('Invalid cache');
    const repositories: Cache['repositories'] = {};
    for (const [repository, item] of Object.entries(value.repositories)) {
      if (canonicalRepository(repository) !== repository || !item || typeof item !== 'object' || !Number.isFinite(item.checkedAt) || !Array.isArray(item.entries) || item.entries.length > FILE_LIMIT) continue;
      const entries = item.entries.filter((entry): entry is CachedEntry => Boolean(entry && typeof entry === 'object' && typeof entry.subpath === 'string' && /^[A-Za-z0-9._/-]*$/.test(entry.subpath) && !entry.subpath.split('/').some(part => part === '.' || part === '..') && typeof entry.tree === 'string' && /^[a-f0-9]{40}$/.test(entry.tree) && typeof entry.skill === 'string' && /^[a-f0-9]{64}$/.test(entry.skill)));
      const validPath = (path: unknown) => path === undefined || typeof path === 'string' && /^[A-Za-z0-9._/-]*$/.test(path) && !path.split('/').some(part => part === '.' || part === '..');
      const versions = Object.fromEntries(Object.entries(item.versions || {}).filter(([version, checkedAt]) => validVersion(version) && Number.isFinite(checkedAt)));
      const refs = Object.fromEntries(Object.entries(item.refs || {}).filter(([ref, checkedAt]) => validRef(ref) && Number.isFinite(checkedAt)));
      const paths = Object.fromEntries(Object.entries(item.paths || {}).filter(([path, checkedAt]) => validPath(path) && Number.isFinite(checkedAt)).slice(-FILE_LIMIT));
      const displayBundles = Array.isArray(item.displayBundles) ? item.displayBundles.filter(bundle => bundle && /^[a-f0-9]{40}$/.test(bundle.revision) && typeof bundle.label === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(bundle.label) && typeof bundle.exportPath === 'string' && validPath(bundle.exportPath) && Array.isArray(bundle.members) && bundle.members.length >= 2 && bundle.members.length <= FILE_LIMIT && bundle.members.every(member => member && typeof member.member === 'string' && validPath(member.member) && /^[a-f0-9]{40}$/.test(member.tree) && /^[a-f0-9]{64}$/.test(member.skill)) && new Set(bundle.members.map(member => member.member)).size === bundle.members.length).slice(0, 64) : undefined;
      if (entries.length === item.entries.length && entries.every(entry => validPath(entry.member) && validPath(entry.bundle))) repositories[repository] = { checkedAt: value.version === 1 ? 0 : item.checkedAt, requestedAt: Number.isFinite(item.requestedAt) ? item.requestedAt : undefined, entries, displayBundles, versions, refs, paths };
    }
    const queries = Object.fromEntries(Object.entries(value.queries || {}).filter(([key, item]) => /^[a-f0-9]{64}$/.test(key) && item && Number.isFinite(item.checkedAt) && Array.isArray(item.repositories) && item.repositories.length <= 20 && item.repositories.every(repository => canonicalRepository(repository) === repository)).slice(-2_000));
    const history = Object.fromEntries(Object.entries(value.history || {}).filter(([key, checkedAt]) => /^[a-f0-9]{64}$/.test(key) && Number.isFinite(checkedAt)).slice(-2_000));
    const upstreams = Object.fromEntries(Object.entries(value.upstreams || {}).filter(([repository, entry]) => canonicalRepository(repository) === repository && entry && canonicalRepository(entry.repository) === entry.repository && Number.isFinite(entry.checkedAt)).slice(-2_000));
    return { version: 2, repositories, queries, history, upstreams };
  } catch { /* a cache is optional */ }
  return { version: 2, repositories: {} };
}
async function saveCache(dataDir: string, cache: Cache): Promise<void> {
  const serialized = JSON.stringify(cache);
  if (Buffer.byteLength(serialized) > CACHE_BYTES) throw new Error('Identity cache exceeds its 16 MiB limit; existing cache has been preserved.');
  await mkdir(dataDir, { recursive: true, mode: 0o700 }); await chmod(dataDir, 0o700); const target = cachePath(dataDir); const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, serialized, { mode: 0o600 }); await rename(temp, target); await chmod(target, 0o600);
}
function githubLinks(input: string): string[] {
  const out: string[] = [];
  for (const raw of input.match(/https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?\b/g) || []) {
    const parsed = canonicalRepository(raw); if (parsed) out.push(parsed);
  }
  return out;
}
function validVersion(value: unknown): value is string { return typeof value === 'string' && value.length <= 64 && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value); }
function validRef(value: unknown): value is string { return typeof value === 'string' && value.length <= 128 && /^[A-Za-z0-9][\w./+-]*$/.test(value) && !value.includes('..'); }
async function installedSkillBodies(installations: Installation[], pass: IdentityPass): Promise<Array<{ id: string; hash: string; repositories: string[]; version?: string; queries: string[]; owners: string[] }>> {
  const out: Awaited<ReturnType<typeof installedSkillBodies>> = [];
  const seen = new Set<string>();
  for (const installation of installations) {
    try {
      const path = await canonicalPath(installation.path, pass); if (!path || seen.has(path) || basename(path) !== 'SKILL.md') continue; seen.add(path);
      const info = await lstat(path); if (!info.isFile() || info.size > TEXT_LIMIT) continue;
      const body = await readFile(path, 'utf8'); const repositories = githubLinks(body);
      const data = parseFrontmatter(body).data;
      const metadata = data.metadata && typeof data.metadata === 'object' ? data.metadata as Record<string, unknown> : {};
      const version = data.version ?? metadata.version;
      // Launchers and package metadata supply candidates only; their URLs never establish ownership.
      const root = dirname(path); let files = 0; let bytes = 0;
      async function visit(dir: string, depth: number): Promise<void> {
        if (depth > 3) return;
        for (const name of await readdir(dir)) {
          if (files >= 64 || bytes >= 512 * 1024) return;
          const candidate = join(dir, name); const stat = await lstat(candidate); if (stat.isSymbolicLink()) continue;
          if (stat.isDirectory() && (['scripts', 'agents', 'plugins', '.claude-plugin', '.codex-plugin'].includes(name) || basename(dir) === 'plugins')) { await visit(candidate, depth + 1); continue; }
          if (!stat.isFile() || name === 'SKILL.md' || stat.size > TEXT_LIMIT) continue;
          files++; bytes += stat.size; if (bytes > 512 * 1024) return;
          const text = await readFile(candidate); if (!text.includes(0)) repositories.push(...githubLinks(text.toString('utf8')));
        }
      }
      await visit(root, 0);
      const queries = unique([typeof data.name === 'string' ? data.name : installation.name, basename(root)].map(value => value.toLowerCase().replace(/[^a-z0-9._]+/g, '-').replace(/^[.\-]+|[.\-]+$/g, '')).filter(value => /^[a-z0-9][a-z0-9._-]{1,99}$/.test(value)));
      out.push({ id: installation.id, hash: sha(body), repositories: unique(repositories), version: validVersion(version) ? version : undefined, queries, owners: unique(repositories.map(repository => repository.split('/')[3]!)).slice(0, 2) });
    } catch { /* invalid local skill is ignored */ }
  }
  return out;
}
function mergeEntries(old: CachedEntry[] | undefined, fresh: CachedEntry[], installedHashes: Set<string>): CachedEntry[] {
  const reindexed = new Set(fresh.map(entry => `${entry.subpath}\n${entry.tree}\n${entry.skill}`));
  const previous = (old || []).filter(entry => !reindexed.has(`${entry.subpath}\n${entry.tree}\n${entry.skill}`));
  const relevant = previous.filter(entry => installedHashes.has(entry.skill));
  const historical = previous.filter(entry => !installedHashes.has(entry.skill));
  const result: CachedEntry[] = []; const seen = new Set<string>();
  // Preserve bounded hash-only history for skills that belong to another project context.
  for (const entry of [...fresh, ...relevant, ...historical]) {
    const key = `${entry.subpath}\n${entry.bundle || ''}\n${entry.tree}\n${entry.skill}`;
    if (!seen.has(key) && result.length < FILE_LIMIT) { seen.add(key); result.push(entry); }
  }
  return result;
}

async function sourceReferences(root: string, subpath: string, hints: string[] = []): Promise<{ entries: CachedEntry[]; displayBundles: Omit<DisplayBundle, 'revision'>[] }> {
  const canonicalRoot = await realpath(root); const requested = resolve(canonicalRoot, subpath || '.'); if (!isWithin(requested, canonicalRoot)) return { entries: [], displayBundles: [] };
  const entries: CachedEntry[] = []; let files = 0; let bytes = 0; let supplemental = false;
  const indexed = new Set<string>();
  const rootNames = new Set<string>();
  const bundleNames = new Map<string, string>();
  const completeBundles = new Set<string>();
  const declaredExports = new Map<string, string>(); const completedExports = new Set<string>(); const unprovenExports = new Set<string>();
  const declareExport = async (path: string, manifest: { name?: unknown; skills?: unknown }, marker: string) => {
    const info = await lstat(join(path, marker, 'plugin.json')).catch(() => undefined); if (!info?.isFile() || info.isSymbolicLink()) return;
    if (typeof manifest.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(manifest.name)) return;
    const skills = manifest.skills === undefined && marker === '.claude-plugin' ? './skills' : manifest.skills;
    if (typeof skills !== 'string' || !/^\.\/[A-Za-z0-9._/-]+$/.test(skills) || skills.split('/').some(part => part === '..')) return;
    const target = resolve(path, skills); if (isWithin(target, canonicalRoot)) declaredExports.set(target, manifest.name);
  };
  for (const marker of ['.claude-plugin', '.codex-plugin']) {
    try { const manifest = JSON.parse(await readFile(join(canonicalRoot, marker, 'plugin.json'), 'utf8')); if (typeof manifest.name === 'string') rootNames.add(manifest.name); await declareExport(canonicalRoot, manifest, marker); } catch { /* repository may be a suite */ }
  }
  async function visit(path: string, depth: number, bundle?: string): Promise<boolean> {
    if (supplemental && indexed.has(path)) return true;
    if (depth > DEPTH_LIMIT) return false;
    const info = await lstat(path).catch(() => undefined); if (!info) return false;
    if (info.isSymbolicLink()) { for (const exportPath of declaredExports.keys()) if (isWithin(path, exportPath)) unprovenExports.add(exportPath); return true; }
    const canonical = await realpath(path).catch(() => undefined); if (!canonical || !isWithin(canonical, canonicalRoot)) return false;
    if (info.isDirectory()) {
      if (++files > FILE_LIMIT) return false;
      if (path !== canonicalRoot) for (const marker of ['.codex-plugin', '.claude-plugin']) {
        const manifest = await readFile(join(path, marker, 'plugin.json'), 'utf8').catch(() => '');
        try { const parsed = JSON.parse(manifest); await declareExport(path, parsed, marker); if (typeof parsed.name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(parsed.name)) { bundle = relative(canonicalRoot, path); bundleNames.set(bundle, parsed.name); } } catch { /* absent manifest */ }
      }
      if ((await lstat(join(path, 'SKILL.md')).catch(() => undefined))?.isFile()) {
        const fingerprint = await fingerprintSkill(path);
        const sourcePath = relative(canonicalRoot, path);
        if (!fingerprint || fingerprint.symlinks) for (const exportPath of declaredExports.keys()) if (isWithin(path, exportPath)) unprovenExports.add(exportPath);
        if (fingerprint && !indexed.has(path)) { if (entries.length >= FILE_LIMIT) return false; entries.push({ subpath: sourcePath, member: sourcePath.replace(/^\.(?:agents|codex|claude)\/skills\//, 'skills/'), bundle, tree: fingerprint.tree, skill: fingerprint.skill }); indexed.add(path); if (bundle === sourcePath) completeBundles.add(bundle); }
        return true;
      }
      for (const name of await readdir(path)) { if (!['.git', 'node_modules', 'tests', 'test', '__tests__'].includes(name) && !(await visit(join(path, name), depth + 1, bundle))) return false; }
      if (bundle === relative(canonicalRoot, path)) completeBundles.add(bundle);
      if (declaredExports.has(path)) completedExports.add(path);
      return true;
    }
    if (!info.isFile() || ++files > FILE_LIMIT || (bytes += info.size) > BYTE_LIMIT) return false;
    return true;
  }
  // Prefer actual skill/export trees over application assets, while including every supported harness.
  const roots = subpath || (await lstat(join(requested, 'SKILL.md')).catch(() => undefined))?.isFile() ? [requested]
    : await Promise.all(['skills', 'skill', '.agents/skills', '.codex/skills', '.claude/skills', '.bolt/skills', 'plugins', 'plugin'].map(async name => (await lstat(join(requested, name)).catch(() => undefined))?.isDirectory() ? join(requested, name) : undefined));
  const starts = roots.filter((path): path is string => Boolean(path));
  async function index(path: string, bundle?: string) {
    files = 0; bytes = 0; const previous = entries.length; const before = new Set(indexed); const completed = new Set(completeBundles); const exportsBefore = new Set(completedExports);
    if (!(await visit(path, 0, bundle))) {
      entries.splice(previous);
      for (const path of indexed) if (!before.has(path)) indexed.delete(path);
      for (const bundle of completeBundles) if (!completed.has(bundle)) completeBundles.delete(bundle);
      for (const path of completedExports) if (!exportsBefore.has(path)) completedExports.delete(path);
    }
  }
  for (const hint of unique(hints)) {
    const path = resolve(canonicalRoot, hint); if (!isWithin(path, canonicalRoot) || indexed.has(path)) continue;
    let bundle: string | undefined;
    for (let ancestor = dirname(path); ancestor !== canonicalRoot && isWithin(ancestor, canonicalRoot); ancestor = dirname(ancestor)) {
      for (const marker of ['.codex-plugin', '.claude-plugin']) {
        try { const manifest = JSON.parse(await readFile(join(ancestor, marker, 'plugin.json'), 'utf8')); if (typeof manifest.name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(manifest.name)) { bundle = relative(canonicalRoot, ancestor); bundleNames.set(bundle, manifest.name); break; } } catch { /* optional enclosing plugin */ }
      }
      if (bundle) break;
    }
    await index(path, bundle);
  }
  for (const start of starts.length ? starts : [requested]) {
    await index(start);
  }
  if (!subpath && starts.length && !starts.includes(requested)) {
    // Keep verified exports when unrelated application files exceed the supplemental scan budget.
    supplemental = true; await index(requested);
  }
  const nativeExports = entries.filter(entry => !entry.bundle && /^\.(?:agents|codex|claude)\/skills\//.test(entry.subpath));
  for (const [bundle, name] of bundleNames) {
    const members = entries.filter(entry => entry.bundle === bundle);
    // A published plugin mirror must match every complete native-export payload, not just its name.
    if (completeBundles.has(bundle) && (rootNames.has(name) || bundleNames.size === 1) && members.length && members.every(entry => nativeExports.some(exported => exported.tree === entry.tree && exported.skill === entry.skill))) {
      for (const entry of members) { const exported = nativeExports.find(item => item.tree === entry.tree && item.skill === entry.skill)!; entry.bundle = undefined; entry.member = exported.member; }
    }
  }
  const displayBundles = [...completedExports].filter(path => !unprovenExports.has(path)).flatMap(path => {
    const exportPath = relative(canonicalRoot, path);
    const members = entries.filter(entry => dirname(entry.subpath) === exportPath).map(entry => ({ member: basename(entry.subpath), tree: entry.tree, skill: entry.skill }));
    return members.length >= 2 && new Set(members.map(member => `${member.tree}:${member.skill}`)).size === members.length ? [{ exportPath, label: declaredExports.get(path)!, members }] : [];
  });
  return { entries, displayBundles };
}

export function createPackageIdentityResolver(env: PackageIdentityEnvironment) {
  let cachePromise: Promise<Cache> | undefined;
  let stopped = false;
  const cache = () => cachePromise ||= loadCache(env.dataDir);
  async function resolvePass(installations: Installation[], known: Map<string, SkillSource>, pass: IdentityPass): Promise<Map<string, DisplayIdentity>> {
    const result = new Map<string, DisplayIdentity>();
    const cached = await cache();
    const fingerprints = new Map<string, Fingerprint>();
    const treeOwners = new Map<string, Owner[]>();
    const skillOwners = new Map<string, Owner[]>();
    let systemProbe: Promise<{ root: string; valid: boolean }> | undefined;
    for (const installation of installations) {
      const path = await canonicalPath(installation.path, pass);
      if (installation.agent === 'codex' && installation.scope === 'managed') {
        systemProbe ||= (async () => {
          const root = await canonicalPath(join(env.codexHome || join(env.home, '.codex'), 'skills', '.system'), pass) || '';
          const marker = root ? await lstat(join(root, '.codex-system-skills.marker')).catch(() => undefined) : undefined;
          return { root, valid: Boolean(marker?.isFile() && !marker.isSymbolicLink()) };
        })();
        const system = await systemProbe;
        if (path && system.valid && isWithin(path, system.root)) {
          result.set(installation.id, { key: `managed:codex:${system.root}`, label: 'Codex built-in skills', evidence: 'managed', memberKey: `managed:codex:${system.root}#${relative(system.root, dirname(path))}` }); continue;
        }
      }
      const manifest = path ? await manifestIdentity(path, pass) : undefined; if (manifest) { result.set(installation.id, manifest); continue; }
      const source = sourceIdentity(known.get(installation.id));
      const root = await canonicalPath(dirname(installation.path), pass);
      if (root && !pass.fingerprints.has(root)) pass.fingerprints.set(root, fingerprintSkill(root));
      const fingerprint = root ? await pass.fingerprints.get(root) : undefined;
      const references = source ? cached.repositories[source.repository]?.entries.filter(entry => entry.subpath === source.subpath) || [] : [];
      const reference = references.find(entry => entry.tree === fingerprint?.tree && entry.skill === fingerprint?.skill) || references[0];
      if (source) result.set(installation.id, sourceDisplay(source.repository, source.subpath, 'skill-match', reference?.bundle, reference?.member));
      if (!fingerprint) continue;
      fingerprints.set(installation.id, fingerprint);
      if (source) {
        const owner = { repository: source.repository, subpath: source.subpath, bundle: reference?.bundle, member: reference?.member };
        const treeKey = `${fingerprint.tree}:${fingerprint.skill}`;
        treeOwners.set(treeKey, [...(treeOwners.get(treeKey) || []), owner]);
        skillOwners.set(fingerprint.skill, [...(skillOwners.get(fingerprint.skill) || []), owner]);
      }
    }
    for (const [repository, item] of Object.entries(cached.repositories)) for (const entry of item.entries) {
      const owner = { repository, subpath: entry.subpath, bundle: entry.bundle, member: entry.member }; const treeKey = `${entry.tree}:${entry.skill}`;
      treeOwners.set(treeKey, [...(treeOwners.get(treeKey) || []), owner]); skillOwners.set(entry.skill, [...(skillOwners.get(entry.skill) || []), owner]);
    }
    for (const installation of installations) {
      if (result.has(installation.id)) continue;
      const f = fingerprints.get(installation.id); if (!f) continue;
      const matches = treeOwners.get(`${f.tree}:${f.skill}`) || [];
      const full = pickOwner(matches, cached.upstreams);
      if (full) {
        const identity = sourceDisplay(full.repository, full.subpath, 'payload-match', full.bundle, full.member);
        // A complete, unambiguous published payload can be compared and reviewed manually.
        const paths = cached.repositories[full.repository]?.entries.filter(entry => entry.tree === f.tree && entry.skill === f.skill) || [];
        if (!f.symlinks && !f.gitMetadata && !full.bundle && new Set(paths.map(entry => entry.subpath)).size === 1 && paths.some(entry => entry.subpath === full.subpath && !entry.bundle)) {
          identity.verifiedPayload = { repository: full.repository, subpath: full.subpath, treeHash: f.tree };
        }
        result.set(installation.id, identity);
        continue;
      }
      const skill = pickOwner(skillOwners.get(f.skill) || [], cached.upstreams);
      if (skill) result.set(installation.id, sourceDisplay(skill.repository, skill.subpath, 'skill-match', skill.bundle, skill.member));
      else {
        const repositories = unique((matches.length ? matches : skillOwners.get(f.skill) || []).map(owner => owner.repository));
        const path = await canonicalPath(installation.path, pass) || installation.path;
        if (repositories.length) result.set(installation.id, { key: `unattributed:${path}`, label: installation.name, evidence: 'ambiguous', candidates: repositories, memberKey: `file:${path}` });
      }
    }
    const projections = new Map<string, { ids: Set<string>; labels: Set<string>; candidates: Set<string> }>();
    for (const [repository, source] of Object.entries(cached.repositories)) for (const bundle of source.displayBundles || []) {
      const payloads = new Set(bundle.members.map(member => `${member.tree}:${member.skill}`));
      const included = installations.filter(item => !item.pluginId && item.scope !== 'managed' && item.scope !== 'plugin' && !item.staleAt && !known.has(item.id) && !['manifest', 'managed'].includes(result.get(item.id)?.evidence || '') && fingerprints.has(item.id) && payloads.has(`${fingerprints.get(item.id)!.tree}:${fingerprints.get(item.id)!.skill}`));
      const members = unique(included.map(item => `${fingerprints.get(item.id)!.tree}:${fingerprints.get(item.id)!.skill}`)).sort();
      if (members.length < 2) continue;
      const key = `content-members:${sha(members.join('\n'))}`;
      const projection = projections.get(key) || { ids: new Set<string>(), labels: new Set<string>(), candidates: new Set<string>() };
      included.forEach(item => { projection.ids.add(item.id); result.get(item.id)?.candidates?.forEach(candidate => projection.candidates.add(candidate)); });
      projection.labels.add(bundle.label); projection.candidates.add(repository); projections.set(key, projection);
    }
    const maximal = [...projections].filter(([key, projection]) => ![...projections].some(([otherKey, other]) => otherKey !== key && projection.ids.size < other.ids.size && [...projection.ids].every(id => other.ids.has(id))));
    for (const [key, projection] of maximal) {
      for (const subset of projections.values()) if ([...subset.ids].every(id => projection.ids.has(id))) subset.candidates.forEach(candidate => projection.candidates.add(candidate));
      if (maximal.some(([otherKey, other]) => otherKey !== key && [...projection.ids].some(id => other.ids.has(id)))) continue;
      for (const id of projection.ids) {
        const payload = fingerprints.get(id)!;
        result.set(id, { key, label: projection.labels.size === 1 ? [...projection.labels][0]! : 'Shared skill set', displayGroup: true, evidence: 'ambiguous', candidates: [...projection.candidates].sort(), memberKey: `content:${payload.tree}:${payload.skill}` });
      }
    }
    return result;
  }
  const resolve = (installations: Installation[], known: Map<string, SkillSource>) => resolvePass(installations, known, identityPass());
  async function enrich(installations: Installation[], known: Map<string, SkillSource>, onChanged?: () => void): Promise<boolean> {
    if (stopped) return false;
    const fetcher = env.sourceFetcher || fetchReferenceSource;
    const candidates = new Set<string>();
    const declaredRefs = new Map<string, string[]>();
    const declaredPaths = new Map<string, string[]>();
    for (const source of known.values()) {
      const id = sourceIdentity(source); if (!id) continue; candidates.add(id.repository);
      if (id.subpath) declaredPaths.set(id.repository, unique([...(declaredPaths.get(id.repository) || []), id.subpath]));
      const ref = source.trackingRef || source.revision; if (validRef(ref)) declaredRefs.set(id.repository, unique([...(declaredRefs.get(id.repository) || []), ref]).slice(0, 3));
    }
    const pass = identityPass();
    const bodies = await installedSkillBodies(installations, pass); const installedHashes = new Set(bodies.map(item => item.hash));
    const gitOrigins = await readGitOrigins(installations);
    for (const item of bodies) {
      const origin = gitOrigins.get(item.id);
      if (origin?.repository) {
        item.repositories.unshift(origin.repository);
        if (origin.subpath) declaredPaths.set(origin.repository, unique([...(declaredPaths.get(origin.repository) || []), origin.subpath]));
        if (validRef(origin.revision)) declaredRefs.set(origin.repository, unique([...(declaredRefs.get(origin.repository) || []), origin.revision]).slice(0, 3));
      }
    }
    const current = await cache(); current.queries ||= {}; current.history ||= {};
    const resolved = await resolvePass(installations, known, pass);
    const identified = (id: string) => resolved.has(id) && resolved.get(id)!.evidence !== 'ambiguous';
    const freshCandidates = new Set<string>(); let searches = 0; let queried = false; let pending = false;
    for (const item of bodies) {
      if (stopped) break;
      if (identified(item.id) || gitOrigins.has(item.id) || !env.catalogSearch) continue;
      for (const query of unique([...item.queries, ...item.owners])) {
        const key = sha(`${item.hash}\n${query}`); let entry = current.queries[key];
        if (!entry || Date.now() - entry.checkedAt >= CACHE_TTL) {
          if (searches >= CANDIDATE_LIMIT) { pending = true; continue; }
          searches++; let repositories: string[] = []; let failed = false;
          try {
            const cards = await env.catalogSearch({ query, limit: 20 });
            repositories = unique(cards.filter(card => (item.queries.includes(card.skillId.toLowerCase()) || item.queries.includes(card.name.toLowerCase())) && (!item.owners.includes(query) || card.source.split('/')[0]?.toLowerCase() === query)).flatMap(card => { const repository = canonicalRepository(card.repository); return repository ? [repository] : []; })).slice(0, 3);
            if (!repositories.length && item.queries.includes(query) && env.repositorySearch) repositories = (await env.repositorySearch(query)).flatMap(value => { const repository = canonicalRepository(value); return repository ? [repository] : []; }).slice(0, 5);
          } catch { failed = true; }
          entry = { checkedAt: failed ? Date.now() - CACHE_TTL + 60_000 : Date.now(), repositories: repositories.slice(0, 20) }; current.queries[key] = entry; queried = true;
        }
        for (const repository of entry.repositories) { candidates.add(repository); const previous = current.repositories[repository]; if ((previous?.requestedAt || previous?.checkedAt || 0) < entry.checkedAt) freshCandidates.add(repository); if (!item.repositories.includes(repository)) item.repositories.push(repository); }
      }
    }
    current.queries = Object.fromEntries(Object.entries(current.queries).slice(-2_000));
    // Search hits precede incidental documentation links, which still remain verifiable candidates.
    for (const item of bodies) if (!identified(item.id)) item.repositories.forEach(value => candidates.add(value));
    const versions = new Map<string, string[]>();
    for (const item of bodies) if (item.version) for (const repository of item.repositories) versions.set(repository, unique([...(versions.get(repository) || []), item.version]).slice(0, 3));
    const historyPaths = (repository: string, item: (typeof bodies)[number], entries: CachedEntry[]) => entries.some(entry => entry.skill === item.hash) ? [] : unique(entries.filter(entry => item.queries.includes(basename(entry.subpath))).map(entry => `${entry.subpath}/SKILL.md`.replace(/^\//, ''))).slice(0, 3);
    const historyPending = (repository: string) => Boolean(env.historyLookup && bodies.some(item => !identified(item.id) && item.repositories.includes(repository) && historyPaths(repository, item, current.repositories[repository]?.entries || []).some(path => Date.now() - (current.history![sha(`${repository}\n${path}\n${item.hash}`)] || 0) >= CACHE_TTL)));
    const newPaths = (repository: string) => (declaredPaths.get(repository) || []).some(path => !current.repositories[repository]?.entries.some(entry => entry.subpath === path) && Date.now() - (current.repositories[repository]?.paths?.[path] || 0) >= CACHE_TTL);
    const needsDisplayProof = (repository: string) => current.repositories[repository]?.displayBundles === undefined && bodies.some(item => resolved.get(item.id)?.evidence === 'ambiguous' && current.repositories[repository]?.entries.some(entry => entry.skill === item.hash));
    const selected = [...candidates].filter(repository => {
      const old = current.repositories[repository]; return !old || needsDisplayProof(repository) || Date.now() - old.checkedAt >= CACHE_TTL || newPaths(repository) || freshCandidates.has(repository) || historyPending(repository) || (versions.get(repository) || []).some(version => Date.now() - (old.versions?.[version] || 0) >= CACHE_TTL) || (declaredRefs.get(repository) || []).some(ref => Date.now() - (old.refs?.[ref] || 0) >= CACHE_TTL);
    });
    let remainingFetches = CANDIDATE_LIMIT; let remainingHistory = 8;
    for (const repository of selected) {
      if (stopped) break;
      if (!remainingFetches) { pending = true; break; }
      const old = current.repositories[repository];
      const missingVersions = (versions.get(repository) || []).filter(version => newPaths(repository) || Date.now() - (old?.versions?.[version] || 0) >= CACHE_TTL);
      const missingRefs = (declaredRefs.get(repository) || []).filter(ref => newPaths(repository) || Date.now() - (old?.refs?.[ref] || 0) >= CACHE_TTL);
      let fetched = false;
      let failed = false;
      const attemptedRefs = new Set<string>(); let tagsListed = false; let versionRefs: string[] = [];
      const entries: CachedEntry[] = [];
      const displayBundles: DisplayBundle[] = [];
      try {
        const refs = missingVersions.length ? await (env.versionTagFetcher || fetchVersionTags)(repository, missingVersions).then(refs => { tagsListed = true; return refs; }).catch(() => { failed = true; return []; }) : [];
        versionRefs = refs;
        const inputs: Array<string | SkillSource> = [...(!old || needsDisplayProof(repository) || Date.now() - old.checkedAt >= CACHE_TTL || newPaths(repository) || freshCandidates.has(repository) ? [repository] : []), ...unique([...missingRefs, ...refs]).map(trackingRef => ({ repository, subpath: '', trackingRef }))];
        for (const input of inputs) {
          if (stopped) break;
          if (!remainingFetches) { pending = true; failed = true; break; }
          remainingFetches--;
          if (typeof input !== 'string' && input.trackingRef) attemptedRefs.add(input.trackingRef);
          try {
            const source = await fetcher(input, join(env.dataDir, 'identity-staging'));
            try { const indexed = await sourceReferences(source.root, source.subpath, declaredPaths.get(repository)); entries.push(...indexed.entries); if (/^[a-f0-9]{40}$/.test(source.revision)) displayBundles.push(...indexed.displayBundles.map(bundle => ({ ...bundle, revision: source.revision }))); fetched = true; }
            finally { await source.cleanup().catch(() => undefined); }
          } catch { failed = true; }
        }
      } catch {
        failed = true;
      }
      if (env.historyLookup && !stopped) {
        for (const item of bodies.filter(item => !identified(item.id) && item.repositories.includes(repository))) {
          if ([...entries, ...(old?.entries || [])].some(entry => entry.skill === item.hash)) continue;
          const paths = historyPaths(repository, item, [...entries, ...(old?.entries || [])]);
          for (const path of paths) {
            if (entries.some(entry => entry.skill === item.hash)) break;
            const key = sha(`${repository}\n${path}\n${item.hash}`);
            if (Date.now() - (current.history[key] || 0) < CACHE_TTL || stopped) continue;
            if (!remainingHistory || !remainingFetches) { pending = true; continue; }
            remainingHistory--;
            try {
              const revision = await env.historyLookup(repository, path, [item.hash]); current.history[key] = Date.now();
              if (!revision || !/^[a-f0-9]{40}$/.test(revision)) continue;
              remainingFetches--;
              const source = await fetcher({ repository, subpath: '', trackingRef: revision }, join(env.dataDir, 'identity-staging'));
              try { const indexed = await sourceReferences(source.root, source.subpath, declaredPaths.get(repository)); entries.push(...indexed.entries); displayBundles.push(...indexed.displayBundles.map(bundle => ({ ...bundle, revision: source.revision }))); fetched = true; }
              finally { await source.cleanup().catch(() => undefined); }
            } catch { current.history[key] = Date.now() - CACHE_TTL + 60_000; failed = true; }
          }
        }
      }
      if (stopped) break;
      const checkedAt = failed ? Date.now() - CACHE_TTL + 60_000 : Date.now();
      const checkedVersions = missingVersions.filter(version => !tagsListed || versionRefs.filter(ref => ref.endsWith(version)).every(ref => attemptedRefs.has(ref)));
      const proofs = new Map([...(old?.displayBundles || []), ...displayBundles].map(bundle => [`${bundle.revision}:${bundle.exportPath}`, bundle]));
      current.repositories[repository] = { checkedAt, requestedAt: Date.now(), entries: mergeEntries(old?.entries, entries, installedHashes), displayBundles: fetched ? [...proofs.values()].slice(-64) : old?.displayBundles, versions: { ...old?.versions, ...Object.fromEntries(checkedVersions.map(version => [version, checkedAt])) }, refs: { ...old?.refs, ...Object.fromEntries(missingRefs.filter(ref => attemptedRefs.has(ref)).map(ref => [ref, checkedAt])) }, paths: { ...old?.paths, ...Object.fromEntries((declaredPaths.get(repository) || []).map(path => [path, checkedAt])) } };
      await saveCache(env.dataDir, current);
      if (fetched) onChanged?.();
    }
    if (env.repositoryUpstream && !stopped) {
      current.upstreams ||= {}; let remaining = 8;
      for (const item of bodies) {
        const matches = Object.entries(current.repositories).filter(([, value]) => value.entries.some(entry => entry.skill === item.hash)).map(([repository]) => repository);
        if (matches.length < 2) continue;
        for (const repository of matches) {
          if (Date.now() - (current.upstreams[repository]?.checkedAt || 0) < CACHE_TTL || stopped) continue;
          if (!remaining) { pending = true; continue; } remaining--;
          try {
            const upstream = canonicalRepository(await env.repositoryUpstream(repository));
            if (!upstream) throw new Error('Invalid upstream repository.');
            current.upstreams[repository] = { repository: upstream, checkedAt: Date.now() }; queried = true;
          } catch { current.upstreams[repository] = { repository, checkedAt: Date.now() - CACHE_TTL + 60_000 }; queried = true; }
        }
      }
    }
    if (queried && !stopped) { current.history = Object.fromEntries(Object.entries(current.history).slice(-2_000)); await saveCache(env.dataDir, current); onChanged?.(); }
    return pending && !stopped;
  }
  return { resolve, enrich, stop: () => { stopped = true; } };
}
