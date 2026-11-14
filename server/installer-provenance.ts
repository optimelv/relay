import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, readlink, realpath } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { Installation, SkillSource } from '../src/shared/types.js';
import { parseFrontmatter } from '../vendor/frontmatter.js';
import { gitTreeHash } from './files.js';

export interface InstallerSourceOptions { home: string; projectPath?: string; claudeConfigDir?: string; codexHome?: string; stateHome?: string }
type Receipt = { name: string; source: SkillSource; hash: string };
const MAX_LOCK_BYTES = 1024 * 1024;
const MAX_FILES = 2_000;
const MAX_BYTES = 50 * 1024 * 1024;
const sanitizeName = (name: string) => name.toLowerCase().replace(/[^a-z0-9._]+/g, '-').replace(/^[.\-]+|[.\-]+$/g, '').substring(0, 255) || 'unnamed-skill';
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

async function boundedFile(path: string, limit: number): Promise<Buffer> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > limit) throw new Error('Invalid receipt file');
    const bytes = Buffer.alloc(limit + 1); let size = 0;
    for (;;) { const read = await handle.read(bytes, size, bytes.length - size, null); size += read.bytesRead; if (size > limit) throw new Error('Receipt file exceeds limit'); if (!read.bytesRead) return bytes.subarray(0, size); }
  } finally { await handle.close(); }
}

