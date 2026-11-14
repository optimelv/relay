import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createNativePluginInstaller } from '../server/native-plugins.js';
import { createHub } from '../server/hub.js';
import { fingerprint } from '../server/files.js';

async function fixture(newMarketplace = false, options: { traversal?: boolean; concurrentConfig?: boolean; concurrentComment?: boolean; failNative?: boolean; missingCache?: boolean; symlinkCache?: boolean } = {}) {
  const base = await mkdtemp(join(tmpdir(), 'relay-native-plugin-test-')); const home = join(base, 'home'); const root = join(base, 'market');
  const plugin = join(root, 'plugins', 'hello'); const codexHome = join(home, '.codex'); const config = join(codexHome, 'config.toml'); const installedPath = join(codexHome, 'plugins/cache/test-market/hello/1.0.0');
  await mkdir(plugin, { recursive: true }); await mkdir(codexHome, { recursive: true }); await mkdir(join(root, '.agents/plugins'), { recursive: true });
  await mkdir(join(plugin, '.codex-plugin'));
  await writeFile(join(plugin, 'plugin.json'), JSON.stringify({ name: 'hello', version: '1.0.0' })); await writeFile(join(plugin, 'README.md'), 'Native plugin fixture.');
  await writeFile(join(plugin, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'hello', version: '1.0.0' }));
  await writeFile(join(root, '.agents/plugins/marketplace.json'), JSON.stringify({ name: 'test-market', plugins: [{ name: 'hello', source: { source: 'local', path: './plugins/hello' } }] }));
  await writeFile(config, '# Preserve unrelated user settings.\n');
  const previous = process.env.CODEX_HOME; process.env.CODEX_HOME = codexHome;
  const calls: string[][] = []; let installed = false;
  const installer = createNativePluginInstaller({ home, dataDir: join(base, 'data'), sourceFetcher: async () => ({ root, repository: 'https://github.com/acme/plugins', revision: 'a'.repeat(40), subpath: '', cleanup: async () => {} }),
    run: async args => {
      calls.push(args);
      if (args[1] === 'marketplace' && args[2] === 'list') return { marketplaces: newMarketplace ? [] : [{ name: 'test-market', root }] };
      if (args[1] === 'marketplace' && args[2] === 'add') { const destination = join(codexHome, '.tmp/marketplaces/test-market'); await mkdir(join(codexHome, '.tmp/marketplaces'), { recursive: true }); await cp(root, destination, { recursive: true }); return { marketplaceName: 'test-market', installedRoot: destination }; }
      if (args[1] === 'list') { installed = Boolean(await readFile(join(installedPath, 'plugin.json')).catch(() => undefined)); return { installed: installed ? [{ pluginId: 'hello@test-market' }] : [], available: [] }; }
      if (args[1] === 'add') {
        await mkdir(join(installedPath, '..'), { recursive: true }); await cp(plugin, installedPath, { recursive: true });
        await writeFile(config, `${options.concurrentComment ? '# External comment edit.\n' : '# Preserve unrelated user settings.\n'}${options.concurrentConfig ? 'model = "external-user-edit"\n' : ''}[plugins."hello@test-market"]\nenabled = true\n`);
        if (options.failNative) throw new Error('Native installer failure.');
        if (options.missingCache || options.symlinkCache) await rm(installedPath, { recursive: true });
        if (options.symlinkCache) await symlink(plugin, installedPath);
        installed = true; return { pluginId: 'hello@test-market', installedPath: options.traversal ? `${join(installedPath, '..')}/${relative(join(installedPath, '..'), plugin)}` : installedPath };
      }
      if (args[1] === 'remove') { await rm(join(installedPath, '..'), { recursive: true }); installed = false; return { pluginId: 'hello@test-market' }; }
      throw new Error(`Unexpected command: ${args.join(' ')}`);
    },
  });
  const cleanup = async () => { if (previous === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = previous; await rm(base, { recursive: true, force: true }); };
  return { base, home, root, plugin, config, installedPath, installer, calls, cleanup };
}

test('native plugin preview is read-only; add installs the exact reviewed complete payload and remove uses native identity', async () => {
  const f = await fixture();
  try {
    const before = await readFile(f.config, 'utf8'); const pin = await f.installer.preview({ pluginId: 'hello@test-market' });
    assert.equal(pin.view.kind, 'plugin'); assert.equal(pin.view.canApply, true); assert.equal(await readFile(f.config, 'utf8'), before);
    assert.deepEqual(pin.targets.map(target => target.path), [f.config, join(f.installedPath, '..')]);
    assert.ok(f.calls.every(args => args[1] !== 'add'));
    await f.installer.apply(pin); assert.equal(await readFile(join(f.installedPath, 'README.md'), 'utf8'), 'Native plugin fixture.');
    const duplicate = await f.installer.preview({ pluginId: 'hello@test-market' }); assert.equal(duplicate.view.canApply, false);
    const remove = await f.installer.previewRemove('hello@test-market'); assert.equal(remove.view.kind, 'remove'); await f.installer.apply(remove);
    assert.deepEqual(f.calls.at(-1), ['plugin', 'remove', 'hello@test-market', '--json']);
    await assert.rejects(readFile(join(f.installedPath, 'README.md')), { code: 'ENOENT' });
  } finally { await f.cleanup(); }
});

