import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { Installation } from '../src/shared/types.js';

type GitOrigin = { repository?: string; revision?: string; subpath?: string };

async function boundedFile(path: string, limit = 256 * 1024): Promise<string | undefined> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > limit) return undefined;
      const bytes = Buffer.alloc(limit + 1);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      return bytesRead <= limit ? bytes.subarray(0, bytesRead).toString('utf8') : undefined;
    } finally { await file.close(); }
  } catch { return undefined; }
}

function publicOrigin(config: string | undefined): string | undefined {
  const urls: string[] = []; let origin = false;
  for (const line of (config ?? '').split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) origin = /^\s*\[remote\s+"origin"\]\s*$/i.test(line);
    else if (origin) { const match = /^\s*url\s*=\s*(\S+)\s*$/i.exec(line); if (match) urls.push(match[1]); }
  }
  if (urls.length !== 1) return undefined;
  const match = /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]+?)(?:\.git)?$/i.exec(urls[0]);
  if (!match || match[2] === '.' || match[2] === '..') return undefined;
  return `https://github.com/${match[1]}/${match[2]}`.toLowerCase();
}

async function revision(git: string, common = git): Promise<string | undefined> {
  let value = (await boundedFile(join(git, 'HEAD'), 1024))?.trim();
  if (value?.startsWith('ref: ')) {
    const ref = value.slice(5);
    if (!/^refs\/heads\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(ref) || ref.includes('..')) return undefined;
    let parent = common; let absent = false;
    for (const part of ref.split('/').slice(0, -1)) {
      parent = join(parent, part);
      const info = await lstat(parent).catch(() => undefined);
      if (!info) { absent = true; break; }
      if (!info.isDirectory()) return undefined;
    }
    const loose = !absent && await lstat(join(common, ref)).catch(() => undefined);
    if (loose) value = (await boundedFile(join(common, ref), 1024))?.trim();
    else {
      const packed = await boundedFile(join(common, 'packed-refs'));
      const matches = (packed ?? '').split(/\r?\n/).filter(line => !/^[#^]/.test(line)).map(line => line.trim().split(/\s+/)).filter(parts => parts[1] === ref);
      value = matches.length === 1 && matches[0].length === 2 ? matches[0][0] : undefined;
    }
  }
  return value && /^[a-f0-9]{40}$/i.test(value) ? value.toLowerCase() : undefined;
}

async function worktree(root: string, pointer: string): Promise<{ git: string; common: string } | undefined> {
  const git = resolve(root, pointer); const worktrees = dirname(git); const common = dirname(worktrees);
  if (basename(worktrees) !== 'worktrees' || basename(common) !== '.git') return undefined;
  for (const directory of [common, worktrees, git]) if (!(await lstat(directory).catch(() => undefined))?.isDirectory()) return undefined;
  const shared = (await boundedFile(join(git, 'commondir'), 4096))?.trim();
  if (!shared || /[\r\n\0]/.test(shared) || resolve(git, shared) !== common) return undefined;
  return { git, common };
}

/** Local checkout presence suppresses public name searches even without a usable public remote. */
export async function readGitOrigins(installations: Installation[]): Promise<Map<string, GitOrigin>> {
  const origins = new Map<string, GitOrigin>();
  for (const item of installations) {
    const path = await realpath(item.path).catch(() => undefined);
    if (!path) continue;
    const skill = dirname(path); let root = skill;
    for (let depth = 0; depth <= 12; depth++) {
      const git = join(root, '.git'); const marker = await lstat(git).catch(() => undefined);
      if (marker?.isDirectory()) {
        const repository = publicOrigin(await boundedFile(join(git, 'config')));
        origins.set(item.id, repository ? { repository, subpath: relative(root, skill).split('\\').join('/'), revision: await revision(git) } : {});
        break;
      }
      if (marker?.isFile()) {
        const pointer = /^gitdir: ([^\r\n\0]+)\s*$/.exec((await boundedFile(git, 4096)) ?? '');
        if (pointer) {
          const checkout = await worktree(root, pointer[1].trim());
          const repository = checkout && publicOrigin(await boundedFile(join(checkout.common, 'config')));
          origins.set(item.id, repository ? { repository, subpath: relative(root, skill).split('\\').join('/'), revision: await revision(checkout!.git, checkout!.common) } : {});
          break;
        }
      }
      const parent = dirname(root); if (parent === root) break; root = parent;
    }
  }
  return origins;
}
