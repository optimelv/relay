import { lstat, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { SkillSource } from '../src/shared/types.js';
import { assertSafeRoot } from './files.js';
import { inspectInstallSource } from './install-source.js';
export { discoverSkills } from './files.js';
const TIMEOUT = 30_000; const LIMIT = 1_000_000;
const gitEnv = Object.fromEntries(['PATH', 'HOME', 'LANG', 'LC_ALL', 'TMPDIR'].flatMap((name) => process.env[name] ? [[name, process.env[name]!]] : []));
const isolated = ['-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'core.hooksPath=/dev/null', '-c', 'http.followRedirects=false', '-c', 'core.askPass=', '-c', 'core.autocrlf=false'];
type Parsed = { repository: string; cloneUrl: string; ref?: string; subpath: string; treeUrl?: boolean; directSkill?: boolean; manifest?: string };
async function assertUnambiguous(parsed: Parsed, root: string) {
  if (!parsed.treeUrl || !parsed.ref || /^[a-f0-9]{40}$/i.test(parsed.ref)) return;
  const segments = [parsed.ref, ...(parsed.manifest || parsed.subpath).split('/').filter(Boolean)];
  const longer = segments.slice(1).map((_, index) => segments.slice(0, index + 2).join('/'));
  if (!longer.length) return;
  const patterns = longer.flatMap(ref => ['refs/heads/' + ref, 'refs/tags/' + ref]);
  const result = await run([...isolated, 'ls-remote', '--refs', 'origin', ...patterns], root);
  if (result.code !== 0 || result.stdout.trim()) throw new Error('This GitHub tree URL has an ambiguous branch/path. Use a full commit SHA in the URL.');
}
type GitResult = { stdout: string; bytes: Buffer; code: number };
type GitLimits = { timeoutMs: number; outputLimit?: number };
type GitRunner = (args: string[], cwd?: string, limits?: GitLimits) => Promise<GitResult>;
function run(args: string[], cwd?: string, limits?: GitLimits): Promise<GitResult> {
  return new Promise((ok, fail) => {
    let output = ''; let size = 0; let stopped = false; const chunks: Buffer[] = [];
    const child = spawn('git', args, { cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'], env: { ...gitEnv, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_ASKPASS: '/usr/bin/false', GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: 'https' } });
    const timer = setTimeout(() => { stopped = true; child.kill(); }, limits?.timeoutMs ?? TIMEOUT);
    const add = (chunk: Buffer, stdout: boolean) => {
      size += chunk.length;
      if (size > (limits?.outputLimit ?? LIMIT)) { stopped = true; child.kill(); return; }
      output += chunk.toString('utf8'); if (stdout) chunks.push(chunk);
    };
    child.stdout.on('data', (chunk: Buffer) => add(chunk, true)); child.stderr.on('data', (chunk: Buffer) => add(chunk, false));
    child.on('error', error => { clearTimeout(timer); fail(error); });
    child.on('close', code => { clearTimeout(timer); stopped ? fail(new Error('Git command exceeded limits')) : ok({ stdout: output, bytes: Buffer.concat(chunks), code: code ?? 1 }); });
  });
}
function repo(value: string): Pick<Parsed, 'repository' | 'cloneUrl'> { let url: URL; try { url = new URL(value); } catch { throw new Error('Use an HTTPS GitHub repository URL.'); } if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password || url.search || url.hash) throw new Error('Use a clean HTTPS GitHub URL.'); const p = url.pathname.split('/').filter(Boolean); if (p.length !== 2 || !/^[\w.-]+$/.test(p[0]) || !/^[\w.-]+(?:\.git)?$/.test(p[1])) throw new Error('Repository must be exactly https://github.com/owner/repo.'); const repository = `https://github.com/${p[0]}/${p[1].replace(/\.git$/, '')}`; return { repository, cloneUrl: `${repository}.git` }; }
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
function requestedVersions(versions: string[]): string[] { return [...new Set(versions.filter(version => version.length <= 64 && semver.test(version)))].slice(0, 3); }
export function selectVersionTags(output: string, versions: string[]): string[] {
  const requested = requestedVersions(versions);
  const matches = requested.map(() => new Set<string>());
  for (const line of output.split('\n')) {
    const match = /^(?:[a-f0-9]{40}|[a-f0-9]{64})\trefs\/tags\/([A-Za-z0-9][A-Za-z0-9._/+\-]*)$/.exec(line);
    if (!match) continue;
    const tag = match[1];
    if (tag.includes('..') || tag.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.') || part.endsWith('.lock'))) continue;
    requested.forEach((version, index) => {
      if (!tag.endsWith(version) || matches[index].size >= 3) return;
      const prefix = tag.slice(0, -version.length);
      if (!prefix || prefix === 'v' || /[-_/]v?$/.test(prefix)) matches[index].add(tag);
    });
  }
  return [...new Set(matches.flatMap(tags => [...tags]))];
}
export async function fetchVersionTags(repository: string, versions: string[]): Promise<string[]> {
  const parsed = repo(repository);
  const requested = requestedVersions(versions);
  if (!requested.length) return [];
  const result = await run([...isolated, 'ls-remote', '--tags', parsed.cloneUrl]);
  if (result.code !== 0) throw new Error('Could not list GitHub version tags.');
  return selectVersionTags(result.stdout, requested);
}

/** Bounded shallow history fallback; source bytes are downloaded and compared locally. */
export async function findHistoricalSkillRevisionViaGit(repository: string, skillPath: string, hashes: string[], stagingParent: string, runner: GitRunner = run): Promise<string | undefined> {
  if (!/^https:\/\/github\.com\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(repository) || repository.endsWith('.git') || /\/(?:\.|\.\.)$/.test(repository)) throw new Error('Expected a clean public GitHub repository URL.');
  const parsed = repo(repository);
  if (skillPath.length > 300 || !/^(?:[A-Za-z0-9_.-]+\/)*SKILL\.md$/.test(skillPath) || skillPath.split('/').some(part => part === '.' || part === '..')) throw new Error('Expected a safe repository-relative SKILL.md path.');
  if (!Array.isArray(hashes) || hashes.length < 1 || hashes.length > 4 || !hashes.every(hash => /^[a-f0-9]{64}$/.test(hash))) throw new Error('Expected 1–4 SHA256 skill hashes.');
  await mkdir(stagingParent, { recursive: true }); const root = await mkdtemp(join(stagingParent, 'relay-history-'));
  const deadline = Date.now() + TIMEOUT;
  const command = (args: string[], outputLimit = LIMIT) => {
    const remaining = deadline - Date.now(); if (remaining <= 0) throw new Error('Git history discovery timed out.');
    return runner([...isolated, '-c', 'http.lowSpeedLimit=1', '-c', 'http.lowSpeedTime=10', ...args], root, { timeoutMs: remaining, outputLimit });
  };
  try {
    // shortcut: pack disk bytes are bounded by time/depth, add a disk quota for unusually large histories.
    if ((await command(['clone', '--filter=blob:none', '--no-checkout', '--depth', '256', '--single-branch', '--no-tags', '--no-recurse-submodules', parsed.cloneUrl, root])).code !== 0) throw new Error('GitHub history clone failed.');
    const history = await command(['log', '-10', '--format=%H', 'HEAD', '--', skillPath]);
    if (history.code !== 0) throw new Error('Could not inspect GitHub skill history.');
    const commits = history.bytes.toString('utf8').trim().split('\n').filter(Boolean);
    if (commits.length > 10 || !commits.every(sha => /^[a-f0-9]{40}$/.test(sha))) throw new Error('Invalid GitHub skill history.');
    for (const sha of commits) {
      const object = `${sha}:${skillPath}`;
      const entry = await command(['ls-tree', sha, '--', skillPath]);
      if (entry.code !== 0) throw new Error('Could not inspect historical skill mode.');
      // A deletion commit has no file; symlink blobs are not skill payloads.
      const treeEntry = entry.bytes.toString('utf8').trim(); if (!treeEntry) continue;
      const mode = /^(100644|100755) blob [a-f0-9]{40}\t(.+)$/.exec(treeEntry);
      if (!mode || mode[2] !== skillPath) throw new Error('Historical skill is not a regular Git blob.');
      const size = await command(['cat-file', '-s', object]);
      if (size.code !== 0 || !/^\d+$/.test(size.bytes.toString('utf8').trim()) || Number(size.bytes.toString('utf8').trim()) > 256 * 1024) throw new Error('Historical skill exceeds the 256 KiB limit.');
      const content = await command(['cat-file', 'blob', object], 256 * 1024);
      if (content.code !== 0) throw new Error('Could not read historical GitHub skill.');
      if (hashes.includes(createHash('sha256').update(content.bytes).digest('hex'))) return sha;
    }
    return undefined;
  } finally { await rm(root, { recursive: true, force: true }); }
}
function validPath(value: string): boolean { return !value.startsWith('/') && /^[\w./-]*$/.test(value) && !value.split('/').some((part) => part === '.' || part === '..'); }
function parse(input: string | SkillSource): Parsed {
  if (typeof input !== 'string') {
    const r = repo(input.repository);
    const subpath = input.subpath || '';
    if (!validPath(subpath) || (input.trackingRef && !/^[A-Za-z0-9][\w./+-]*$/.test(input.trackingRef))) throw new Error('Invalid source metadata.');
    return { ...r, ref: input.trackingRef, subpath };
  }
  let url: URL;
  try { url = new URL(input); } catch { throw new Error('Use an HTTPS GitHub URL.'); }
  if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.username || url.password || url.port) throw new Error('Use a clean HTTPS GitHub URL.');
  const [owner, repository, kind, ref, ...path] = url.pathname.split('/').filter(Boolean);
  if (!owner || !repository) throw new Error('Invalid GitHub URL.');
  const r = repo(`https://github.com/${owner}/${repository}`);
  const directSkill = kind === 'blob' && path.at(-1) === 'SKILL.md';
  const manifest = kind === 'blob' && /(?:^|\/)(?:\.(?:claude|codex|cursor)-plugin\/(?:plugin|marketplace)|\.agents\/plugins\/marketplace|plugin|marketplace)\.json$/.test(path.join('/'))
    ? path.join('/') : undefined;
  const viewOnly = (directSkill || manifest) && (!url.search || url.search === '?plain=1') && (!url.hash || /^#L[0-9]+(?:-L[0-9]+)?$/.test(url.hash));
  if ((url.search || url.hash) && !viewOnly) throw new Error('Use a clean HTTPS GitHub URL.');
  if (!kind) return { ...r, subpath: '' };
  if (!ref || (kind !== 'tree' && !directSkill && !manifest) || !validPath([ref, ...path].join('/'))) {
    throw new Error('Use a GitHub repository, skill folder or SKILL.md link.');
  }
  if (!/^[A-Za-z0-9][\w.-]*$/.test(ref)) throw new Error('Invalid GitHub ref.');
  const folder = manifest ? manifest.replace(/(?:^|\/)(?:(?:\.(?:codex|claude|cursor)-plugin|\.agents\/plugins)\/)?(?:plugin|marketplace)\.json$/, '')
    : (directSkill ? path.slice(0, -1) : path).join('/');
  return { ...r, ref, subpath: folder, treeUrl: true, directSkill, manifest };
}
export async function resolveSourceRevision(source: SkillSource): Promise<string> {
  const { cloneUrl, ref } = parse(source);
  if (ref && /^[a-f0-9]{40}$/i.test(ref)) return ref.toLowerCase();
  const branch = ref ? 'refs/heads/' + ref : 'HEAD';
  const tag = ref ? 'refs/tags/' + ref : undefined;
  const result = await run([...isolated, 'ls-remote', '--exit-code', cloneUrl, branch, ...(tag ? [tag, tag + '^{}'] : [])], undefined, { timeoutMs: 12_000 });
  const revisions = new Map(result.bytes.toString('utf8').trim().split('\n').map(line => {
    const [sha, name] = line.split('\t');
    return [name, sha] as const;
  }));
  const head = revisions.get(branch);
  const tagged = tag && (revisions.get(tag + '^{}') || revisions.get(tag));
  const sha = head || tagged;
  if (result.code !== 0 || !sha || !/^[a-f0-9]{40}$/.test(sha) || (head && tagged && head !== tagged)) {
    throw new Error('Could not verify the GitHub revision.');
  }
  return sha;
}
export async function fetchReferenceSource(input: string | SkillSource, stagingParent: string): Promise<{ root: string; repository: string; revision: string; trackingRef?: string; subpath: string; directSkill?: boolean; cleanup(): Promise<void> }> { const parsed = parse(input); await mkdir(stagingParent, { recursive: true }); const root = await mkdtemp(join(stagingParent, 'relay-source-')); try { if ((await run([...isolated, 'clone', '--no-checkout', '--depth', '1', '--no-recurse-submodules', parsed.cloneUrl, root])).code !== 0) throw new Error('GitHub clone failed.'); let revision = 'HEAD'; let trackingRef: string | undefined; if (parsed.ref) { await assertUnambiguous(parsed, root); if ((await run([...isolated, 'fetch', '--no-tags', '--depth', '1', 'origin', parsed.ref], root)).code !== 0) throw new Error('Branch names containing slashes are ambiguous in GitHub tree URLs; use an unambiguous commit SHA or repository URL.'); if ((await run(['rev-parse', '--verify', 'FETCH_HEAD^{commit}'], root)).code !== 0) throw new Error('Could not resolve requested GitHub ref.'); revision = 'FETCH_HEAD'; trackingRef = parsed.ref; } if ((await run([...isolated, 'checkout', '--detach', revision], root)).code !== 0) throw new Error('Could not check out the requested source revision.'); const commit = await run(['rev-parse', 'HEAD'], root); if (commit.code !== 0) throw new Error('Could not resolve source revision.'); await rm(join(root, '.git'), { recursive: true, force: true }); await assertSafeRoot(resolve(root, parsed.subpath || '.'), root);
    if (parsed.manifest) {
      const path = resolve(root, parsed.manifest);
      await assertSafeRoot(path, root);
      if (!(await lstat(path).catch(() => undefined))?.isFile()) throw new Error('The linked plugin manifest was not found at this revision.');
    }
    return { root, repository: parsed.repository, revision: commit.stdout.trim(), trackingRef, subpath: parsed.subpath, directSkill: parsed.directSkill, cleanup: () => rm(root, { recursive: true, force: true }) }; } catch (error) { await rm(root, { recursive: true, force: true }); throw error; } }

// A check may inspect several skill directories from the same commit. Only
// read-only consumers share a checkout, and each directory is still validated.
export function checkSources(parent: string, inputs: SkillSource[], fetcher = fetchReferenceSource) {
  const key = (input: SkillSource) => JSON.stringify([input.repository.toLowerCase(), input.trackingRef || '']);
  const counts = new Map<string, number>();
  for (const input of inputs) counts.set(key(input), (counts.get(key(input)) || 0) + 1);
  const copies = new Map<string, ReturnType<typeof fetchReferenceSource>>();
  return {
    async read(input: SkillSource) {
      const parsed = parse(input);
      const id = key(input);
      if ((counts.get(id) || 0) < 2) return fetcher(input, parent);
      let copy = copies.get(id);
      if (!copy) {
        copy = fetcher({ ...input, subpath: '' }, parent);
        copies.set(id, copy);
      }
      const source = await copy;
      await assertSafeRoot(resolve(source.root, parsed.subpath || '.'), source.root);
      return { ...source, subpath: parsed.subpath, cleanup: async () => {} };
    },
    async dispose() {
      const settled = await Promise.allSettled(copies.values());
      copies.clear();
      await Promise.all(settled.flatMap(item => item.status === 'fulfilled' ? [item.value.cleanup()] : []));
    },
  };
}

export async function fetchSource(input: string | SkillSource, stagingParent: string) {
  const source = await fetchReferenceSource(input, stagingParent);
  try {
    await inspectInstallSource(source.root, source.subpath, source.directSkill);
    return source;
  } catch (error) { await source.cleanup(); throw error; }
}
