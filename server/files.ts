import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, readlink, realpath } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { FileChange } from '../src/shared/types.js';
import { parseFrontmatter } from '../vendor/frontmatter.js';

const TEXT_LIMIT = 256 * 1024;
const SKILL_FILE_LIMIT = 2_000;
const SKILL_BYTE_LIMIT = 50 * 1024 * 1024;
const SKILL_DEPTH_LIMIT = 12;

export async function isMissing(path: string): Promise<boolean> {
  try { await lstat(path); return false; } catch (error: unknown) { return (error as NodeJS.ErrnoException).code === 'ENOENT'; }
}

function frame(hash: ReturnType<typeof createHash>, label: string, value: string | Buffer): void {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  hash.update(`${label}\0${bytes.length}\0`); hash.update(bytes); hash.update('\0');
}

async function walkHash(path: string, hash: ReturnType<typeof createHash>): Promise<void> {
  const info = await lstat(path);
  if (info.isSymbolicLink()) { frame(hash, 'link', await readlink(path)); return; }
  if (info.isFile()) { frame(hash, `file:${info.mode & 0o777}`, await readFile(path)); return; }
  if (!info.isDirectory()) throw new Error(`Unsupported file type: ${path}`);
  frame(hash, `dir:${info.mode & 0o777}`, 'begin');
  const entries = await readdir(path); entries.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  for (const entry of entries) { frame(hash, 'name', entry); await walkHash(join(path, entry), hash); }
  frame(hash, 'dir-end', '');
}

export async function fingerprint(path: string): Promise<string> {
  if (await isMissing(path)) return 'absent';
  const hash = createHash('sha256'); await walkHash(path, hash); return hash.digest('hex');
}

async function gitObject(type: 'blob' | 'tree', content: Buffer): Promise<Buffer> {
  return createHash('sha1').update(`${type} ${content.length}\0`).update(content).digest();
}
async function gitTree(path: string, rejectUnpublished: boolean): Promise<Buffer | undefined> {
  const info = await lstat(path);
  if (info.isSymbolicLink()) {
    if (rejectUnpublished) throw new Error('A symlink prevents verifying this external skill for replacement.');
    return gitObject('blob', await readlink(path, { encoding: 'buffer' }));
  }
  if (info.isFile()) return gitObject('blob', await readFile(path));
  if (!info.isDirectory()) throw new Error(`Unsupported file type: ${path}`);
  const rows: Array<{ name: string; mode: string; oid: Buffer }> = [];
  const names = await readdir(path);
  if (rejectUnpublished && (!names.length || names.includes('.git') || names.includes('node_modules'))) {
    throw new Error('Local directories cannot be verified against the published skill. Replacement is blocked.');
  }
  for (const name of names) {
    if (name === '.git') continue;
    const child = join(path, name); const childInfo = await lstat(child);
    if (!childInfo.isDirectory() && !childInfo.isFile() && !childInfo.isSymbolicLink()) throw new Error(`Unsupported file type: ${child}`);
    const oid = await gitTree(child, rejectUnpublished); if (!oid) continue;
    rows.push({ name, mode: childInfo.isDirectory() ? '40000' : childInfo.isSymbolicLink() ? '120000' : (childInfo.mode & 0o100) ? '100755' : '100644', oid });
  }
  rows.sort((a, b) => Buffer.compare(Buffer.from(a.name + (a.mode === '40000' ? '/' : '')), Buffer.from(b.name + (b.mode === '40000' ? '/' : ''))));
  if (!rows.length) return undefined;
  return gitObject('tree', Buffer.concat(rows.map((row) => Buffer.concat([Buffer.from(`${row.mode} ${row.name}\0`), row.oid]))));
}
export async function gitTreeHash(dir: string, rejectUnpublished = false): Promise<string> { return (await gitTree(dir, rejectUnpublished) || await gitObject('tree', Buffer.alloc(0))).toString('hex'); }

export async function assertSafeRoot(target: string, allowedRoot: string): Promise<void> {
  const allowed = resolve(allowedRoot); const resolved = resolve(target);
  if (resolved !== allowed && !resolved.startsWith(`${allowed}${sep}`)) throw new Error('Path escapes allowed root');
  let current: string = sep;
  for (const piece of resolved.split(sep).filter(Boolean)) {
    current = join(current, piece);
    try {
      if ((await lstat(current)).isSymbolicLink()) {
        // macOS itself aliases /var and /tmp; user-controlled symlinks remain blocked.
        const systemAlias = process.platform === 'darwin' && ['/var', '/tmp'].includes(current) && await realpath(current) === `/private${current}`;
        if (!systemAlias) throw new Error(`Symlinked path is not allowed: ${current}`);
      }
    }
    catch (error: unknown) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  }
}

