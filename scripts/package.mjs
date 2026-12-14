import { chmod, cp, mkdir, mkdtemp, readFile, readlink, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { packager } from '@electron/packager';
import { listPackage } from '@electron/asar';
import { runtimeNotices } from './package-licenses.mjs';
import { assess, checksum, deliver, notarize, packagingMode, requireIdentity, runtimeBundles } from './release-support.mjs';

const mode = packagingMode(process.argv.slice(2));
if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Build Relay on an Apple Silicon Mac with arm64 Node.js.');
const distribution = mode.type === 'distribution';
if (distribution) requireIdentity(mode.identity);
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const destination = distribution ? 'release/distribution' : 'release';
const filename = 'Relay-' + pkg.version + '-macos-' + process.arch;
const run = (binary, args) => execFileSync(binary, args, { stdio: 'inherit' });
const signCheck = path => run('/usr/bin/codesign', ['--verify', '--deep', '--strict', path]);
const archive = (app, zip) => run('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--keepParent', app, zip]);

async function stageApp(stage) {
  // Development builds can leave local tests, source maps and browser fixtures in .electron.
  await mkdir(join(stage, '.electron'), { recursive: true });
  for (const name of runtimeBundles) await cp(join('.electron', name), join(stage, '.electron', name));
  for (const path of ['dist', 'skills/relay-hub/SKILL.md', 'LICENSE']) await cp(path, join(stage, path), { recursive: true });
  await writeFile(join(stage, 'THIRD_PARTY_NOTICES.md'), await readFile('THIRD_PARTY_NOTICES.md', 'utf8') + '\n\n' + await runtimeNotices(process.cwd()));
  await writeFile(join(stage, 'package.json'), JSON.stringify({ name: pkg.name, productName: 'Relay', version: pkg.version, main: pkg.main, license: pkg.license }));
}

async function verifyApp(app) {
  signCheck(app);
  const resources = join(app, 'Contents', 'Resources');
  const keyCheck = await stat(join(app, 'Contents', 'MacOS', 'relay-key-check'));
  if (!keyCheck.isFile() || !(keyCheck.mode & 0o111)) throw new Error('Missing keyboard shortcut check.');
  for (const name of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) {
    if (!(await stat(join(resources, name))).size) throw new Error('Missing platform notices: ' + name);
  }
  const files = listPackage(join(resources, 'app.asar'), { isPack: false });
  for (const required of ['dist/index.html', 'skills/relay-hub/SKILL.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md', ...runtimeBundles.map(name => '.electron/' + name)]) {
    if (!files.includes('/' + required)) throw new Error('App is missing ' + required);
  }
  for (const name of files) {
    if (name.startsWith('/.electron/') && !runtimeBundles.includes(name.slice('/.electron/'.length))) throw new Error('Unexpected packaged script: ' + name);
    if (/\.map$|\.DS_Store$|\/\.env(?:$|\.)/.test(name)) throw new Error('Unexpected local file: ' + name);
  }
  for (const name of ['cli.cjs', 'mcp.cjs']) {
    const installed = await readFile(join(resources, 'app.asar.unpacked', '.electron', name));
    if (!installed.equals(await readFile(join('.electron', name)))) throw new Error('Packaged tool mismatch: ' + name);
  }
  const launcher = join(resources, 'relay-mcp');
  if (!(await stat(launcher)).isFile() || !((await stat(launcher)).mode & 0o111) || !(await readFile(launcher)).equals(await readFile('scripts/relay-mcp'))) throw new Error('Invalid MCP launcher.');
  if (!(await readFile(join(resources, 'relay.icns'))).equals(await readFile('assets/app/relay.icns'))) throw new Error('Invalid app icon.');
}

async function prepareApp(temp) {
  const stage = join(temp, 'staging');
  await stageApp(stage);
  const [path] = await packager({
    dir: stage, name: 'Relay', platform: 'darwin', arch: process.arch, out: join(temp, 'product'),
    electronVersion: pkg.devDependencies.electron, appBundleId: 'dev.relay.agenthub',
    icon: 'assets/app/relay.icns', extendInfo: { CFBundleIconFile: 'relay.icns' },
    appCopyright: '2026 Relay contributors', asar: { unpack: '{cli,mcp}.cjs' },
  });
  const app = join(path, 'Relay.app');
  // Packager normally puts Electron's notices beside the app. Finder copies only the bundle.
  for (const name of ['LICENSE', 'LICENSES.chromium.html']) {
    await cp(join(path, name), join(app, 'Contents/Resources', name === 'LICENSE' ? 'LICENSE.electron.txt' : name));
  }
  const launcher = join(app, 'Contents/Resources/relay-mcp');
  await cp('scripts/relay-mcp', launcher);
  await chmod(launcher, 0o755);
  const keyCheck = join(app, 'Contents', 'MacOS', 'relay-key-check');
  await cp('.electron/relay-key-check', keyCheck);
  await chmod(keyCheck, 0o755);
  if (distribution) {
    const { sign } = await import('@electron/osx-sign');
    await sign({
      app, platform: 'darwin', identity: mode.identity, type: 'distribution',
      optionsForFile: () => ({ hardenedRuntime: true, entitlements: ['com.apple.security.cs.allow-jit'] }),
    });
  } else {
    run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', '--preserve-metadata=entitlements,requirements,flags,runtime', app]);
  }
  await verifyApp(app);
  if (distribution) {
    const submission = join(temp, 'Relay-submission.zip');
    archive(app, submission);
    notarize(submission, app, mode.profile);
    await verifyApp(app);
    assess(app);
  }
  return app;
}

