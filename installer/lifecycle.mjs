import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

export const bundle = 'Relay.app';
export const marker = '.relay-installer.json';
const pending = '.relay-transaction.noindex';
const present = path => Boolean(lstatSync(path, { throwIfNoEntry: false }));

export function compareVersions(a, b) {
  const versions = [a, b].map(version => {
    if (typeof version !== 'string' || !/^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(version))
      throw new Error('Expected a stable Relay version (x.y.z).');
    return version.split('.').map(Number);
  });
  for (let i = 0; i < 3; i++) {
    const delta = versions[0][i] - versions[1][i];
    if (delta) return Math.sign(delta);
  }
  return 0;
}

export function parse(args) {
  const [command = 'help', flag, value, ...extra] = args;
  const usage = 'Expected install, update, uninstall or doctor, optionally followed by --app-dir /absolute/path.';
  if (!['install', 'update', 'uninstall', 'doctor', 'help', '--help', '-h', '--version', '-v'].includes(command)
    || extra.length || (args.length > 1 && (flag !== '--app-dir' || !value || !isAbsolute(value) || resolve(value) === '/')))
    throw new Error(usage);
  return { command, directory: value && resolve(value) };
}

// Use one stable path across versions. Never adopt a Finder copy or a Homebrew receipt.
export function destination(custom, defaults = ['/Applications', join(homedir(), 'Applications')]) {
  const dirs = custom && !defaults.includes(custom) ? [custom] : defaults;
  const occupied = dirs.filter(dir => [bundle, marker, pending].some(file => present(join(dir, file))));
  if (occupied.length > 1) throw new Error('Multiple Relay installations found. Check ' + occupied.join(' and ') + ' before continuing.');
  if (custom && occupied.length && custom !== occupied[0]) throw new Error('Existing Relay at ' + occupied[0] + '. Use that location.');
  const dir = occupied[0] ?? custom ?? dirs[0];
  if (present(join(dir, pending))) throw new Error('Another install is active or was interrupted. Check ' + join(dir, pending) + ' before retrying.');
  if (present(dir) && !lstatSync(dir).isDirectory()) throw new Error('Expected a real applications directory at ' + dir);
  if (!existsSync(dir)) throw new Error('Create the applications directory first: ' + dir);
  const canonical = realpathSync(dir);
  if (canonical === '/' || canonical.split('/').some(part => part.toLowerCase().endsWith('.app')))
    throw new Error('Use an applications directory outside any app bundle.');
  return canonical;
}

export function status(dir, inspect) {
  const app = join(dir, bundle);
  const receipt = join(dir, marker);
  if (!present(app) && !present(receipt)) return null;
  if (!present(app) || !lstatSync(app).isDirectory()) throw new Error('Missing or linked app. Check ' + app + ' and ' + receipt);
  if (!present(receipt)) throw new Error(app + ' already exists. Manage it with its original installer (Homebrew or Finder). No changes made.');
  const stat = lstatSync(receipt);
  if (!stat.isFile() || stat.size > 4096 || stat.uid !== process.getuid()) throw new Error('Unexpected Relay installation receipt: ' + receipt);
  let saved;
  try { saved = JSON.parse(readFileSync(receipt, 'utf8')); }
  catch { throw new Error('Invalid Relay installation receipt: ' + receipt); }
  const actual = inspect(app);
  if (saved?.format !== 1 || saved.path !== app || saved.version !== actual.version || saved.hash !== actual.hash)
    throw new Error('Relay changed outside the installer. Check ' + app + ' before continuing.');
  return actual;
}

export function decide(command, installed, version) {
  if (!installed) {
    if (command === 'update') throw new Error('Relay is not installed here. Run install first.');
    return command === 'install' ? 'build' : 'absent';
  }
  const direction = compareVersions(version, installed.version);
  if (command === 'doctor') return direction > 0 ? 'upgrade available' : direction < 0 ? 'newer than this installer' : 'current';
  if (command === 'uninstall') return 'remove';
  if (direction < 0) throw new Error('Refusing to downgrade Relay ' + installed.version + ' to ' + version + '.');
  if (direction === 0) return 'current';
  if (command !== 'update') throw new Error('Relay ' + installed.version + ' is already installed. Run update instead.');
  return 'build';
}

// Every destructive rename stays on the destination volume. Keep the previous pair for rollback.
export function transact({ dir, expected, version, candidate, inspect, copy, running }) {
  const app = join(dir, bundle);
  const receipt = join(dir, marker);
  const work = join(dir, pending);
  const staged = join(work, 'new.app');
  const next = join(work, 'new.json');
  const moves = [];
  function move(from, to) {
    if (present(to)) throw new Error('An installation target appeared during setup: ' + to);
    renameSync(from, to);
    moves.push([from, to]);
  }
  try { mkdirSync(work, { mode: 0o700 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another install is active or was interrupted. Check ' + work + ' before retrying.');
    throw error;
  }
  let keep = false;
  try {
    let verified;
    if (candidate) {
      copy(candidate, staged);
      verified = inspect(staged);
      if (verified.version !== version) throw new Error('The built app version does not match the installer.');
      writeFileSync(next, JSON.stringify({ format: 1, path: app, version, hash: verified.hash }) + '\n', { flag: 'wx', mode: 0o600 });
    }
    const current = status(dir, inspect);
    if (current?.hash !== expected?.hash || current?.version !== expected?.version)
      throw new Error('Relay changed while preparing the installation. Try again.');
    if (current) {
      if (running(app)) throw new Error('Quit Relay before changing the app.');
      move(app, join(work, 'previous'));
      move(receipt, join(work, 'previous.json'));
    }
    if (candidate) {
      move(staged, app);
      move(next, receipt);
      if (status(dir, inspect)?.hash !== verified.hash) throw new Error('Final Relay verification failed.');
    }
  } catch (error) {
    for (const [from, to] of moves.reverse()) {
      try {
        if (present(from)) throw new Error('Existing path during rollback');
        renameSync(to, from);
      } catch { keep = true; }
    }
    if (keep) throw new Error('Could not fully undo the change. Recovery files were kept in ' + work, { cause: error });
    throw error;
  } finally {
    if (!keep) {
      try { rmSync(work, { recursive: true, force: true, maxRetries: 2 }); }
      catch { console.warn('Check the leftover installation folder ' + work); }
    }
  }
}

