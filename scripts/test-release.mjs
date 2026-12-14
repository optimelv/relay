import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { packagingMode, deliver, checksum } from './release-support.mjs';

test('local packaging has no credential or submission path and distribution never falls back to local', () => {
  const env = { RELAY_SIGN_IDENTITY: 'Developer ID Application: Example (ABCD123456)', RELAY_NOTARY_PROFILE: 'qa' };
  assert.deepEqual(packagingMode([], env), { type: 'local' });
  assert.deepEqual(packagingMode(['--app-only'], env), { type: 'app' });
  assert.throws(() => packagingMode(['--distribution'], {}), /Developer ID/);
  assert.throws(() => packagingMode(['--distribution'], { ...env, RELAY_SIGN_IDENTITY: '-' }), /Developer ID/);
  assert.throws(() => packagingMode(['--distribution'], { ...env, RELAY_NOTARY_PROFILE: '' }), /Developer ID/);
  assert.throws(() => packagingMode(['--distribution', '--app-only'], env), /Expected/);
  assert.equal(packagingMode(['--distribution'], env).type, 'distribution');
});

test('Finder artwork matches the window, icon positions and Retina point size', async () => {
  const script = await readFile(new URL('./dmg-layout.applescript', import.meta.url), 'utf8');
  // A mounted previous release has the same volume name as the staging disk.
  assert.match(script, /first disk whose URL is mountURL/);
  assert.doesNotMatch(script, /POSIX file .* as text/);
  assert.match(script, /bounds of container window to \{140, 120, 844, 596\}/);
  assert.match(script, /icon size of viewOptions to 128/);
  assert.match(script, /position of item "Relay.app" to \{190, 201\}/);
  assert.match(script, /position of item "Applications" to \{514, 201\}/);
  if (process.platform !== 'darwin') return;
  const { stdout, stderr } = await promisify(execFile)('/usr/bin/tiffutil', ['-info', 'assets/app/dmg-background.tiff']);
  const frames = (stdout + stderr).split('Directory at ').slice(1);
  assert.equal(frames.length, 2);
  for (const [i, info] of frames.entries()) {
    const scale = i + 1;
    assert.ok(info.includes(`Image Width: ${704 * scale} Image Length: ${476 * scale}`));
    assert.ok(info.includes(`Resolution: ${72 * scale}, ${72 * scale}`));
  }
});

test('delivery requires a complete artifact set, replaces only named products and writes portable checksums', async () => {
  const base = await mkdtemp(join(tmpdir(), 'relay-delivery-'));
  const ready = join(base, 'ready');
  try {
    await mkdir(ready);
    await writeFile(join(base, 'a'), 'old');
    await writeFile(join(ready, 'a'), 'abc');
    await writeFile(join(base, 'keep'), 'user');
    await assert.rejects(deliver(ready, base, ['a', 'missing']), /ENOENT/);
    await assert.rejects(deliver(ready, base, ['../keep']), /Invalid/);
    assert.equal(await readFile(join(base, 'a'), 'utf8'), 'old');
    await deliver(ready, base, ['a']);
    assert.equal(await readFile(join(base, 'keep'), 'utf8'), 'user');
    assert.equal(await checksum(join(base, 'a')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  a\n');
  } finally { await rm(base, { recursive: true, force: true }); }
});