test('native plugin source/config changes block apply and external unpinnable plugin sources block preview', async () => {
  const f = await fixture();
  try {
    const pin = await f.installer.preview({ pluginId: 'hello@test-market' }); await writeFile(f.config, '# Changed after review.');
    await assert.rejects(f.installer.apply(pin), /changed after review/);
    const sourcePin = await f.installer.preview({ pluginId: 'hello@test-market' }); await writeFile(join(f.plugin, 'README.md'), 'Locally changed source.');
    await assert.rejects(f.installer.apply(sourcePin), /source changed after review/);
    assert.ok(f.calls.every(args => args[1] !== 'add'));
    await writeFile(join(f.root, '.agents/plugins/marketplace.json'), JSON.stringify({ name: 'test-market', plugins: [{ name: 'hello', source: { source: 'git-subdir', url: 'https://github.com/acme/other', path: './plugin' } }] }));
    await assert.rejects(f.installer.preview({ pluginId: 'hello@test-market' }), /cannot pin yet/);
    await assert.rejects(f.installer.preview({ pluginId: '../hello@test-market' }), /exact plugin-name/);
  } finally { await f.cleanup(); }
});

test('new GitHub marketplace registration pins the reviewed commit and includes its own cache in undo targets', async () => {
  const f = await fixture(true);
  try {
    const pin = await f.installer.preview({ pluginId: 'hello@test-market', marketplaceSource: 'https://github.com/acme/plugins' });
    assert.equal(pin.targets.length, 3); assert.equal(pin.targets[2]!.before, 'absent');
    assert.ok(f.calls.every(args => args[2] !== 'add'));
    await f.installer.apply(pin);
    assert.deepEqual(f.calls.find(args => args[1] === 'marketplace' && args[2] === 'add'), ['plugin', 'marketplace', 'add', 'https://github.com/acme/plugins', '--ref', 'a'.repeat(40), '--json']);
  } finally { await f.cleanup(); }
});

