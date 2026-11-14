import assert from 'node:assert/strict';
import test from 'node:test';
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createAgentUpdater, newerVersion, parseAgentVersion, type AgentRuntime } from '../server/agent-updates.js';
import { createHub } from '../server/hub.js';

async function fixture(agent: 'codex' | 'claude' = 'codex', method: 'npm' | 'native' | 'brew' | 'unknown' = 'npm', claudeCask = 'claude-code') {
  const base = await mkdtemp('/private/tmp/relay-cli-update-'); const home = join(base, 'home'); const prefix = join(base, 'prefix');
  let version = agent === 'codex' ? '0.160.0' : '2.1.287'; let latestVersion = agent === 'codex' ? '0.162.1' : '2.1.296';
  const pkg = agent === 'codex' ? '@openai/codex' : '@anthropic-ai/claude-code';
  const command = method === 'native' ? join(home, '.local', 'bin', 'claude') : join(prefix, 'bin', agent);
  let target = method === 'npm' ? join(prefix, 'lib', 'node_modules', pkg, 'bin', `${agent}.js`)
    : method === 'native' ? join(home, '.local', 'share', 'claude', 'versions', version)
    : method === 'brew' ? join(prefix, 'Caskroom', agent === 'codex' ? 'codex' : claudeCask, version, agent) : join(prefix, 'custom', agent);
  const manifestPath = join(prefix, 'lib', 'node_modules', pkg, 'package.json'); const settingsPath = join(home, '.claude', 'settings.json');
  const calls: Array<{ command: string; args: string[] }> = []; let latestChecks = 0; let mutationCode = 0; let mutate = true; let clock = 0; let broken = false;
  const stages: string[] = []; let preflightCode = 0; let stagedVersion: string | undefined; let stagedAvailable = true; let duringPreflight: (() => Promise<void>) | undefined;
  const stagedReleases = new Map<string, string>();
  async function executable(path: string) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, '# fixture executable\n'); await chmod(path, 0o755); }
  await executable(target); await mkdir(dirname(command), { recursive: true }); await symlink(target, command);
  await executable(join(prefix, 'bin', 'node')); await executable(join(prefix, 'bin', 'npm')); await executable(join(prefix, 'bin', 'brew'));
  if (method === 'npm') { await writeFile(manifestPath, JSON.stringify({ name: pkg, version })); }
  const environment = {
    home, path: join(prefix, 'bin'), platform: 'darwin', arch: 'arm64', codexCommand: agent === 'codex' ? command : join(base, 'missing-codex'), claudeCommand: agent === 'claude' ? command : join(base, 'missing-claude'), claudeConfigDir: join(home, '.claude'), managedSettingsPath: join(base, 'managed.json'), now: () => clock,
    latest: async (_runtime: AgentRuntime) => { latestChecks++; return latestVersion; },
    run: async (cmd: string, args: string[]) => {
      calls.push({ command: cmd, args });
      if (args[0] === '--version' && cmd !== command) return { stdout: stagedReleases.get(cmd) || '', stderr: '', code: 0 };
      if (args[0] === '--version') return broken ? { stdout: '', stderr: 'Missing optional dependency @openai/codex-darwin-arm64. Reinstall Codex: npm install -g @openai/codex@latest', code: 1 } : { stdout: `${agent === 'codex' ? 'codex-cli ' : ''}${version}${agent === 'claude' ? ' (Claude Code)' : ''}`, stderr: '', code: 0 };
      if (args[0] === 'prefix') return { stdout: prefix, stderr: '', code: 0 };
      if (args[0] === 'info') return { stdout: JSON.stringify({ casks: [{ token: agent === 'codex' ? 'codex' : claudeCask, installed: version, tap: 'homebrew/cask' }] }), stderr: '', code: 0 };
      if (args[0] === 'install' && !args.includes('--global')) {
        const stage = args[args.indexOf('--prefix') + 1]; assert.equal((await lstat(stage)).mode & 0o777, 0o700); stages.push(stage);
        if (!preflightCode && stagedAvailable) { const stagedCommand = join(stage, 'node_modules', '.bin', agent); await executable(stagedCommand); stagedReleases.set(stagedCommand, stagedVersion ?? latestVersion); }
        await duringPreflight?.();
        return { stdout: '', stderr: preflightCode ? 'fixture secret token=do-not-expose' : '', code: preflightCode };
      }
      if (mutate) {
        version = latestVersion; broken = false;
        if (method === 'npm') await writeFile(manifestPath, JSON.stringify({ name: pkg, version }));
        if (method === 'native') { await rm(command); target = join(home, '.local', 'share', 'claude', 'versions', version); await executable(target); await symlink(target, command); }
      }
      return { stdout: '', stderr: mutationCode ? 'fixture secret token=do-not-expose' : '', code: mutationCode };
    },
  };
  const updater = createAgentUpdater(environment);
  return { base, home, prefix, command, target, manifestPath, settingsPath, calls, stages, environment, updater, close: () => rm(base, { recursive: true, force: true }), get version() { return version; }, get latestChecks() { return latestChecks; }, set latestVersion(value: string) { latestVersion = value; }, set mutationCode(value: number) { mutationCode = value; }, set mutate(value: boolean) { mutate = value; }, set broken(value: boolean) { broken = value; }, set preflightCode(value: number) { preflightCode = value; }, set stagedVersion(value: string) { stagedVersion = value; }, set stagedAvailable(value: boolean) { stagedAvailable = value; }, onPreflight: (hook: () => Promise<void>) => { duringPreflight = hook; }, advance: () => { clock += 60 * 60 * 1000; } };
}

