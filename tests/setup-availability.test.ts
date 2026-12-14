import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createAgentSetup } from '../server/agent-setup.js';

test('unpackaged setup detects installed agents without advertising a missing MCP launcher', async () => {
  const home = await mkdtemp(join(tmpdir(), 'relay-launcher-'));
  const setup = createAgentSetup({ home, launcher: join(home, 'no-launcher'), bundledMcp: join(home, 'mcp.cjs'), command: () => '/usr/bin/true', env: { HOME: home } });
  try {
    assert.deepEqual((await setup.status()).map(row => [row.installed, row.tools]), [[true, 'not-packaged'], [true, 'not-packaged']]);
  } finally { setup.dispose(); await rm(home, { recursive: true, force: true }); }
});

for (const kind of ['disk image', 'AppTranslocation']) {
  test(`MCP setup never registers the temporary launcher from ${kind}`, async () => {
    const home = await mkdtemp(join(tmpdir(), 'relay-installer-'));
    const root = join(home, kind);
    const launcher = join(root, 'Relay.app/Contents/Resources/relay-mcp');
    const setup = createAgentSetup({ home, launcher, bundledMcp: join(home, 'mcp.cjs'), command: () => '/usr/bin/true', env: { HOME: home } });
    try {
      await mkdir(dirname(launcher), { recursive: true });
      await writeFile(launcher, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      if (kind === 'disk image') {
        await mkdir(join(root, '.background'));
        await writeFile(join(root, '.background/installer.tiff'), 'fixture');
      }
      assert.deepEqual((await setup.status()).map(row => row.tools), ['installer', 'installer']);
      for (const agent of ['codex', 'claude'] as const) {
        for (const action of ['enable', 'test'] as const) await assert.rejects(setup.apply(agent, action), /Applications/);
      }
    } finally { setup.dispose(); await rm(home, { recursive: true, force: true }); }
  });
}
