#!/usr/bin/env node
import { accessSync, constants, cpSync, mkdtempSync, readFileSync, renameSync, rmSync, statfsSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle, parse, destination, status, decide, transact } from './lifecycle.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const read = (file, args) => execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const help = [
  'Relay ' + version + ' for Apple silicon',
  '  install     Build and install Relay locally',
  '  update      Replace an older installer-managed copy',
  '  doctor      Check requirements and the installed copy against this version',
  '  uninstall   Remove only the app managed by this installer',
  '  --app-dir /absolute/path   Use an existing custom applications folder',
  'Use the same install method for updates. No agent data is removed.',
].join('\n');

function inspect(app) {
  const plist = join(app, 'Contents/Info.plist');
  const field = key => read('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist]);
  if (field('CFBundleIdentifier') !== 'dev.relay.agenthub' || field('CFBundleExecutable') !== 'Relay')
    throw new Error('Unexpected app identity at ' + app);
  read('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  const check = spawnSync('/usr/bin/codesign', ['-d', '--verbose=4', app], { encoding: 'utf8' });
  const hash = /^CDHash=([0-9a-f]{40,64})$/m.exec(check.stderr || '')?.[1];
  if (check.status || !hash) throw new Error('Could not verify the Relay signature at ' + app);
  return { version: field('CFBundleShortVersionString'), hash };
}

function running(app) {
  const processPath = join(app, 'Contents/MacOS/Relay');
  return read('/bin/ps', ['-axww', '-o', 'comm=']).split('\n').some(line => line.trim() === processPath);
}

function checkBuildTools() {
  if (+process.versions.node.split('.')[0] < 24) throw new Error('Install arm64 Node.js 24 or newer.');
  try {
    read('/usr/bin/xcode-select', ['--print-path']);
    read('/usr/bin/xcrun', ['--find', 'clang']);
  }
  catch { throw new Error('Install the Apple Command Line Tools with xcode-select --install, then retry.'); }
  try { read('npm', ['--version']); }
  catch { throw new Error('Install Node.js with npm, then retry.'); }
}

function build() {
  const work = mkdtempSync('/private/tmp/relay-build-');
  try {
    const cwd = join(work, 'source');
    cpSync(join(root, 'source'), cwd, { recursive: true, errorOnExist: true, force: false });
    renameSync(join(cwd, 'relay.lock.json'), join(cwd, 'package-lock.json'));
    // Keep host agent credentials and the caller's npm project out of the build.
    const env = {
      PATH: [dirname(process.execPath), ...process.env.PATH.split(':').filter(d => d.startsWith('/') && !d.includes('node_modules/.bin'))].join(':'),
      HOME: work, TMPDIR: work, LANG: 'en_US.UTF-8', CI: '1', npm_config_userconfig: '/dev/null',
      ...(process.env.npm_config_cache?.startsWith('/') ? { npm_config_cache: process.env.npm_config_cache } : {}),
    };
    const npm = args => {
      const result = spawnSync('npm', args, { cwd, env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error('Build step failed.\n' + [result.stdout, result.stderr].join('\n').trim().slice(-3000));
    };
    console.log('1/3  Installing locked dependencies…');
    npm(['ci', '--prefer-offline', '--ignore-scripts', '--include=dev', '--no-audit', '--no-fund', '--no-progress']);
    console.log('2/3  Downloading Electron and building Relay ' + version + ' locally…');
    npm(['run', 'package:app']);
    return { work, candidate: join(cwd, 'release/Relay-darwin-arm64', bundle) };
  } catch (error) {
    rmSync(work, { recursive: true, force: true });
    throw error;
  }
}

function main() {
  const { command, directory } = parse(process.argv.slice(2));
  if (['--help', '-h', 'help'].includes(command)) return console.log(help);
  if (['--version', '-v'].includes(command)) return console.log(version);
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Use an Apple silicon Mac with arm64 Node.js.');
  if (process.getuid() === 0) throw new Error('Run the Relay installer as your normal user, without sudo.');
  if (parseInt(read('/usr/bin/sw_vers', ['-productVersion']), 10) < 13) throw new Error('Relay requires macOS 13 or later.');
  const dir = destination(directory);
  const app = join(dir, bundle);
  if (command === 'doctor') {
    checkBuildTools();
    console.log('Apple silicon, Node.js ' + process.versions.node + ', npm and Command Line Tools detected.');
  }
  const installed = status(dir, inspect);
  const action = decide(command, installed, version);
  if (command === 'doctor' || action === 'absent' || action === 'current') {
    console.log(installed ? 'Relay ' + installed.version + ' (' + action + ') at ' + app : 'No Relay installation at ' + app);
    console.log('Installer ' + version);
    return;
  }
  accessSync(dir, constants.W_OK);
  if (installed && running(app)) throw new Error('Quit Relay before changing the app.');
  let built;
  try {
    if (action === 'build') {
      checkBuildTools();
      const disk = statfsSync('/private/tmp');
      if (disk.bavail * disk.bsize < 1_500_000_000) throw new Error('Free at least 1.5 GB on your startup disk to build Relay.');
      built = build();
      console.log('3/3  Installing and verifying the app…');
    }
    transact({
      dir, version, expected: installed, candidate: built?.candidate, inspect, running,
      copy: (from, to) => read('/usr/bin/ditto', [from, to]),
    });
    if (action === 'remove') console.log('Removed ' + app + '. Skills, settings and agent data were kept.');
    else console.log('Relay ' + version + ' is ready. Open ' + app);
  } finally {
    if (built) {
      try { rmSync(built.work, { recursive: true, force: true, maxRetries: 2 }); }
      catch { console.warn('Check the temporary build folder ' + built.work); }
    }
  }
}

try { main(); }
catch (error) {
  console.error('Relay: ' + (error.stderr?.toString().trim() || error.message));
  if (['EACCES', 'EPERM'].includes(error.code)) console.error('Use a writable Applications directory with --app-dir. Do not use sudo.');
  process.exitCode = 1;
}

