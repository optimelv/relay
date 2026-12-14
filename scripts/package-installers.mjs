// Produce an independently installable, source-only npm tarball and a tap ready for GitHub.
// No publishing, npm credentials or writes to Homebrew are needed to prepare these files.
import { execFileSync } from 'node:child_process';
import { readFile, mkdir, mkdtemp, copyFile, chmod, writeFile, rm, readdir, lstat } from 'node:fs/promises';
import { join, basename, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { checksum, deliver } from './release-support.mjs';
import { compareVersions } from '../installer/lifecycle.mjs';

const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--dmg')) throw new Error('Expected [--dmg /path/to/Relay-x.y.z-macos-arm64.dmg].');
const target = resolve('release/installers');
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const version = pkg.version;
compareVersions(version, version);
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
if (lock.version !== version || lock.packages[''].version !== version) throw new Error('Update the app and lockfile versions together.');
for (const [name, entry] of Object.entries(lock.packages)) {
  if (name && (!entry.resolved?.startsWith('https://registry.npmjs.org/') || !entry.integrity))
    throw new Error('Unexpected lockfile origin or missing integrity for ' + name);
}
const packageRoot = 'https://github.com/optimelv/relay';
const appFiles = [
  'index.html', 'package.json', 'tsconfig.json', 'vite.config.ts', 'LICENSE', 'THIRD_PARTY_NOTICES.md',
  'assets/app/relay.icns', 'assets/brand/relay-mark-dark.svg', 'assets/app/installer-folders.svg',
  'skills/relay-hub/SKILL.md', 'src/product-demo/kit/LICENSE',
  'scripts/build-electron.mjs', 'scripts/package.mjs', 'scripts/package-licenses.mjs',
  'scripts/release-support.mjs', 'scripts/relay-mcp', 'scripts/shortcut-availability.c',
];
for (const root of ['server', 'src', 'vendor']) {
  for (const name of await readdir(root, { recursive: true })) {
    if (!/^[\w/-][\w./-]*\.(ts|tsx|css)$/.test(name) || name.includes('/.') || name.endsWith('.test.ts')) continue;
    appFiles.push(join(root, name));
  }
}
const temp = await mkdtemp(join(tmpdir(), 'relay-installer-'));
try {
  const stage = join(temp, 'package');
  const output = join(temp, 'output');
  await mkdir(stage);
  await mkdir(output);
  const files = [];
  async function include(path, name) {
    if (!(await lstat(path)).isFile()) throw new Error('Expected a regular file: ' + path);
    await mkdir(dirname(join(stage, name)), { recursive: true });
    await copyFile(path, join(stage, name));
    files.push(name);
  }
  for (const path of appFiles) await include(path, 'source/' + path);
  // npm excludes files literally named package-lock.json from tarballs.
  await include('package-lock.json', 'source/relay.lock.json');
  for (const path of ['cli.mjs', 'lifecycle.mjs', 'README.md']) await include('installer/' + path, path);
  await include('LICENSE', 'LICENSE');
  await chmod(join(stage, 'cli.mjs'), 0o755);
  await writeFile(join(stage, 'package.json'), JSON.stringify({
    name: '@optimelv/relay', version, description: 'Build and install Relay locally on Apple silicon',
    repository: 'github:optimelv/relay', homepage: packageRoot, license: 'MIT',
    bin: { 'relay-installer': 'cli.mjs' }, os: ['darwin'], cpu: ['arm64'], engines: { node: '>=24' },
    publishConfig: { access: 'public' }, files,
  }, null, 2) + '\n');
  const [packed] = JSON.parse(execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', output], { cwd: stage, encoding: 'utf8' }));
  const actual = packed.files.map(f => f.path).sort();
  if (JSON.stringify(actual) !== JSON.stringify([...files, 'package.json'].sort())) throw new Error('Unexpected installer payload. Review the npm pack file list.');
  const tarball = join(output, packed.filename);
  await writeFile(tarball + '.sha256', await checksum(tarball));
  const names = [packed.filename, packed.filename + '.sha256'];
  if (args.length) {
    const dmg = resolve(args[1]);
    if (basename(dmg) !== 'Relay-' + version + '-macos-arm64.dmg' || !(await lstat(dmg)).isFile()) throw new Error('Expected a matching Mac installer version.');
    const digest = await checksum(dmg);
    if (digest.trim() !== (await readFile(dmg + '.sha256', 'utf8')).trim()) throw new Error('DMG checksum mismatch.');
    const cask = (await readFile('installer/relay.rb.in', 'utf8')).replaceAll('__VERSION__', version).replaceAll('__SHA256__', digest.split(' ')[0]);
    const formula = (await readFile('installer/relay-installer.rb.in', 'utf8'))
      .replaceAll('__VERSION__', version).replaceAll('__SHA256__', (await checksum(tarball)).split(' ')[0]);
    const tap = join(output, 'homebrew-tap');
    await mkdir(join(tap, 'Formula'), { recursive: true });
    await writeFile(join(tap, 'Formula/relay-installer.rb'), formula);
    await mkdir(join(tap, 'Casks'), { recursive: true });
    await writeFile(join(tap, 'Casks/relay.rb'), cask);
    await writeFile(join(tap, 'README.md'), '# Relay for Mac\n\nApple silicon, macOS 13 or newer. [First open and installation options](' + packageRoot + '/blob/main/INSTALL.md).\n\n' +
      '### Local build\n\n    brew install optimelv/tap/relay-installer && relay-installer install\n\n' +
      'To update, quit Relay and run `brew upgrade optimelv/tap/relay-installer && relay-installer update`. To remove, run `relay-installer uninstall && brew uninstall optimelv/tap/relay-installer`.\n\n' +
      '### Prebuilt DMG\n\n    brew install --cask optimelv/tap/relay\n    brew upgrade --cask optimelv/tap/relay\n    brew uninstall --cask optimelv/tap/relay\n\n' +
      'Quit Relay before updates or removal. Use only one installation method. This free build is not notarized by Apple.\n');
    await copyFile('LICENSE', join(tap, 'LICENSE'));
    names.push('homebrew-tap');
  }
  await mkdir(target, { recursive: true });
  await deliver(output, target, names);
  for (const name of names) console.log(join('release/installers', name));
} finally {
  await rm(temp, { recursive: true, force: true });
}