async function files(root: string, prefix = ''): Promise<Map<string, { bytes: Buffer; binary: boolean; mode: number }>> {
  const out = new Map<string, { bytes: Buffer; binary: boolean; mode: number }>();
  if (await isMissing(root)) return out;
  for (const name of await readdir(root)) {
    const path = join(root, name); const key = join(prefix, name); const info = await lstat(path);
    if (info.isSymbolicLink()) throw new Error(`Symlinked content is not diffable: ${key}`);
    if (info.isDirectory()) for (const [child, value] of await files(path, key)) out.set(child, value);
    else if (info.isFile()) { const bytes = await readFile(path); out.set(key, { bytes, binary: bytes.includes(0), mode: info.mode & 0o777 }); }
  }
  return out;
}
function text(value: { bytes: Buffer; binary: boolean; mode: number } | undefined): string | undefined { return !value || value.binary || value.bytes.length > TEXT_LIMIT ? undefined : value.bytes.toString('utf8'); }
export async function snapshotDiff(oldDir: string | undefined, newDir: string | undefined): Promise<FileChange[]> {
  const [before, after] = await Promise.all([oldDir ? files(oldDir) : new Map(), newDir ? files(newDir) : new Map()]);
  return [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((path) => {
    const a = before.get(path); const b = after.get(path); if (a && b && a.bytes.equals(b.bytes) && a.mode === b.mode) return [];
    return [{ path, status: !a ? 'added' : !b ? 'removed' : 'modified', before: text(a), after: text(b), binary: Boolean(a?.binary || b?.binary || (a && a.bytes.length > TEXT_LIMIT) || (b && b.bytes.length > TEXT_LIMIT)) }];
  });
}

export async function discoverSkills(root: string, subpath = '', allowRootPlugin = false): Promise<Array<{ name: string; description: string; subpath: string; path: string }>> {
  const start = resolve(root, subpath || '.'); const found: Array<{ name: string; description: string; subpath: string; path: string }> = []; let seen = 0; let bytes = 0;
  const pluginAt = async (path: string) => (await Promise.all(['.claude-plugin/plugin.json', '.codex-plugin/plugin.json', 'plugin.json'].map(marker => isMissing(join(path, marker))))).some(missing => !missing);
  await assertSafeRoot(start, root);
  let ancestor = start;
  while (ancestor === root || ancestor.startsWith(`${root}${sep}`)) { if (!(allowRootPlugin && ancestor === root && start !== root) && await pluginAt(ancestor)) throw new Error(`Plugin manifest is not a standalone skill source: ${ancestor}`); if (ancestor === root) break; ancestor = dirname(ancestor); }
  async function visit(path: string, depth: number): Promise<void> {
    if (depth > SKILL_DEPTH_LIMIT || seen > SKILL_FILE_LIMIT || bytes > SKILL_BYTE_LIMIT) throw new Error('Skill source exceeds safety limits');
    const info = await lstat(path); if (info.isSymbolicLink()) throw new Error(`Symlinked source is not allowed: ${path}`);
    if (info.isDirectory()) { if (path !== start && await pluginAt(path)) return; for (const name of await readdir(path)) { if (name !== '.git') await visit(join(path, name), depth + 1); } return; }
    if (!info.isFile()) return;
    seen++; bytes += info.size; if (seen > SKILL_FILE_LIMIT || bytes > SKILL_BYTE_LIMIT) throw new Error('Skill source exceeds safety limits');
    if (path.split(sep).pop() !== 'SKILL.md') return;
    const raw = await readFile(path, 'utf8'); const data = parseFrontmatter(raw).data;
    if (typeof data.name !== 'string' || !data.name.trim()) throw new Error(`Skill has no name: ${path}`);
    found.push({ name: data.name.trim(), description: typeof data.description === 'string' ? data.description.trim() : '', subpath: relative(root, dirname(path)), path: dirname(path) });
  }
  await visit(start, 0); return found.sort((a, b) => a.path.localeCompare(b.path));
}
