import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runtimeNotices } from './package-licenses.mjs';

const notices = await runtimeNotices(process.cwd());
for (const name of ['react', '@base-ui/react', 'yaml', 'diff', 'zod', '@modelcontextprotocol/client']) {
  assert.ok(notices.includes(`## ${name} `), `Missing bundled dependency: ${name}`);
}
for (const author of ['Meta Platforms', 'Eemeli Aro', 'Kevin Decker', 'Colin McDonnell']) assert.ok(notices.includes(author), `Missing copyright: ${author}`);
assert.ok(!notices.includes('## @electron/packager '), 'Build tooling should not enter runtime notices');
const fixture = await mkdtemp('/private/tmp/relay-license-test-');
try {
  await mkdir(join(fixture, 'node_modules/example'), { recursive: true });
  await mkdir(join(fixture, '.electron'));
  await writeFile(join(fixture, '.electron/bundle-inputs.json'), '[]');
  await writeFile(join(fixture, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/example': { version: '1.0.0' } } }));
  await writeFile(join(fixture, 'node_modules/example/package.json'), JSON.stringify({ name: 'example', version: '1.0.0' }));
  await assert.rejects(runtimeNotices(fixture), /Missing runtime license text/);
  await writeFile(join(fixture, 'node_modules/example/LICENSE'), 'Example license');
  assert.ok((await runtimeNotices(fixture)).includes('Example license'));
  await writeFile(join(fixture, 'node_modules/example/package.json'), JSON.stringify({ name: 'example', version: '2.0.0' }));
  await assert.rejects(runtimeNotices(fixture), /does not match lockfile/);
} finally { await rm(fixture, { recursive: true, force: true }); }
console.log('Runtime dependency license coverage passed.');
