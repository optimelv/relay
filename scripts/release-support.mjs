import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdtemp, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';

export const runtimeBundles = ['main', 'preload', 'cli', 'mcp'].map(entry => entry + '.cjs');

export function packagingMode(args, env = process.env) {
  if (!args.length) return { type: 'local' };
  if (args.length === 1 && args[0] === '--app-only') return { type: 'app' };
  if (args.length !== 1 || args[0] !== '--distribution') throw new Error('Expected --app-only, --distribution or no flags.');
  const identity = env.RELAY_SIGN_IDENTITY?.trim();
  const profile = env.RELAY_NOTARY_PROFILE?.trim();
  if (!/^Developer ID Application: .+ \([A-Z0-9]{10}\)$/.test(identity || '') || !profile) {
    throw new Error('Distribution requires RELAY_SIGN_IDENTITY (Developer ID Application) and RELAY_NOTARY_PROFILE. Use npm run package:app for a local build.');
  }
  return { type: 'distribution', identity, profile };
}

export async function checksum(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex') + '  ' + basename(path) + '\n';
}

// Keep a previous complete build until every file in its replacement is ready.
export async function deliver(staging, destination, names) {
  if (!names.length || new Set(names).size !== names.length || names.some(n => !n || n !== basename(n) || n === '..' || n === '.')) throw new Error('Invalid artifact list.');
  for (const name of names) {
    const stat = await lstat(join(staging, name));
    if (!stat.isDirectory() && !stat.isFile()) throw new Error('Unexpected artifact type.');
  }
  const backup = await mkdtemp(join(destination, '.relay-previous-'));
  const moves = [];
  const move = async (from, to) => { await rename(from, to); moves.push([to, from]); };
  try {
    for (const name of names) {
      const target = join(destination, name);
      try { await move(target, join(backup, name)); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      await move(join(staging, name), target);
    }
  } catch (error) {
    const failures = [];
    for (const [from, to] of moves.reverse()) {
      try { await rename(from, to); } catch (failure) { failures.push(failure); }
    }
    if (failures.length) throw new AggregateError([error, ...failures], 'Restore the previous build from ' + backup);
    await rm(backup, { recursive: true, force: true });
    throw error;
  }
  await rm(backup, { recursive: true, force: true, maxRetries: 3 }).catch(() => console.warn('Previous build retained at ' + backup));
}

export function requireIdentity(identity) {
  const result = execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
  if (!result.split('\n').some(line => line.trim().endsWith('"' + identity + '"'))) throw new Error('The requested Developer ID Application certificate is unavailable.');
}

export function notarize(file, ticketTarget, profile) {
  const run = args => execFileSync('/usr/bin/xcrun', args, { stdio: 'inherit' });
  run(['notarytool', 'submit', file, '--keychain-profile', profile, '--wait']);
  run(['stapler', 'staple', ticketTarget]);
  run(['stapler', 'validate', ticketTarget]);
}

export function assess(target, disk = false) {
  const flags = disk ? ['--type', 'open', '--context', 'context:primary-signature'] : ['--type', 'execute'];
  execFileSync('/usr/sbin/spctl', ['--assess', '--verbose=2', ...flags, target], { stdio: 'inherit' });
}