async function mounted(file, mount, readOnly, work) {
  execFileSync('/usr/bin/hdiutil', ['attach', ...(readOnly ? ['-readonly'] : []), '-nobrowse', '-mountpoint', mount, file], { stdio: 'ignore' });
  try { await work(); }
  finally { execFileSync('/usr/bin/hdiutil', ['detach', mount], { stdio: 'ignore' }); }
}

async function buildDisk(app, temp, disk) {
  const diskRoot = join(temp, 'disk');
  const mount = join(temp, 'mounted');
  const writable = join(temp, 'Relay-writable.dmg');
  await mkdir(mount);
  await mkdir(join(diskRoot, '.background'), { recursive: true });
  run('/usr/bin/ditto', [app, join(diskRoot, 'Relay.app')]);
  await symlink('/Applications', join(diskRoot, 'Applications'));
  await cp('assets/app/dmg-background.tiff', join(diskRoot, '.background/installer.tiff'));
  await cp('assets/app/relay.icns', join(diskRoot, '.VolumeIcon.icns'));
  run('/usr/bin/hdiutil', ['create', '-volname', `Relay ${pkg.version}`, '-srcfolder', diskRoot, '-format', 'UDRW', '-ov', writable]);
  await rm(diskRoot, { recursive: true });
  await mounted(writable, mount, false, async () => {
    execFileSync('/usr/bin/osascript', ['scripts/dmg-layout.applescript', pathToFileURL(resolve(mount) + '/').href], { stdio: 'inherit', timeout: 60000 });
    if (!(await stat(join(mount, '.DS_Store'))).size) throw new Error('Finder did not save its layout.');
    await cp('assets/app/relay.icns', join(mount, '.VolumeIcon.icns'));
    run('/usr/bin/xcrun', ['SetFile', '-a', 'C', mount]);
  });
  run('/usr/bin/hdiutil', ['convert', writable, '-format', 'UDZO', '-ov', '-o', disk]);
  await rm(writable);
  if (distribution) {
    run('/usr/bin/codesign', ['--sign', mode.identity, '--timestamp', disk]);
    notarize(disk, disk, mode.profile);
    run('/usr/bin/codesign', ['--verify', '--strict', disk]);
    assess(disk, true);
  }
  run('/usr/bin/hdiutil', ['verify', disk]);
  await mounted(disk, mount, true, async () => {
    const visible = (await readdir(mount)).filter(n => !n.startsWith('.')).sort();
    if (visible.join(',') !== 'Applications,Relay.app') throw new Error('Unexpected items on the disk image.');
    await verifyApp(join(mount, 'Relay.app'));
    if (!(await readFile('assets/app/relay.icns')).equals(await readFile(join(mount, '.VolumeIcon.icns')))) throw new Error('Invalid volume icon.');
    if (execFileSync('/usr/bin/xcrun', ['GetFileInfo', '-aC', mount], { encoding: 'utf8' }).trim() !== '1') throw new Error('The DMG lost its custom volume icon flag.');
    if (await readlink(join(mount, 'Applications')) !== '/Applications') throw new Error('Installer destination is not Applications.');
    if (!(await stat(join(mount, '.DS_Store'))).size) throw new Error('The DMG lost its Finder layout.');
    if (!(await readFile('assets/app/dmg-background.tiff')).equals(await readFile(join(mount, '.background/installer.tiff')))) throw new Error('Installer background mismatch.');
  });
}

const temp = await mkdtemp('/private/tmp/relay-packaging-');
try {
  const app = await prepareApp(temp);
  const product = join(temp, 'product');
  const names = [basename(resolve(app, '..'))];
  if (mode.type !== 'app') {
    const zip = join(product, filename + '.zip');
    const disk = join(product, filename + '.dmg');
    archive(app, zip);
    const extracted = join(temp, 'unpacked');
    run('/usr/bin/ditto', ['-x', '-k', zip, extracted]);
    await verifyApp(join(extracted, 'Relay.app'));
    await rm(extracted, { recursive: true });
    await buildDisk(app, temp, disk);
    for (const path of [zip, disk]) {
      await writeFile(path + '.sha256', await checksum(path));
      names.push(basename(path), basename(path) + '.sha256');
    }
  }
  await mkdir(destination, { recursive: true });
  await deliver(product, destination, names);
  console.log(distribution ? 'Developer ID build verified.' : 'Local build only. This copy is ad-hoc signed.');
  console.log(names.map(name => join(destination, name)).join('\n'));
} finally {
  // Never recurse into an attached disk if macOS declined to unmount it.
  const mount = await stat(join(temp, 'mounted')).catch(() => undefined);
  if (mount && mount.dev !== (await stat(temp)).dev) console.warn('Eject the temporary disk before cleaning ' + temp);
  else await rm(temp, { recursive: true, force: true });
}