async function receipts(path: string, version: 1 | 3): Promise<Receipt[]> {
  try {
    const lock: unknown = JSON.parse((await boundedFile(path, MAX_LOCK_BYTES)).toString('utf8'));
    if (!object(lock) || lock.version !== version || !object(lock.skills) || Object.keys(lock.skills).length > MAX_FILES) return [];
    const out: Receipt[] = [];
    for (const [name, entry] of Object.entries(lock.skills)) {
      if (!name.trim() || name.length > 255 || /[\x00-\x1f\x7f/\\]/.test(name) || !object(entry) || entry.sourceType !== 'github') continue;
      if (typeof entry.source !== 'string' || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(entry.source)) continue;
      const [owner, repo] = entry.source.split('/');
      if (repo === '.' || repo === '..' || repo?.endsWith('.git')) continue;
      if (entry.sourceUrl !== undefined) {
        if (typeof entry.sourceUrl !== 'string' || entry.sourceUrl.length > 2048) continue;
        try {
          const url = new URL(entry.sourceUrl);
          if (url.protocol !== 'https:' || url.hostname !== 'github.com' || url.port || url.username || url.password || url.search || url.hash || url.pathname.split('/').slice(1, 3).join('/').replace(/\.git$/, '').toLowerCase() !== entry.source.toLowerCase()) continue;
        } catch { continue; }
      }
      if (entry.ref !== undefined && (typeof entry.ref !== 'string' || entry.ref.length > 255 || !/^[A-Za-z0-9][A-Za-z0-9._/+\-]*$/.test(entry.ref) || entry.ref.includes('..') || entry.ref.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.') || part.endsWith('.lock')))) continue;
      let subpath = '';
      if (entry.skillPath !== undefined) {
        if (typeof entry.skillPath !== 'string' || entry.skillPath.length > 1024 || !/^(?:[A-Za-z0-9._-]+\/)*SKILL\.md$/.test(entry.skillPath) || entry.skillPath.split('/').some(piece => piece === '.' || piece === '..')) continue;
        subpath = entry.skillPath === 'SKILL.md' ? '' : entry.skillPath.slice(0, -'/SKILL.md'.length);
      }
      const hash = version === 3 ? entry.skillFolderHash : entry.computedHash;
      if (typeof hash !== 'string' || !(version === 3 ? /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/ : /^[a-f0-9]{64}$/).test(hash)) continue;
      out.push({ name, hash, source: { repository: `https://github.com/${owner}/${repo}`, subpath, ...(entry.ref ? { trackingRef: entry.ref as string } : {}), ...(hash.length === 40 ? { treeHash: hash } : {}) } });
    }
    return out;
  } catch { return []; }
}

async function folderHash(root: string, sha256: boolean): Promise<string> {
  const files: Array<{ path: string; bytes: Buffer }> = [];
  let count = 0; let bytes = 0;
  async function visit(path: string, depth: number): Promise<void> {
    if (depth > 12 || ++count > MAX_FILES) throw new Error('Skill exceeds receipt limits');
    const info = await lstat(path);
    if (info.isDirectory()) {
      for (const name of await readdir(path)) {
        if ((!sha256 && name === '.git') || (sha256 && ['.git', 'node_modules'].includes(name) && (await lstat(join(path, name))).isDirectory())) continue;
        await visit(join(path, name), depth + 1);
      }
    } else if (info.isFile()) {
      bytes += info.size;
      if (bytes > MAX_BYTES) throw new Error('Skill exceeds receipt limits');
      if (sha256) files.push({ path: relative(root, path).split('\\').join('/'), bytes: await boundedFile(path, MAX_BYTES - bytes + info.size) });
    } else if (info.isSymbolicLink() && !sha256) {
      bytes += Buffer.byteLength(await readlink(path));
      if (bytes > MAX_BYTES) throw new Error('Skill exceeds receipt limits');
    } else throw new Error('Unsupported receipt content');
  }
  await visit(root, 0);
  if (!sha256) return gitTreeHash(root);
  // Match vercel-labs/skills local-lock.ts: sorted relative paths followed by raw bytes.
  const hash = createHash('sha256');
  for (const file of files.sort((a, b) => a.path.localeCompare(b.path))) hash.update(file.path).update(file.bytes);
  return hash.digest('hex');
}

/** Verified installer receipts are display evidence only; they do not authorize native writes. */
export async function readInstallerSources(options: InstallerSourceOptions, installations: Installation[]): Promise<Map<string, SkillSource>> {
  const result = new Map<string, SkillSource>();
  const globalLock = options.stateHome ? join(options.stateHome, 'skills', '.skill-lock.json') : join(options.home, '.agents', '.skill-lock.json');
  const global = await receipts(globalLock, 3);
  const project = options.projectPath ? await receipts(join(options.projectPath, 'skills-lock.json'), 1) : [];
  const roots = (base: string) => ['.agents', '.claude', '.codex'].map(name => join(base, name, 'skills'));
  const canonicalRoots = async (paths: string[]) => new Set((await Promise.all(paths.map(path => realpath(path).catch(() => '')))).filter(Boolean));
  const userRoots = await canonicalRoots([...roots(options.home), ...(options.claudeConfigDir ? [join(options.claudeConfigDir, 'skills')] : []), ...(options.codexHome ? [join(options.codexHome, 'skills')] : [])]);
  const projectRoots = options.projectPath ? await canonicalRoots(roots(options.projectPath)) : new Set<string>();
  const canonicalProject = options.projectPath ? await realpath(options.projectPath).catch(() => '') : '';
  const hashes = new Map<string, Promise<string>>();
  for (const item of installations) {
    try {
      if (basename(item.path) !== 'SKILL.md' || !['user', 'project'].includes(item.scope)) continue;
      if (item.scope === 'project' && (!canonicalProject || (item.projectPath && await realpath(item.projectPath).catch(() => '') !== canonicalProject))) continue;
      const allowed = item.scope === 'user' ? userRoots : projectRoots;
      if (!allowed.has(await realpath(dirname(dirname(item.path))))) continue;
      const root = await realpath(dirname(item.path));
      const raw = await boundedFile(join(root, 'SKILL.md'), 256 * 1024);
      const name = parseFrontmatter(raw.toString('utf8')).data.name;
      const candidates = (item.scope === 'user' ? global : project).filter(entry => entry.name === name || sanitizeName(entry.name) === basename(dirname(resolve(item.path))));
      const verified: SkillSource[] = [];
      for (const entry of candidates) {
        const key = `${root}:${entry.hash.length}`;
        if (!hashes.has(key)) hashes.set(key, folderHash(root, entry.hash.length === 64).catch(() => ''));
        if (await hashes.get(key) === entry.hash) verified.push(entry.source);
      }
      if (verified.length && verified.every(source => JSON.stringify(source) === JSON.stringify(verified[0]))) result.set(item.id, verified[0]!);
    } catch { /* Missing or unsupported native content stays unknown. */ }
  }
  return result;
}