test('CLI versions compare real SemVer including prereleases without accepting prose', () => {
  assert.equal(parseAgentVersion('codex-cli 0.160.0'), '0.160.0'); assert.equal(parseAgentVersion('2.1.296 (Claude Code)'), '2.1.296');
  assert.equal(newerVersion('0.162.1', '0.160.0'), true); assert.equal(newerVersion('2.1.2', '2.1.10'), false);
  assert.equal(newerVersion('1.0.0-alpha.10', '1.0.0-alpha.2'), true); assert.equal(newerVersion('1.0.0', '1.0.0-alpha.2'), true); assert.equal(newerVersion('1.0.0-alpha', '1.0.0'), false);
  assert.equal(newerVersion('latest', '1.0.0'), false);
});
test('actual npm receipt and prefix produce an exact upgrade, refreshed version and hourly cache', async () => {
  const f = await fixture(); try {
    const checked = await f.updater.check(); assert.equal(checked.codex?.available, true); assert.equal(checked.codex?.method, 'npm');
    await f.updater.check(); assert.equal(f.latestChecks, 1); f.advance(); await f.updater.check(); assert.equal(f.latestChecks, 2);
    const plan = await f.updater.preview('codex'); assert.equal(plan.view.canApply, true); assert.ok(plan.view.command?.includes('@openai/codex@0.162.1')); assert.match(plan.view.warnings[0], /cannot be undone/);
    assert.ok(plan.view.warnings.some(warning => warning.includes('existing npm registry and authentication settings') && warning.includes('does not independently verify')));
    const message = await f.updater.apply(plan.pin!); assert.match(message, /updated to 0.162.1/); assert.equal(f.updater.status().codex?.available, false);
    assert.deepEqual(f.calls.find(call => call.args[0] === 'install' && call.args.includes('--global'))?.args, ['install', '--global', '--prefix', f.prefix, '--include=optional', '@openai/codex@0.162.1']);
    assert.deepEqual(f.calls.find(call => call.args[0] === 'install')?.args, ['install', '--prefix', f.stages[0], '--include=optional', '@openai/codex@0.162.1', '@openai/codex-darwin-arm64@npm:@openai/codex@0.162.1-darwin-arm64']);
    assert.equal(f.calls.some(call => call.args.includes('--cache')), false);
    await assert.rejects(lstat(f.stages[0]), /ENOENT/);
  } finally { await f.close(); }
});

