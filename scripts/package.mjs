import { chmod, cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { packager } from '@electron/packager';
// Electron's Node runtime otherwise treats existing .asar files as virtual directories.
process.noAsar = true;
const stage = 'release/staging';
await rm(stage, { recursive: true, force: true });
await mkdir(stage, { recursive: true });
for (const path of ['dist', '.electron', 'skills/relay-hub', 'LICENSE', 'THIRD_PARTY_NOTICES.md']) await cp(path, join(stage, path), { recursive: true });
await rm(join(stage, '.electron/browser-preview.cjs'), { force: true });
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
await writeFile(join(stage, 'package.json'), JSON.stringify({ name: pkg.name, productName: 'Relay', version: pkg.version, main: pkg.main, license: pkg.license }));
// An unsuccessful rebuild must not partially delete the current app.
// iCloud adds Finder metadata to .app folders; seal outside its file-provider directory.
const output = await mkdtemp('/private/tmp/relay-packaging-');
const paths = await packager({ dir: stage, name: 'Relay', platform: 'darwin', arch: process.arch, out: output, electronVersion: pkg.devDependencies.electron, appBundleId: 'dev.relay.agenthub', icon: 'assets/app/relay.icns', extendInfo: { CFBundleIconFile: 'relay.icns' }, appCopyright: '2026 Relay contributors', asar: { unpack: '{cli,mcp}.cjs' }, download: { cacheRoot: '/private/tmp/relay-electron-cache' } });
const completed = [];
for (const path of paths) {
  const appPath = join(path, 'Relay.app');
  const launcher = join(appPath, 'Contents/Resources/relay-mcp');
  await cp('scripts/relay-mcp', launcher);
  await chmod(launcher, 0o755);
  // Packaging replaces sealed resources; rebuild their local signature before replacing the old build.
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', '--preserve-metadata=entitlements,requirements,flags,runtime', appPath], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' });
  const archive = join('release', `Relay-${pkg.version}-macos-${process.arch}.zip`);
  const pendingArchive = `${archive}.pending-${process.pid}`;
  execFileSync('ditto', ['-c', '-k', '--norsrc', '--keepParent', appPath, pendingArchive], { stdio: 'inherit' });
  // The mounted installer carries the same Relay icon as the app.
  const diskRoot = join(output, `disk-${process.arch}`);
  await mkdir(diskRoot);
  await cp(appPath, join(diskRoot, 'Relay.app'), { recursive: true, verbatimSymlinks: true });
  execFileSync('codesign', ['--verify', '--deep', '--strict', join(diskRoot, 'Relay.app')], { stdio: 'inherit' });
  await symlink('/Applications', join(diskRoot, 'Applications'));
  await cp('assets/app/relay.icns', join(diskRoot, '.VolumeIcon.icns'));
  const diskImage = join('release', `Relay-${pkg.version}-macos-${process.arch}.dmg`);
  const pendingDisk = `${diskImage}.pending-${process.pid}.dmg`;
  const writableDisk = join(output, 'Relay-writable.dmg');
  const mount = join(output, 'mounted'); await mkdir(mount);
  execFileSync('hdiutil', ['create', '-volname', 'Relay', '-srcfolder', diskRoot, '-format', 'UDRW', '-ov', writableDisk], { stdio: 'inherit' });
  execFileSync('hdiutil', ['attach', '-nobrowse', '-mountpoint', mount, writableDisk], { stdio: 'ignore' });
  try {
    // srcfolder does not preserve the source directory's custom-volume flag.
    execFileSync('/Library/Developer/CommandLineTools/usr/bin/SetFile', ['-a', 'C', mount]);
  } finally { execFileSync('hdiutil', ['detach', mount], { stdio: 'ignore' }); }
  execFileSync('hdiutil', ['convert', writableDisk, '-format', 'UDZO', '-ov', '-o', pendingDisk], { stdio: 'inherit' });
  // Check the delivered image, not only the pre-image staging directory.
  execFileSync('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, pendingDisk], { stdio: 'ignore' });
  try {
    execFileSync('codesign', ['--verify', '--deep', '--strict', join(mount, 'Relay.app')], { stdio: 'inherit' });
    const expectedIcon = await readFile('assets/app/relay.icns');
    for (const iconPath of ['.VolumeIcon.icns', 'Relay.app/Contents/Resources/relay.icns']) {
      if (!expectedIcon.equals(await readFile(join(mount, iconPath)))) throw new Error(`Packaged icon mismatch: ${iconPath}`);
    }
    if (execFileSync('/Library/Developer/CommandLineTools/usr/bin/GetFileInfo', ['-aC', mount], { encoding: 'utf8' }).trim() !== '1') throw new Error('The DMG lost its custom volume icon flag.');
  } finally { execFileSync('hdiutil', ['detach', mount], { stdio: 'ignore' }); }
  const target = join('release', basename(path));
  const backup = `${target}.previous-${process.pid}`;
  let previous = false;
  try { await rename(target, backup); previous = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  try { await rename(path, target); }
  catch (error) { if (previous) await rename(backup, target); throw error; }
  completed.push(target);
  await rename(pendingArchive, archive);
  await rename(pendingDisk, diskImage);
  await writeFile(`${diskImage}.sha256`, `${createHash('sha256').update(await readFile(diskImage)).digest('hex')}  ${basename(diskImage)}\n`);
  await writeFile(`${archive}.sha256`, `${createHash('sha256').update(await readFile(archive)).digest('hex')}  ${basename(archive)}\n`);
  if (previous) await rm(backup, { recursive: true, force: true, maxRetries: 3 }).catch(() => console.warn(`Previous generated app retained at ${backup}`));
}
await rm(output, { recursive: true, force: true });
await rm(stage, { recursive: true, force: true });
console.log(completed.join('\n'));