test('shared native plugin apply/undo journals configuration and whole cache, removal undo and stale-cache protection', async () => {
  const f = await fixture(); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    const agents = { inventory: async () => ({ agents: [], warnings: [], installations: await fingerprint(f.installedPath) === 'absent' ? [] : [{ id: 'native-hello', agent: 'codex' as const, name: 'hello@test-market', description: 'Codex plugin', path: f.installedPath, scope: 'plugin' as const, enabled: true, pluginId: 'hello@test-market', readOnlyReason: 'Plugin files are managed by Codex.' }] }), modeTarget: () => ({ path: f.config, scopeLabel: 'Codex configuration', warnings: [] }), setMode: async () => {} };
    hub = await createHub({ home: f.home, dataDir: join(f.base, 'hub'), agents, nativePlugins: f.installer });
    const originalConfig = await readFile(f.config, 'utf8');
    const preview = await hub.previewNativePlugin({ pluginId: 'hello@test-market' }); assert.equal(preview.kind, 'plugin'); const applied = await hub.applyPlan(preview.id);
    assert.equal(applied.message, 'Native plugin installed.'); assert.ok(applied.undoId);
    assert.equal(applied.snapshot.packages[0]!.skillCount, 0); assert.equal(applied.snapshot.packages[0]!.grouping, 'plugin');
    const installedConfig = await readFile(f.config, 'utf8');
    const mode = await hub.previewAction({ installationId: 'native-hello', action: 'mode', mode: 'off', settingScope: 'user' });
    assert.equal(mode.kind, 'mode'); assert.equal(mode.canApply, true);
    assert.equal(await readFile(f.config, 'utf8'), installedConfig); await hub.discardPlan(mode.id);
    const removal = await hub.previewAction({ installationId: 'native-hello', action: 'remove' }); assert.equal(removal.kind, 'remove'); const removed = await hub.applyPlan(removal.id);
    assert.equal(removed.message, 'Native plugin removed.'); assert.ok(removed.undoId);
    assert.deepEqual(f.calls.find(args => args[1] === 'remove'), ['plugin', 'remove', 'hello@test-market', '--json']);
    assert.equal(await fingerprint(f.installedPath), 'absent'); await hub.undo(removed.undoId!);
    assert.equal(await readFile(f.config, 'utf8'), installedConfig);
    assert.equal(await readFile(join(f.installedPath, 'README.md'), 'utf8'), 'Native plugin fixture.');
    await writeFile(join(f.installedPath, 'README.md'), 'Changed by another client.');
    await assert.rejects(hub.undo(applied.undoId!), /Files changed since/);
    await writeFile(join(f.installedPath, 'README.md'), 'Native plugin fixture.');
    await hub.undo(applied.undoId!);
    assert.equal(await readFile(f.config, 'utf8'), originalConfig); assert.equal(await fingerprint(f.installedPath), 'absent');
    const discarded = await hub.previewNativePlugin({ pluginId: 'hello@test-market' }); await hub.discardPlan(discarded.id);
    await assert.rejects(hub.applyPlan(discarded.id), /unavailable/);
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('native install output cannot escape its reviewed cache through a path with parent segments', async () => {
  const f = await fixture(false, { traversal: true });
  try { const pin = await f.installer.preview({ pluginId: 'hello@test-market' }); await assert.rejects(f.installer.apply(pin), /unexpected identity or destination/); }
  finally { await f.cleanup(); }
});

test('native install cannot claim success for a missing or symlinked cache', async () => {
  for (const options of [{ missingCache: true }, { symlinkCache: true }]) {
    const f = await fixture(false, options);
    try { const pin = await f.installer.preview({ pluginId: 'hello@test-market' }); await assert.rejects(f.installer.apply(pin), /cache is missing|Symlinked path/); }
    finally { await f.cleanup(); }
  }
});

test('portable-only manifests block before installation on the verified compatibility-only native host', async () => {
  const f = await fixture();
  try {
    await rm(join(f.plugin, '.codex-plugin'), { recursive: true });
    await assert.rejects(f.installer.preview({ pluginId: 'hello@test-market' }), /compatibility manifest/);
    assert.ok(f.calls.every(args => args[1] !== 'add'));
  } finally { await f.cleanup(); }
});

for (const failNative of [true, false]) test(`native ${failNative ? 'failure' : 'successful call'} preserves unrelated concurrent configuration and offers no whole-file undo`, async () => {
  const f = await fixture(false, { concurrentConfig: true, failNative }); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    hub = await createHub({ home: f.home, dataDir: join(f.base, 'hub'), agents: { inventory: async () => ({ agents: [], installations: [], warnings: [] }), modeTarget: () => ({ scopeLabel: '', warnings: [] }), setMode: async () => {} }, nativePlugins: f.installer });
    const plan = await hub.previewNativePlugin({ pluginId: 'hello@test-market' });
    await assert.rejects(hub.applyPlan(plan.id), /Changed Codex configuration was preserved/);
    assert.match(await readFile(f.config, 'utf8'), /model = "external-user-edit"/);
    assert.equal(await fingerprint(f.installedPath), 'absent');
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('native success preserves concurrent comment-only configuration edits before offering undo', async () => {
  const f = await fixture(false, { concurrentComment: true }); let hub: Awaited<ReturnType<typeof createHub>> | undefined;
  try {
    hub = await createHub({ home: f.home, dataDir: join(f.base, 'hub'), agents: { inventory: async () => ({ agents: [], installations: [], warnings: [] }), modeTarget: () => ({ scopeLabel: '', warnings: [] }), setMode: async () => {} }, nativePlugins: f.installer });
    const plan = await hub.previewNativePlugin({ pluginId: 'hello@test-market' });
    await assert.rejects(hub.applyPlan(plan.id), /Changed Codex configuration was preserved/);
    assert.match(await readFile(f.config, 'utf8'), /External comment edit/);
  } finally { await hub?.dispose(); await f.cleanup(); }
});

test('the native subprocess uses the same isolated Codex home as its reviewed paths', async () => {
  const f = await fixture();
  try {
    delete process.env.CODEX_HOME;
    const executable = join(f.base, 'codex-fixture'); const marker = join(f.base, 'invoked-home.txt');
    await writeFile(executable, `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(marker)}, process.env.CODEX_HOME || 'unset');\nconsole.log(JSON.stringify({marketplaces:[]}));\n`, { mode: 0o700 });
    const installer = createNativePluginInstaller({ home: f.home, dataDir: join(f.base, 'hub'), codexCommand: executable });
    await assert.rejects(installer.preview({ pluginId: 'hello@test-market' }), /not configured/);
    assert.equal(await readFile(marker, 'utf8'), join(f.home, '.codex'));
  } finally { await f.cleanup(); }
});