async function brokenNpmReceipt(f: Awaited<ReturnType<typeof fixture>>) {
  f.broken = true;
  await writeFile(f.manifestPath, JSON.stringify({ name: '@openai/codex', version: f.version, bin: { codex: 'bin/codex.js' }, optionalDependencies: { '@openai/codex-darwin-arm64': `npm:@openai/codex@${f.version}-darwin-arm64` } }));
}
test('a verified npm launcher with a missing optional native package can repair its current release', async () => {
  const f = await fixture(); try {
    await brokenNpmReceipt(f); f.latestVersion = f.version;
    const plan = await f.updater.preview('codex');
    assert.equal(plan.view.canApply, true); assert.equal(plan.pin?.runtime.needsRepair, true);
    assert.equal(plan.pin?.runtime.currentVersion, ''); assert.equal(plan.pin?.runtime.receiptVersion, '0.160.0');
    assert.equal(plan.view.currentVersion, 'Unavailable'); assert.match(plan.view.title, /Repair/);
    assert.match(plan.view.summary, /active CLI version is unavailable.*receipt records 0.160.0/);
    assert.equal(f.updater.status().codex?.needsRepair, true); assert.equal(f.updater.status().codex?.currentVersion, '');
    assert.match(await f.updater.apply(plan.pin!), /updated to 0.160.0/);
    assert.equal(f.updater.status().codex?.needsRepair, undefined); assert.equal(f.updater.status().codex?.currentVersion, '0.160.0');
    const call = f.calls.find(item => item.args[0] === 'install' && item.args.includes('--global'))!;
    assert.ok(call.args.includes('--include=optional')); await assert.rejects(lstat(f.stages[0]), /ENOENT/);
  } finally { await f.close(); }
});
test('installer success without a working native binary remains an error and a repair candidate', async () => {
  const f = await fixture(); try {
    await brokenNpmReceipt(f); f.latestVersion = f.version; f.mutate = false;
    const plan = await f.updater.preview('codex');
    await assert.rejects(f.updater.apply(plan.pin!), /failed verification.*Active version: unavailable/);
    assert.equal(f.updater.status().codex?.currentVersion, ''); assert.equal(f.updater.status().codex?.needsRepair, true);
    assert.equal(f.calls.filter(call => call.args[0] === 'install' && call.args.includes('--global')).length, 1);
    await assert.rejects(lstat(f.stages[0]), /ENOENT/);
  } finally { await f.close(); }
});
test('repair plans reject a changed receipt or an externally restored CLI before reinstalling', async () => {
  const f = await fixture(); try {
    await brokenNpmReceipt(f);
    const first = await f.updater.preview('codex');
    await writeFile(f.manifestPath, (await readFile(f.manifestPath, 'utf8')).replaceAll('0.160.0', '0.160.1'));
    await assert.rejects(f.updater.apply(first.pin!), /changed after review/);
    await brokenNpmReceipt(f);
    const second = await f.updater.preview('codex'); f.broken = false;
    await assert.rejects(f.updater.apply(second.pin!), /changed after review/);
    assert.equal(f.calls.some(call => call.args[0] === 'install'), false);
  } finally { await f.close(); }
});
test('failed downloads and unusable staged releases stop before touching the global CLI', async () => {
  for (const failure of ['download', 'missing', 'wrong-version']) {
    const f = await fixture(); try {
      const before = await readFile(f.manifestPath); const launcher = await readFile(f.target);
      if (failure === 'download') f.preflightCode = 1;
      else if (failure === 'missing') f.stagedAvailable = false;
      else f.stagedVersion = '0.162.0';
      const plan = await f.updater.preview('codex');
      await assert.rejects(f.updater.apply(plan.pin!), error => error instanceof Error && /preflight.*installed CLI was left unchanged/.test(error.message) && !error.message.includes('do-not-expose'));
      assert.equal(f.calls.some(call => call.args[0] === 'install' && call.args.includes('--global')), false);
      assert.deepEqual(await readFile(f.manifestPath), before); assert.deepEqual(await readFile(f.target), launcher);
      await assert.rejects(lstat(f.stages[0]), /ENOENT/);
    } finally { await f.close(); }
  }
});
test('a runtime or release change during preflight blocks the global install', async () => {
  for (const changed of ['runtime', 'release']) {
    const f = await fixture(); try {
      const plan = await f.updater.preview('codex');
      f.onPreflight(async () => { if (changed === 'runtime') await writeFile(f.target, 'external change during download'); else f.latestVersion = '0.163.0'; });
      await assert.rejects(f.updater.apply(plan.pin!), /during preflight/);
      assert.equal(f.calls.some(call => call.args[0] === 'install' && call.args.includes('--global')), false);
      await assert.rejects(lstat(f.stages[0]), /ENOENT/);
    } finally { await f.close(); }
  }
});
test('Claude npm preflight verifies its exact release without a Codex native alias', async () => {
  const f = await fixture('claude'); try {
    const plan = await f.updater.preview('claude'); await f.updater.apply(plan.pin!);
    assert.deepEqual(f.calls.find(call => call.args[0] === 'install')?.args, ['install', '--prefix', f.stages[0], '--include=optional', '@anthropic-ai/claude-code@2.1.296']);
    assert.equal(f.calls.filter(call => call.args[0] === 'install' && call.args.includes('--global')).length, 1);
    await assert.rejects(lstat(f.stages[0]), /ENOENT/);
  } finally { await f.close(); }
});
test('unrelated broken launchers, mismatched receipts and prefix managers cannot gain repair authority', async () => {
  const unknown = await fixture('codex', 'unknown'); const f = await fixture();
  try {
    unknown.broken = true; assert.equal((await unknown.updater.preview('codex')).view.canApply, false);
    await brokenNpmReceipt(f);
    const validReceipt = await readFile(f.manifestPath, 'utf8');
    for (const invalid of [{ ...JSON.parse(validReceipt), name: '@unrelated/tool' }, { ...JSON.parse(validReceipt), bin: { codex: '../other.js' } }, { ...JSON.parse(validReceipt), optionalDependencies: {} }]) {
      await writeFile(f.manifestPath, JSON.stringify(invalid)); assert.equal((await f.updater.preview('codex')).view.canApply, false);
    }
    await writeFile(f.manifestPath, validReceipt);
    const wrongManager = createAgentUpdater({ ...f.environment, run: async (command, args) => args[0] === 'prefix' ? { stdout: f.home, stderr: '', code: 0 } : f.environment.run(command, args) });
    assert.equal((await wrongManager.preview('codex')).view.canApply, false);
    const dependencyPath = join(f.prefix, 'lib', 'node_modules', '@openai', 'codex-darwin-arm64');
    await mkdir(dependencyPath); await writeFile(join(dependencyPath, 'package.json'), '{}');
    assert.equal((await f.updater.preview('codex')).view.canApply, false);
    assert.equal(f.calls.some(call => call.args[0] === 'install'), false);
    assert.equal(unknown.calls.some(call => call.args[0] === 'install'), false);
  } finally { await f.close(); await unknown.close(); }
});
test('runtime/receipt edits and official release races are rejected before executing an upgrade', async () => {
  const f = await fixture(); try {
    const plan = await f.updater.preview('codex'); await writeFile(f.target, 'changed executable');
    await assert.rejects(f.updater.apply(plan.pin!), /changed after review/); assert.equal(f.calls.some(call => call.args[0] === 'install'), false);
    const fresh = await f.updater.preview('codex'); f.latestVersion = '0.163.0'; await assert.rejects(f.updater.apply(fresh.pin!), /release changed/);
    const receiptPlan = await f.updater.preview('codex'); await writeFile(f.manifestPath, JSON.stringify({ name: '@unrelated/tool', version: '0.160.0' }));
    await assert.rejects(f.updater.apply(receiptPlan.pin!), /changed after review/); assert.equal(f.calls.some(call => call.args[0] === 'install'), false);
  } finally { await f.close(); }
});
test('failed and partial upgrades report actual state without retry or invented rollback', async () => {
  const f = await fixture(); try {
    const plan = await f.updater.preview('codex'); f.mutationCode = 1;
    await assert.rejects(f.updater.apply(plan.pin!), error => error instanceof Error && /Active version: 0.162.1/.test(error.message) && /Updater failed/.test(error.message) && !error.message.includes('do-not-expose') && /no CLI rollback/.test(error.message));
    assert.equal(f.calls.filter(call => call.args[0] === 'install' && call.args.includes('--global')).length, 1); assert.equal(f.updater.status().codex?.currentVersion, '0.162.1');
  } finally { await f.close(); }
});
test('a successful updater exit without changed active executable is an unverified result', async () => {
  const f = await fixture(); try {
    const plan = await f.updater.preview('codex'); f.mutate = false;
    await assert.rejects(f.updater.apply(plan.pin!), /Active version: 0.160.0.*Expected 0.162.1/);
    assert.equal(f.updater.status().codex?.currentVersion, '0.160.0');
  } finally { await f.close(); }
});
test('unreadable update policy or receipts preserve a verified CLI version without upgrade authority', async () => {
  for (const agent of ['codex', 'claude'] as const) {
    const f = await fixture(agent); try {
      const invalidPath = agent === 'codex' ? f.manifestPath : f.settingsPath;
      await mkdir(dirname(invalidPath), { recursive: true }); await writeFile(invalidPath, '{');
      const checked = await f.updater.check(true);
      assert.equal(checked[agent]?.currentVersion, f.version);
      assert.match(checked[agent]?.disabledReason || '', /Cannot read update settings or receipt/);
      const plan = await f.updater.preview(agent);
      assert.equal(plan.view.canApply, false); assert.equal(plan.pin, undefined);
      assert.equal(plan.view.currentVersion, f.version);
      assert.equal(f.calls.some(call => ['install', 'update', 'upgrade'].includes(call.args[0])), false);
    } finally { await f.close(); }
  }
});
test('unknown installations expose a newer release but cannot run an unrelated updater', async () => {
  const f = await fixture('codex', 'unknown'); try {
    assert.equal((await f.updater.check()).codex?.available, true);
    const plan = await f.updater.preview('codex'); assert.equal(plan.pin, undefined); assert.equal(plan.view.canApply, false); assert.match(plan.view.summary, /original installer/);
    assert.equal(f.calls.every(call => call.args[0] === '--version'), true);
  } finally { await f.close(); }
});
test('Claude native update uses existing launcher and preserves stable channel', async () => {
  const f = await fixture('claude', 'native'); try {
    await mkdir(dirname(f.settingsPath), { recursive: true }); await writeFile(f.settingsPath, JSON.stringify({ autoUpdatesChannel: 'stable' }));
    const plan = await f.updater.preview('claude'); assert.equal(plan.pin?.runtime.channel, 'stable'); assert.match(plan.view.command!, /update/);
    await f.updater.apply(plan.pin!); assert.deepEqual(f.calls.find(call => call.args[0] === 'update'), { command: f.command, args: ['update'] });
    assert.deepEqual(JSON.parse(await readFile(f.settingsPath, 'utf8')), { autoUpdatesChannel: 'stable' });
  } finally { await f.close(); }
});
test('Claude channel changes, version limits and managed DISABLE_UPDATES block execution', async () => {
  const f = await fixture('claude'); try {
    await mkdir(dirname(f.settingsPath), { recursive: true }); await writeFile(f.settingsPath, JSON.stringify({ autoUpdatesChannel: 'stable' }));
    const plan = await f.updater.preview('claude'); await writeFile(f.settingsPath, JSON.stringify({ autoUpdatesChannel: 'latest' }));
    await assert.rejects(f.updater.apply(plan.pin!), /channel changed/);
    await writeFile(f.settingsPath, JSON.stringify({ requiredMaximumVersion: '2.1.290' })); const capped = await f.updater.preview('claude'); assert.equal(capped.view.canApply, false); assert.match(capped.view.summary, /version limits/);
    await writeFile(f.settingsPath, '{}'); await writeFile(f.environment.managedSettingsPath, JSON.stringify({ env: { DISABLE_UPDATES: '1' } }));
    const managed = await f.updater.preview('claude'); assert.equal(managed.view.canApply, false); assert.match(managed.view.summary, /DISABLE_UPDATES/);
    assert.equal(f.calls.some(call => call.args[0] === 'install'), false);
  } finally { await f.close(); }
});
test('unrelated managed env does not erase user DISABLE_UPDATES', async () => {
  const f = await fixture('claude'); try {
    await mkdir(dirname(f.settingsPath), { recursive: true }); await writeFile(f.settingsPath, JSON.stringify({ env: { DISABLE_UPDATES: '1' } }));
    await writeFile(f.environment.managedSettingsPath, JSON.stringify({ env: { ANOTHER_SETTING: 'yes' } }));
    const plan = await f.updater.preview('claude'); assert.equal(plan.view.canApply, false); assert.match(plan.view.summary, /DISABLE_UPDATES/);
  } finally { await f.close(); }
});
test('replacing npm or its Node runtime after preview blocks upgrade', async () => {
  const f = await fixture(); try {
    const npmPlan = await f.updater.preview('codex'); await writeFile(join(f.prefix, 'bin', 'npm'), 'replaced manager');
    await assert.rejects(f.updater.apply(npmPlan.pin!), /changed after review/);
    const nodePlan = await f.updater.preview('codex'); await writeFile(join(f.prefix, 'bin', 'node'), 'replaced node runtime');
    await assert.rejects(f.updater.apply(nodePlan.pin!), /changed after review/);
    assert.equal(f.calls.some(call => call.args[0] === 'install'), false);
  } finally { await f.close(); }
});
test('remote settings, managed fragments and policy helpers block an unverifiable Claude policy', async () => {
  const f = await fixture('claude'); try {
    await mkdir(dirname(f.settingsPath), { recursive: true }); const remote = join(dirname(f.settingsPath), 'remote-settings.json'); await writeFile(remote, '{}');
    assert.match((await f.updater.preview('claude')).view.summary, /additional managed or remote policy/); await rm(remote);
    await mkdir(join(f.base, 'managed-settings.d')); await writeFile(join(f.base, 'managed-settings.d', 'policy.json'), '{}');
    assert.equal((await f.updater.preview('claude')).view.canApply, false); await rm(join(f.base, 'managed-settings.d'), { recursive: true });
    await writeFile(f.settingsPath, JSON.stringify({ policyHelper: '/custom/helper' })); assert.equal((await f.updater.preview('claude')).view.canApply, false);
    assert.equal(f.calls.some(call => call.args[0] === 'install'), false);
  } finally { await f.close(); }
});
test('third-party Homebrew taps cannot upgrade against an official release check', async () => {
  const f = await fixture('codex', 'brew'); try {
    const updater = createAgentUpdater({ ...f.environment, run: async (command, args) => args[0] === 'info' ? { stdout: JSON.stringify({ casks: [{ token: 'codex', installed: f.version, tap: 'custom/tools' }] }), stderr: '', code: 0 } : f.environment.run(command, args) });
    const plan = await updater.preview('codex'); assert.equal(plan.view.canApply, false); assert.match(plan.view.summary, /not verified as an official/);
  } finally { await f.close(); }
});
test('Homebrew requires package receipt and upgrades the exact installed cask', async () => {
  const f = await fixture('claude', 'brew'); try {
    const plan = await f.updater.preview('claude'); assert.equal(plan.pin?.runtime.method, 'homebrew'); assert.equal(plan.pin?.runtime.channel, 'stable');
    await f.updater.apply(plan.pin!); assert.deepEqual(f.calls.find(call => call.args[0] === 'upgrade')?.args, ['upgrade', '--cask', 'homebrew/cask/claude-code']);
  } finally { await f.close(); }
});

test('Claude Homebrew channel mismatches block review without switching the configured policy', async () => {
  for (const [cask, channel] of [['claude-code@latest', 'stable'], ['claude-code', 'latest']] as const) {
    const f = await fixture('claude', 'brew', cask); try {
      await mkdir(dirname(f.settingsPath), { recursive: true });
      const settings = JSON.stringify({ autoUpdatesChannel: channel }); await writeFile(f.settingsPath, settings);
      const plan = await f.updater.preview('claude'); assert.equal(plan.view.canApply, false); assert.equal(plan.pin, undefined);
      assert.match(plan.view.summary, new RegExp(`configured for ${channel}.*Homebrew package uses`));
      assert.equal(await readFile(f.settingsPath, 'utf8'), settings);
      assert.equal(f.calls.some(call => call.args[0] === 'upgrade'), false);
    } finally { await f.close(); }
  }
});

test('Claude Homebrew pins explicit settings policy and rejects a later channel change before upgrade', async () => {
  const f = await fixture('claude', 'brew', 'claude-code@latest'); try {
    await mkdir(dirname(f.settingsPath), { recursive: true });
    await writeFile(f.settingsPath, JSON.stringify({ autoUpdatesChannel: 'latest' }));
    const latest = await f.updater.preview('claude'); assert.equal(latest.pin?.runtime.channel, 'latest'); assert.equal(latest.pin?.runtime.configuredChannel, 'latest');
    await writeFile(f.settingsPath, JSON.stringify({ autoUpdatesChannel: 'stable' }));
    await assert.rejects(f.updater.apply(latest.pin!), /channel changed after review/);
    assert.equal(f.calls.some(call => call.args[0] === 'upgrade'), false);
  } finally { await f.close(); }
  const stable = await fixture('claude', 'brew'); try {
    const inferred = await stable.updater.preview('claude'); assert.equal(inferred.pin?.runtime.configuredChannel, null);
    await mkdir(dirname(stable.settingsPath), { recursive: true }); await writeFile(stable.settingsPath, JSON.stringify({ autoUpdatesChannel: 'stable' }));
    const explicit = await stable.updater.preview('claude'); assert.equal(explicit.pin?.runtime.channel, 'stable'); assert.equal(explicit.pin?.runtime.configuredChannel, 'stable');
    await assert.rejects(stable.updater.apply(inferred.pin!), /channel changed after review/);
    await stable.updater.apply(explicit.pin!);
    assert.equal(stable.calls.filter(call => call.args[0] === 'upgrade').length, 1);
  } finally { await stable.close(); }
});
test('non-macOS and invalid latest responses cannot offer a CLI upgrade', async () => {
  const f = await fixture(); try {
    const unsupported = createAgentUpdater({ ...f.environment, platform: 'linux' }); assert.equal((await unsupported.preview('codex')).view.canApply, false); assert.equal(f.latestChecks, 0);
    f.latestVersion = 'broken'; const invalid = await f.updater.preview('codex'); assert.equal(invalid.view.canApply, false); assert.equal(invalid.view.currentVersion, '0.160.0'); assert.match(invalid.view.summary, /invalid release/);
  } finally { await f.close(); }
});
test('Hub transports share native plans; scanning stays network-free and native apply has no undoId', async () => {
  const f = await fixture(); const hub = await createHub({ home: f.home, dataDir: join(f.base, 'hub'), agentUpdater: f.updater, agents: { inventory: async () => ({ agents: [{ id: 'codex', name: 'Codex', available: true, version: f.version }], installations: [], warnings: [] }), setMode: async () => undefined, modeTarget: () => ({ scopeLabel: '', warnings: [] }) } });
  try {
    await hub.scan(); assert.equal(f.latestChecks, 0);
    const checked = await hub.checkAgentUpdates(); assert.equal(checked.agents[0].update?.available, true); assert.equal(checked.automaticUpdates?.mode, 'off');
    const project = join(f.base, 'project'); await mkdir(project); const selected = await hub.addProject(project);
    const plan = await hub.agentCall({ tool: 'agent_update_preview', input: { agent: 'codex' } }) as { id: string };
    const result = await hub.applyPlan(plan.id); assert.equal(result.undoId, undefined); assert.equal(result.snapshot.agents[0].version, '0.162.1'); assert.equal(result.snapshot.selectedProjectId, selected.selectedProjectId);
    await assert.rejects(hub.applyPlan(plan.id), /unavailable/); assert.equal(result.snapshot.automaticUpdates?.mode, 'off');
  } finally { await hub.dispose(); await f.close(); }
});
test('background update records installer failure even when the target CLI version is active', async () => {
  const f = await fixture();
  const hub = await createHub({ home: f.home, dataDir: join(f.base, 'hub'), agentUpdater: f.updater, agents: { inventory: async () => ({ agents: [{ id: 'codex', name: 'Codex', available: true, version: f.version }], installations: [], warnings: [] }), setMode: async () => undefined, modeTarget: () => ({ scopeLabel: '', warnings: [] }) } });
  try {
    const plan = await hub.previewAgentUpdate('codex'); f.mutationCode = 1;
    await hub.applyPlan(plan.id, [], true); await hub.dispose();
    const snapshot = await hub.scan();
    assert.equal(snapshot.agents[0].version, '0.162.1');
    assert.equal(snapshot.agents[0].updateJob?.status, 'failed');
    assert.match(snapshot.agents[0].updateJob?.message || '', /Updater failed with exit status 1/);
    assert.equal(f.calls.filter(call => call.args[0] === 'install' && call.args.includes('--global')).length, 1);
  } finally { await hub.dispose(); await f.close(); }
});

test('forced CLI check retries a failed official request immediately while normal checks stay cached', async () => {
  const f = await fixture();
  let attempts = 0;
  const updater = createAgentUpdater({ ...f.environment, latest: async () => { if (++attempts === 1) throw new Error('fetch failed'); return '0.162.1'; } });
  try {
    assert.match((await updater.check()).codex!.disabledReason!, /fetch failed/);
    assert.match((await updater.check()).codex!.disabledReason!, /fetch failed/);
    assert.equal(attempts, 1);
    assert.equal((await updater.check(true)).codex!.latestVersion, '0.162.1');
    assert.equal(attempts, 2);
    await updater.check();
    assert.equal(attempts, 2);
  } finally { await f.close(); }
});
