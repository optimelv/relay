import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createAgentsAdapter } from '../server/agents.js';

const skill = (name: string, description = 'Useful skill') => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'relay-agents-'));
  const project = join(home, 'project');
  await mkdir(join(home, '.claude', 'skills', 'personal'), { recursive: true });
  await mkdir(join(project, '.claude', 'skills', 'project-only'), { recursive: true });
  await mkdir(join(project, '.agents', 'skills', 'not-a-claude-root'), { recursive: true });
  await mkdir(join(home, '.claude', 'skills', 'local-addon', '.claude-plugin'), { recursive: true });
  await mkdir(join(home, '.claude', 'skills', 'local-addon', 'skills', 'addon-skill'), { recursive: true });
  await writeFile(join(home, '.claude', 'skills', 'personal', 'SKILL.md'), skill('personal'));
  await writeFile(join(project, '.claude', 'skills', 'project-only', 'SKILL.md'), skill('project-only'));
  await writeFile(join(project, '.agents', 'skills', 'not-a-claude-root', 'SKILL.md'), skill('not-a-claude-root'));
  await writeFile(join(home, '.claude', 'skills', 'local-addon', '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'local-addon' }));
  await writeFile(join(home, '.claude', 'skills', 'local-addon', 'skills', 'addon-skill', 'SKILL.md'), skill('addon-skill'));
  await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({ theme: 'dark', skillOverrides: { personal: 'name-only' } }));
  await writeFile(join(project, '.claude', 'settings.local.json'), JSON.stringify({ skillOverrides: { 'project-only': 'off', personal: 'off' } }));
  return { home, project };
}

test('reads native Codex data and documented Claude skill roots without inventing a .agents root', async () => {
  const { home, project } = await fixture();
  try {
    const adapter = createAgentsAdapter({
      home,
      run: async (_command, args) => {
        if (args[0] === '--version') return { stdout: args.length === 1 ? '2.1.295\n' : '0.160.0\n', stderr: '', code: 0 };
        if (args.join(' ') === 'plugin list --json') return { stdout: 'diagnostic\n[]\n', stderr: '', code: 0 };
        return { stdout: '', stderr: '', code: 0 };
      },
      codexSkills: async () => ({ data: [{ cwd: project, errors: [], skills: [{ name: 'codex-skill', description: 'Native result', path: join(home, '.agents', 'skills', 'codex-skill', 'SKILL.md'), scope: 'user', enabled: true, pluginId: null }] }] }),
    });
    const inventory = await adapter.inventory(project);
    assert.equal(inventory.agents.find((agent) => agent.id === 'codex')?.available, true);
    assert.equal(inventory.agents.find((agent) => agent.id === 'claude')?.available, true);
    const claudeModes = new Map(inventory.installations.filter((item) => item.agent === 'claude').map((item) => [item.name, item.mode]));
    assert.equal(claudeModes.get('personal'), 'off');
    assert.equal(claudeModes.get('project-only'), 'off');
    const codex = inventory.installations.find((item) => item.agent === 'codex');
    assert.equal(codex?.name, 'codex-skill');
    assert.equal(codex?.enabled, true);
    const skillDirPlugin = inventory.installations.find((item) => item.pluginId === 'local-addon@skills-dir' && item.description === 'Claude Code plugin');
    assert.equal(skillDirPlugin?.pluginScope, 'user');
    assert.ok(inventory.installations.some((item) => item.name === 'addon-skill' && item.pluginId === 'local-addon@skills-dir'));
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('persists Claude mode changes without overwriting unrelated settings', async () => {
  const { home, project } = await fixture();
  try {
    const adapter = createAgentsAdapter({ home, run: async () => ({ stdout: '2.1.295\n', stderr: '', code: 0 }), codexSkills: async () => ({ data: [] }) });
    const inventory = await adapter.inventory(project);
    const personal = inventory.installations.find((item) => item.name === 'personal');
    assert.ok(personal);
    await adapter.setMode({ installation: personal, mode: 'off', settingScope: 'user' });
    const changed = JSON.parse(await readFile(join(home, '.claude', 'settings.json'), 'utf8'));
    assert.equal(changed.theme, 'dark');
    assert.equal(changed.skillOverrides.personal, 'off');
    const projectSkill = inventory.installations.find((item) => item.name === 'project-only');
    assert.ok(projectSkill);
    await adapter.setMode({ installation: projectSkill, mode: 'user-invocable-only', settingScope: 'project-local', projectPath: project });
    const local = JSON.parse(await readFile(join(project, '.claude', 'settings.local.json'), 'utf8'));
    assert.equal(local.skillOverrides['project-only'], 'user-invocable-only');
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('routes project-local plugin mode changes to Claude local scope and rejects contradictory user scope', async () => {
  const calls: Array<{ args: string[]; cwd?: string }> = [];
  const adapter = createAgentsAdapter({
    home: '/tmp/relay-home',
    run: async (_command, args, cwd) => {
      calls.push({ args, cwd });
      if (args[0] === '--version') return { stdout: '2.1.295\n', stderr: '', code: 0 };
      if (args.join(' ') === 'plugin list --json') return { stdout: JSON.stringify([{ id: 'demo@market', installPath: '/tmp/demo', scope: 'project', enabled: true }]), stderr: '', code: 0 };
      return { stdout: '{}', stderr: '', code: 0 };
    },
    codexSkills: async () => ({ data: [] }),
  });
  const inventory = await adapter.inventory('/tmp/project');
  const plugin = inventory.installations.find((item) => item.pluginId === 'demo@market' && item.description === 'Claude Code plugin');
  assert.ok(plugin);
  await adapter.setMode({ installation: plugin, mode: 'off', settingScope: 'project-local', projectPath: '/tmp/project' });
  assert.deepEqual(calls.at(-1), { args: ['plugin', 'disable', 'demo@market', '--json', '--scope', 'local'], cwd: '/tmp/project' });
  await assert.rejects(adapter.setMode({ installation: plugin, mode: 'off', settingScope: 'user' }), /cannot be changed as a user plugin/);
});

test('refuses to overwrite malformed Claude settings', async () => {
  const { home, project } = await fixture();
  try {
    const adapter = createAgentsAdapter({ home, run: async () => ({ stdout: '2.1.295\n', stderr: '', code: 0 }), codexSkills: async () => ({ data: [] }) });
    const inventory = await adapter.inventory(project);
    const personal = inventory.installations.find((item) => item.name === 'personal');
    assert.ok(personal);
    const path = join(home, '.claude', 'settings.json');
    await writeFile(path, '{not valid json');
    await assert.rejects(adapter.setMode({ installation: personal, mode: 'on', settingScope: 'user' }), /Refusing to overwrite/);
    assert.equal(await readFile(path, 'utf8'), '{not valid json');
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('native Codex catalogue preserves exact marketplace identity, zero-skill plugins and plugin ownership', async () => {
  const home = await mkdtemp(join(tmpdir(), 'relay-codex-plugins-'));
  const previous = process.env.CODEX_HOME; process.env.CODEX_HOME = join(home, '.codex');
  try {
    const plugins = ['first-market', 'second-market'].map(marketplaceName => ({ pluginId: `same-name@${marketplaceName}`, name: 'same-name', marketplaceName, version: '1.0.0', enabled: marketplaceName === 'first-market', installed: true }));
    for (const plugin of plugins) await mkdir(join(process.env.CODEX_HOME, 'plugins', 'cache', plugin.marketplaceName, plugin.name, plugin.version), { recursive: true });
    const path = join(process.env.CODEX_HOME, 'plugins', 'cache', 'first-market', 'same-name', '1.0.0', 'skills', 'hello', 'SKILL.md');
    const adapter = createAgentsAdapter({ home,
      run: async (command, args) => ({ stdout: args[0] === '--version' ? '0.165.0' : command === 'codex' ? JSON.stringify({ installed: [...plugins, { ...plugins[0], installed: false }, { ...plugins[0], name: '..', pluginId: '..@first-market' }], available: [] }) : '[]', stderr: '', code: 0 }),
      codexSkills: async () => ({ data: [{ skills: [{ name: 'hello', path, scope: 'user', enabled: true, pluginId: null }] }] }),
    });
    const inventory = await adapter.inventory();
    const rows = inventory.installations.filter(item => item.agent === 'codex' && item.scope === 'plugin');
    assert.equal(rows.length, 2); assert.notEqual(rows[0]!.id, rows[1]!.id);
    assert.deepEqual(rows.map(item => item.pluginId), plugins.map(plugin => plugin.pluginId));
    const hello = inventory.installations.find(item => item.name === 'hello')!;
    assert.equal(hello.pluginId, 'same-name@first-market');
    assert.ok(hello.readOnlyReason); assert.equal(hello.enabled, true);
    assert.equal(inventory.installations.some(item => item.pluginId === '..@first-market'), false);
    assert.equal(rows[1]!.enabled, false); assert.equal(rows[1]!.path.endsWith('/SKILL.md'), false);
  } finally { if (previous === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = previous; await rm(home, { recursive: true, force: true }); }
});

test('native marketplaces retain empty sources, exact agent identities and unknown counts without global remote lookup', async () => {
  const home = await mkdtemp(join(tmpdir(), 'relay-marketplaces-'));
  const calls: string[] = [];
  try {
    const adapter = createAgentsAdapter({ home, codexSkills: async () => ({ data: [] }),
      run: async (command, args) => {
        calls.push(`${command} ${args.join(' ')}`);
        if (args[0] === '--version') return { stdout: '1.0.0', stderr: '', code: 0 };
        if (args.join(' ') === 'plugin marketplace list --json') return { stdout: command === 'codex' ? JSON.stringify({ marketplaces: [
          { name: 'same', root: join(home, 'market'), marketplaceSource: { sourceType: 'git', source: 'https://github.com/owner/repo.git' } },
          { name: 'empty', root: join(home, 'empty'), marketplaceSource: { sourceType: 'git', source: 'https://token@github.com/owner/private' } },
          { name: 'failed', root: join(home, 'failed') },
        ] }) : `diagnostic\n${JSON.stringify([{ name: 'same', source: 'github', repo: 'other/repo', installLocation: join(home, 'claude-market') }])}`, stderr: '', code: 0 };
        if (command === 'claude') return { stdout: JSON.stringify([{ id: 'hello@same', scope: 'user', installPath: join(home, 'claude-plugin') }, { id: 'hello@same', scope: 'project', installPath: join(home, 'claude-plugin') }]), stderr: '', code: 0 };
        if (!args.includes('--marketplace')) throw new Error('Global remote lookup must not run');
        if (args.at(-1) === 'failed') return { stdout: '', stderr: 'unavailable', code: 1 };
        return { stdout: JSON.stringify({ installed: args.at(-1) === 'same' ? [
          { pluginId: 'hello@same', name: 'hello', marketplaceName: 'same', version: '1.0.0', enabled: false, installed: true },
          { pluginId: 'hello@other', name: 'hello', marketplaceName: 'other', enabled: true, installed: true },
        ] : [], available: [] }), stderr: '', code: 0 };
      },
    });
    const inventory = await adapter.inventory();
    assert.deepEqual(inventory.marketplaces?.map(market => [market.id, market.installedPluginCount]), [['codex:same', 1], ['codex:empty', 0], ['codex:failed', null], ['claude:same', 1]]);
    assert.equal(inventory.marketplaces?.[0]?.source, 'https://github.com/owner/repo');
    assert.equal(inventory.marketplaces?.[1]?.source, undefined);
    assert.equal(inventory.marketplaces?.[3]?.source, 'https://github.com/other/repo');
    assert.ok(inventory.warnings.some(warning => warning.includes('for failed')));
    assert.equal(calls.includes('codex plugin list --json'), false);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('disabled Codex plugin skills omitted by app-server stay visible and symlinked payloads stay outside inventory', async () => {
  const home = await mkdtemp(join(tmpdir(), 'relay-disabled-plugin-'));
  const previous = process.env.CODEX_HOME; process.env.CODEX_HOME = join(home, '.codex');
  const root = join(process.env.CODEX_HOME, 'plugins', 'cache', 'market', 'addon', '1.0.0');
  try {
    for (const name of ['hidden', 'visible']) {
      await mkdir(join(root, 'skills', name), { recursive: true });
      await writeFile(join(root, 'skills', name, 'SKILL.md'), skill(name));
    }
    await mkdir(join(home, 'outside')); await writeFile(join(home, 'outside', 'SKILL.md'), skill('outside'));
    await symlink(join(home, 'outside'), join(root, 'skills', 'escaped'));
    const adapter = createAgentsAdapter({ home,
      codexSkills: async () => ({ data: [{ skills: [{ name: 'visible', description: 'Native description', path: join(root, 'skills', 'visible', 'SKILL.md'), scope: 'user', enabled: true }] }] }),
      run: async (command, args) => ({ stdout: args[0] === '--version' ? '1.0.0' : args[1] === 'marketplace' ? command === 'codex' ? JSON.stringify({ marketplaces: [{ name: 'market', root: join(home, 'source') }] }) : '[]' : command === 'codex' ? JSON.stringify({ installed: [{ pluginId: 'addon@market', name: 'addon', marketplaceName: 'market', version: '1.0.0', enabled: false, installed: true }], available: [] }) : '[]', stderr: '', code: 0 }),
    });
    const inventory = await adapter.inventory();
    const skills = inventory.installations.filter(item => item.agent === 'codex' && item.path.endsWith('/SKILL.md'));
    assert.deepEqual(skills.map(item => item.name).sort(), ['hidden', 'visible']);
    assert.ok(skills.every(item => item.enabled === false && item.pluginId === 'addon@market' && item.readOnlyReason));
    assert.equal(skills.find(item => item.name === 'visible')?.description, 'Native description');
    assert.equal(inventory.marketplaces?.[0]?.installedPluginCount, 1);
    assert.ok(inventory.installations.some(item => item.name === 'addon@market' && item.scope === 'plugin'));
  } finally { if (previous === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = previous; await rm(home, { recursive: true, force: true }); }
});

test('Claude files remain visible without its CLI while native writes stay blocked', async () => {
  const { home, project } = await fixture();
  try {
    const adapter = createAgentsAdapter({ home, codexSkills: async () => ({ data: [] }), run: async (command) => command === 'claude' ? { stdout: '', stderr: 'missing', code: 127 } : { stdout: '1.0.0', stderr: '', code: 0 } });
    const inventory = await adapter.inventory(project);
    const personal = inventory.installations.find(item => item.name === 'personal');
    assert.ok(personal);
    assert.equal(inventory.agents.find(agent => agent.id === 'claude')?.available, false);
    assert.ok(personal.readOnlyReason?.includes('CLI is unavailable'));
    assert.equal(adapter.modeTarget({ installation: personal, mode: 'off', settingScope: 'user' }).path, undefined);
    await assert.rejects(adapter.setMode({ installation: personal, mode: 'off', settingScope: 'user' }), /CLI is unavailable/);
    assert.equal(JSON.parse(await readFile(join(home, '.claude', 'settings.json'), 'utf8')).skillOverrides.personal, 'name-only');
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('malformed marketplace replies report failure without inventing catalogue entries', async () => {
  const adapter = createAgentsAdapter({ home: '/tmp/relay-home', codexSkills: async () => ({ data: [] }), run: async (command, args) => ({ stdout: args[0] === '--version' ? '1.0.0' : args[1] === 'marketplace' ? command === 'codex' ? JSON.stringify({ marketplaces: [{ name: '../bad', root: '/tmp/bad' }] }) : 'diagnostic without JSON' : command === 'codex' ? '{"installed":[]}' : '[]', stderr: '', code: 0 }) });
  const inventory = await adapter.inventory();
  assert.deepEqual(inventory.marketplaces, []);
  assert.equal(inventory.warnings.filter(warning => warning.includes('marketplace inventory unavailable')).length, 2);
});

test('Claude plugin list rejects unsupported outer JSON instead of claiming an empty successful inventory', async () => {
  const adapter = createAgentsAdapter({ home: '/tmp/relay-home', codexSkills: async () => ({ data: [] }), run: async (command, args) => ({ stdout: args[0] === '--version' ? '1.0.0' : args[1] === 'marketplace' ? command === 'codex' ? '{"marketplaces":[]}' : '[{"name":"market","installLocation":"/tmp/market"}]' : command === 'codex' ? '{"installed":[]}' : '{"plugins":[]}', stderr: '', code: 0 }) });
  const inventory = await adapter.inventory();
  assert.equal(inventory.marketplaces?.find(market => market.agent === 'claude')?.installedPluginCount, null);
  assert.ok(inventory.warnings.some(warning => warning.includes('Claude plugin list returned an unsupported response')));
});

test('a killed CLI wrapper that exits zero still reports plugin command failure', async () => {
  const home = await mkdtemp(join(tmpdir(), 'relay-killed-cli-'));
  try {
    const wrapper = join(home, 'wrapper.mjs');
    await writeFile(wrapper, `#!/usr/bin/env node\nif (process.argv.includes('--version')) console.log('1.0.0');\nelse if (process.argv.includes('marketplace')) console.log('{"marketplaces":[]}');\nelse { process.on('SIGTERM', () => process.exit(0)); process.stdout.write('x'.repeat(2100000)); setInterval(() => {}, 1000); }\n`);
    await chmod(wrapper, 0o700);
    const adapter = createAgentsAdapter({ home, codexCommand: wrapper, claudeCommand: '/nonexistent/relay-claude', codexSkills: async () => ({ data: [] }) });
    const inventory = await adapter.inventory();
    assert.ok(inventory.warnings.some(warning => warning === 'Codex plugin inventory unavailable: Codex plugin list failed'));
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('CLI limits force ignored SIGTERM wrappers and their pipe-holding descendants to stop', { skip: process.platform === 'win32', timeout: 20_000 }, async context => {
  const home = await mkdtemp(join(tmpdir(), 'relay-ignored-term-cli-'));
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const pids: number[] = [];
  try {
    for (const limit of ['timeout', 'output']) {
      const marker = join(home, `${limit}-pids.json`);
      const wrapper = join(home, `${limit}-wrapper.mjs`);
      const descendant = `process.on('SIGTERM', () => {}); process.send('ready'); setInterval(() => {}, 1000);`;
      await writeFile(wrapper, `#!/usr/bin/env node\nimport { spawn } from 'node:child_process';\nimport { writeFileSync } from 'node:fs';\nif (process.argv.includes('--version')) console.log('1.0.0');\nelse if (process.argv.includes('marketplace')) console.log('{"marketplaces":[]}');\nelse {\n process.on('SIGTERM', () => {});\n const child = spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });\n child.on('message', () => { writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid, child.pid])); ${limit === 'output' ? "process.stdout.write('x'.repeat(2100000));" : ''} });\n setInterval(() => {}, 1000);\n}\n`, { mode: 0o700 });
      const adapter = createAgentsAdapter({ home, codexCommand: wrapper, claudeCommand: '/nonexistent/relay-claude', codexSkills: async () => ({ data: [] }) });
      const pending = adapter.inventory();
      let guard: ReturnType<typeof setTimeout> | undefined;
      // Inventory runs preflight commands before plugin/list; measure the owned command's cleanup.
      while (!await readFile(marker, 'utf8').catch(() => undefined)) await delay(20, undefined, { signal: context.signal });
      const started = Date.now();
      const inventory = await Promise.race([pending, new Promise<never>((_, reject) => { guard = setTimeout(() => reject(new Error(`${limit} inventory stayed pending`)), limit === 'timeout' ? 14_500 : 3_500); })]).finally(() => { if (guard) clearTimeout(guard); });
      pids.push(...JSON.parse(await readFile(marker, 'utf8')));
      assert.ok(Date.now() - started < (limit === 'timeout' ? 14_000 : 3_000), `${limit} did not finalize within its grace period`);
      assert.ok(inventory.warnings.includes('Codex plugin inventory unavailable: Codex plugin list failed'));
      const deadline = Date.now() + 1_000;
      while (pids.some(alive) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
      assert.ok(pids.every(pid => !alive(pid)), 'wrapper or descendant survived the command limit');
    }
  } finally {
    for (const limit of ['timeout', 'output']) {
      const recorded: number[] = JSON.parse(await readFile(join(home, `${limit}-pids.json`), 'utf8').catch(() => '[]'));
      if (recorded[0]) { try { process.kill(-recorded[0], 'SIGKILL'); } catch { /* fixture already stopped */ } }
    }
    await rm(home, { recursive: true, force: true });
  }
});

test('account inventory adds native account roots without cache guesses and associates only explicit native skill provenance', async () => {
  const home = await mkdtemp(join(tmpdir(), 'relay-account-adapter-'));
  const previous = process.env.CODEX_HOME; process.env.CODEX_HOME = join(home, '.codex');
  const remoteId = 'new-plugin@new-account-market';
  const accountRoot = join(home, '.codex', 'plugins', 'cache', 'new-account-market', 'new-plugin');
  try {
    await mkdir(join(accountRoot, 'old', 'skills', 'stale'), { recursive: true });
    await writeFile(join(accountRoot, 'old', 'skills', 'stale', 'SKILL.md'), skill('stale'));
    const response = { marketplaces: [{ name: 'new-account-market', path: null, plugins: [{ id: remoteId, name: 'new-plugin', source: { type: 'remote' }, remotePluginId: 'Plugin_new', installed: true, enabled: false, version: '3.0.0', interface: { displayName: 'New plugin' } }, { id: 'never-installed@new-account-market', name: 'never-installed', installed: false }] }], marketplaceLoadErrors: [] };
    const adapter = createAgentsAdapter({ home,
      run: async (command, args) => ({ code: 0, stderr: '', stdout: args[0] === '--version' ? '1.0.0' : args[1] === 'marketplace' ? command === 'codex' ? '{"marketplaces":[]}' : '[]' : command === 'codex' ? '{"installed":[]}' : '[]' }),
      codexSkills: async () => ({ data: [{ skills: [{ name: 'current', path: join(home, 'current', 'SKILL.md'), scope: 'user', enabled: true, pluginId: remoteId }, { name: 'unowned', path: join(accountRoot, 'old', 'skills', 'stale', 'SKILL.md'), scope: 'user', enabled: true }] }] }),
      codexInstalled: async () => response,
    });
    const result = await adapter.inventory();
    const owner = result.installations.find(item => item.scope === 'plugin' && item.agent === 'codex');
    assert.equal(owner?.pluginId, remoteId); assert.equal(owner?.enabled, false); assert.equal(owner?.displayName, 'New plugin');
    assert.equal(owner?.localAvailable, true);
    assert.equal(result.installations.find(item => item.name === 'current')?.enabled, false);
    assert.equal(result.installations.find(item => item.name === 'current')?.pluginOrigin, 'account');
    assert.equal(result.installations.find(item => item.name === 'unowned')?.pluginId, undefined);
    assert.equal(result.installations.filter(item => item.name === 'stale').length, 0);
    assert.equal(result.marketplaces?.find(item => item.origin === 'account')?.installedPluginCount, 1);
    assert.equal(result.warnings.some(warning => warning.includes('account plugin inventory unavailable')), false);
    response.marketplaces[0]!.plugins[0]!.installed = false;
    const removed = await adapter.inventory();
    assert.equal(removed.installations.some(item => item.scope === 'plugin' && item.agent === 'codex'), false);
  } finally { if (previous === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = previous; await rm(home, { recursive: true, force: true }); }
});

test('a local-only installed response preserves explicit account uncertainty', async () => {
  const adapter = createAgentsAdapter({ home: '/tmp/account-unavailable',
    run: async (_command, args) => ({ code: 0, stderr: '', stdout: args[0] === '--version' ? '1.0.0' : args[1] === 'marketplace' ? '{"marketplaces":[]}' : '{"installed":[]}' }),
    codexSkills: async () => ({ data: [] }), codexInstalled: async () => ({ marketplaces: [], marketplaceLoadErrors: [] }),
  });
  assert.ok((await adapter.inventory()).warnings.some(warning => warning.includes('account-managed installation state could not be verified')));
});

test('account authority replaces a colliding configured root and marketplace', async () => {
  const home = '/tmp/account-collision';
  const adapter = createAgentsAdapter({ home, run: async (command, args) => ({ code: 0, stderr: '', stdout: args[0] === '--version' ? '1.0.0' : command === 'claude' ? '[]' : args[1] === 'marketplace' ? JSON.stringify({ marketplaces: [{ name: 'mixed', root: '/tmp/mixed' }] }) : JSON.stringify({ installed: [{ pluginId: 'app@mixed', name: 'app', marketplaceName: 'mixed', version: '1', enabled: true, installed: true }] }) }),
    codexSkills: async () => ({ data: [] }), codexInstalled: async () => ({ marketplaces: [{ name: 'mixed', path: '/tmp/mixed/marketplace.json', plugins: [{ id: 'app@mixed', name: 'app', source: { type: 'remote' }, remotePluginId: 'Plugin_app', installed: true, enabled: false, version: '2', interface: { displayName: 'Account app' } }] }], marketplaceLoadErrors: [] }),
  });
  const result = await adapter.inventory();
  const roots = result.installations.filter(item => item.pluginId === 'app@mixed');
  assert.equal(roots.length, 1); assert.equal(roots[0]?.pluginOrigin, 'account'); assert.equal(roots[0]?.enabled, false); assert.equal(roots[0]?.version, '2');
  assert.equal(result.marketplaces?.find(market => market.id === 'codex:mixed')?.origin, 'account');
  assert.equal(result.marketplaces?.find(market => market.id === 'codex:mixed')?.installedPluginCount, 1);
});

test('real app-server exchange retains partial skill inventory and stops an ignored-TERM process group', { skip: process.platform === 'win32', timeout: 10_000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'relay-account-rpc-'));
  const wrapper = join(home, 'native-wrapper.mjs'); const marker = join(home, 'pids.json');
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  try {
    const childCode = "process.on('SIGTERM', () => {}); process.send('ready'); setInterval(() => {}, 1000);";
    await writeFile(wrapper, `#!/usr/bin/env node\nimport { spawn } from 'node:child_process'; import { writeFileSync } from 'node:fs';\nif (process.argv.includes('--version')) console.log('0.162.1');\nelse if (process.argv.includes('plugin')) console.log(process.argv.includes('marketplace') ? '{"marketplaces":[]}' : '{"installed":[]}');\nelse { process.on('SIGTERM', () => {}); const descendant = spawn(process.execPath, ['-e', ${JSON.stringify(childCode)}], { stdio: ['ignore','inherit','inherit','ipc'] }); descendant.on('message', () => { writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid, descendant.pid])); let buffer=''; process.stdin.on('data', chunk => { buffer+=chunk; for (;;) { const end=buffer.indexOf('\\n'); if(end<0)break; const message=JSON.parse(buffer.slice(0,end)); buffer=buffer.slice(end+1); if(message.id===1) console.log(JSON.stringify({id:1,result:{}})); if(message.id===2) console.log(JSON.stringify({id:2,result:{data:[]}})); if(message.id===3) console.log(JSON.stringify({id:3,error:{code:-32601,message:'unsupported'}})); if(message.id===4) console.log(JSON.stringify({id:4,result:{config:{cli_auth_credentials_store:'file'}}})); if(message.id===5) console.log(JSON.stringify({id:5,result:{requirements:null}})); } }); }); }\n`, { mode: 0o700 });
    const result = await createAgentsAdapter({ home, codexCommand: wrapper, claudeCommand: wrapper }).inventory();
    assert.equal(result.agents[0]?.available, true);
    assert.ok(result.warnings.some(warning => warning.includes('account plugin inventory unavailable')));
    const pids = JSON.parse(await readFile(marker, 'utf8')) as number[];
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.ok(pids.every(pid => !alive(pid)), 'Owned app-server and descendants must stop after partial RPC completion.');
  } finally {
    const pids = JSON.parse(await readFile(marker, 'utf8').catch(() => '[]')) as number[];
    if (pids[0]) try { process.kill(-pids[0], 'SIGKILL'); } catch {}
    await rm(home, { recursive: true, force: true });
  }
});

for (const outcome of ['success', 'timeout'] as const) test(`Codex settings writer stops its fake owned processes after ${outcome}`, { skip: process.platform === 'win32', timeout: 20_000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'relay-writer-rpc-'));
  const wrapper = join(home, 'native-wrapper.mjs'); const marker = join(home, 'pids.json');
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  try {
    const childCode = "process.on('SIGTERM', () => {}); process.send('ready'); setInterval(() => {}, 1000);";
    await writeFile(wrapper, `#!/usr/bin/env node\nimport { spawn } from 'node:child_process'; import { writeFileSync } from 'node:fs';\nprocess.on('SIGTERM', () => {}); const descendant = spawn(process.execPath, ['-e', ${JSON.stringify(childCode)}], { stdio: ['ignore','inherit','inherit','ipc'] }); descendant.on('message', () => { writeFileSync(${JSON.stringify(marker)}, JSON.stringify([process.pid, descendant.pid])); let buffer=''; process.stdin.on('data', chunk => { buffer+=chunk; for (;;) { const end=buffer.indexOf('\\n'); if(end<0)break; const message=JSON.parse(buffer.slice(0,end)); buffer=buffer.slice(end+1); if(message.id===1) console.log(JSON.stringify({id:1,result:{}})); if(message.id===2) setTimeout(() => console.log(JSON.stringify({id:2,result:{effectiveEnabled:false}})), ${outcome === 'success' ? 0 : 16_000}); } }); });\n`, { mode: 0o700 });
    const adapter = createAgentsAdapter({ home, codexCommand: wrapper, claudeCommand: '/fixture/unused' });
    const write = adapter.setMode({ installation: { id: 'fixture', agent: 'codex', name: 'fixture', description: '', path: join(home, '.agents/skills/fixture/SKILL.md'), scope: 'user', enabled: true, mode: 'on' }, mode: 'off', settingScope: 'user' });
    if (outcome === 'timeout') await assert.rejects(write, /timed out/); else await write;
    const pids = JSON.parse(await readFile(marker, 'utf8')) as number[];
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.ok(pids.every(pid => !alive(pid)), 'Owned writer and descendants must stop; late responses cannot complete a timed-out write.');
  } finally {
    const pids = JSON.parse(await readFile(marker, 'utf8').catch(() => '[]')) as number[];
    if (pids[0]) try { process.kill(-pids[0], 'SIGKILL'); } catch {}
    await rm(home, { recursive: true, force: true });
  }
});

test('native inventory verifies effective file credentials and rejects a managed keyring override without reading the keyring', { skip: process.platform === 'win32', timeout: 8_000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'relay-native-auth-store-')); const root = join(home, '.codex'); const wrapper = join(home, 'native-auth-wrapper.mjs'); const marker = join(home, 'calls.json');
  const originalRoot = process.env.CODEX_HOME; process.env.CODEX_HOME = root;
  try {
    await mkdir(root); const idToken = `header.${Buffer.from(JSON.stringify({ sub: 'fixture-user', 'https://api.openai.com/auth': { chatgpt_account_id: 'fixture-workspace' } })).toString('base64url')}.signature`;
    await writeFile(join(root, 'auth.json'), JSON.stringify({ tokens: { account_id: 'fixture-workspace', id_token: idToken } }));
    for (const managedStore of [null, 'keyring', 'auto', 'ephemeral']) {
      await writeFile(wrapper, `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
if (process.argv.includes('--version')) console.log('0.162.1');
else if (process.argv.includes('plugin')) console.log(process.argv.includes('marketplace') ? '{"marketplaces":[]}' : '{"installed":[]}');
else {
  let buffer = ''; const calls = [];
  process.stdin.on('data', chunk => { buffer += chunk; for (;;) { const end = buffer.indexOf('\\n'); if (end < 0) break; const request = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1); calls.push(request); writeFileSync(${JSON.stringify(marker)}, JSON.stringify(calls)); if (!request.id) continue;
    const result = request.method === 'initialize' ? {} : request.method === 'skills/list' ? { data: [] } : request.method === 'plugin/installed' ? { marketplaces: [{ name: 'fixture-market', path: null, plugins: [{ id: 'kit@fixture-market', name: 'kit', installed: true, enabled: true, source: { type: 'remote' }, remotePluginId: 'remote-kit', version: '1.0.0', interface: null }] }], marketplaceLoadErrors: [] } : request.method === 'config/read' ? { config: { cli_auth_credentials_store: 'file' } } : { requirements: ${managedStore === null ? 'null' : JSON.stringify({ cliAuthCredentialsStore: managedStore })} };
    console.log(JSON.stringify({ id: request.id, result }));
  } });
}
`, { mode: 0o700 });
      const inventory = await createAgentsAdapter({ home, codexCommand: wrapper, claudeCommand: wrapper }).inventory();
      const calls = JSON.parse(await readFile(marker, 'utf8')) as Array<{ method: string; params?: unknown }>;
      assert.ok(calls.some(call => call.method === 'config/read')); assert.ok(calls.some(call => call.method === 'configRequirements/read' && call.params === undefined));
      if (managedStore === null) { assert.match(inventory.codexAccountInventory?.context || '', /^[a-f0-9]{64}$/); assert.equal(inventory.codexAccountInventory?.confirmed, true); }
      else assert.equal(inventory.codexAccountInventory?.context, undefined, 'Managed non-file storage must not reuse the leftover file identity');
      assert.equal(inventory.codexAccountInventory?.confirmed, true, 'Complete native inventory remains visible without a reusable account identity');
      assert.equal(inventory.installations.filter(item => item.pluginOrigin === 'account').length, 1);
    }
  } finally { if (originalRoot === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = originalRoot; await rm(home, { recursive: true, force: true }); }
});

test('unreadable skill roots warn and retain confirmed entries as stale until a successful scan', async () => {
  const { home, project } = await fixture();
  const root = join(home, '.claude', 'skills');
  const savedRoot = `${root}-saved`;
  const adapter = createAgentsAdapter({ home, run: async (_command, args) => ({ stdout: args[0] === '--version' ? '2.1.295' : '[]', stderr: '', code: 0 }), codexSkills: async () => ({ data: [] }) });
  try {
    const initial = await adapter.inventory(project);
    assert.ok(initial.installations.some(item => item.name === 'personal'));
    await rename(root, savedRoot); await writeFile(root, 'Unreadable as a directory');
    const failed = await adapter.inventory(project);
    assert.ok(failed.warnings.some(warning => warning.includes(root) && warning.includes('Skill inventory unavailable')));
    for (const name of ['personal', 'addon-skill']) {
      const retained = failed.installations.find(item => item.name === name)!;
      assert.ok(retained, `retain ${name}`);
      assert.ok(retained.staleAt); assert.equal(retained.enabled, null); assert.match(retained.readOnlyReason!, /could not be read/);
      await assert.rejects(adapter.setMode({ installation: retained, mode: 'off', settingScope: 'user' }), /Refresh the native inventory/);
    }
    assert.equal(failed.installations.find(item => item.name === 'project-only')!.staleAt, undefined);
    await rm(root); await rename(savedRoot, root);
    const recovered = await adapter.inventory(project);
    assert.equal(recovered.installations.find(item => item.name === 'personal')!.staleAt, undefined);
    assert.equal(recovered.warnings.some(warning => warning.includes('Skill inventory unavailable')), false);
    await rm(root, { recursive: true });
    const removed = await adapter.inventory(project);
    assert.equal(removed.installations.some(item => item.name === 'personal'), false);
    assert.equal(removed.warnings.some(warning => warning.includes('Skill inventory unavailable')), false);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('an unreadable individual skill retains only its previous confirmed row', async () => {
  const { home, project } = await fixture();
  const path = join(home, '.claude', 'skills', 'personal', 'SKILL.md');
  const adapter = createAgentsAdapter({ home, run: async (_command, args) => ({ stdout: args[0] === '--version' ? '2.1.295' : '[]', stderr: '', code: 0 }), codexSkills: async () => ({ data: [] }) });
  try {
    await adapter.inventory(project);
    await rm(path); await mkdir(path);
    const failed = await adapter.inventory(project);
    assert.ok(failed.warnings.some(warning => warning.includes(path)));
    assert.ok(failed.installations.find(item => item.name === 'personal')!.staleAt);
    assert.equal(failed.installations.find(item => item.name === 'addon-skill')!.staleAt, undefined);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('Claude reports unknown for malformed user or project settings, then recovers without writes', async () => {
  const { home, project } = await fixture();
  const adapter = createAgentsAdapter({ home, run: async () => ({ stdout: '2.1.295\n', stderr: '', code: 0 }), codexSkills: async () => ({ data: [] }) });
  try {
    for (const [file, invalid] of [[join(home, '.claude', 'settings.json'), '{'], [join(project, '.claude', 'settings.local.json'), '{"skillOverrides":[]}']]) {
      const saved = await readFile(file);
      await writeFile(file, invalid);
      const broken = await adapter.inventory(project);
      assert.ok(broken.warnings.some(w => w.includes(file)));
      const skill = broken.installations.find(i => i.name === 'personal')!;
      assert.equal(skill.enabled, null);
      assert.equal(skill.mode, undefined);
      assert.equal(await readFile(file, 'utf8'), invalid);
      await writeFile(file, saved);
      assert.equal((await adapter.inventory(project)).installations.find(i => i.name === 'personal')!.enabled, false);
    }
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('native inventory hides only Relay temporary directories while a replacement is being prepared', async () => {
  const { home } = await fixture();
  try {
    const stage = '.relay-00000000-0000-4000-abcd-000000000000';
    for (const name of [stage, '.relay-normal']) {
      const path = join(home, '.claude', 'skills', name);
      await mkdir(path); await writeFile(join(path, 'SKILL.md'), skill(name));
    }
    const adapter = createAgentsAdapter({ home, run: async () => ({ stdout: '2.1.295\n', stderr: '', code: 0 }), codexSkills: async () => ({data:[{cwd:home, errors:[], skills:[{name:stage,enabled:true,scope:'user',path:join(home,'.agents','skills',stage,'SKILL.md')}]}]}) });
    const data = await adapter.inventory();
    assert.ok(data.installations.some(i => i.name === '.relay-normal'));
    assert.equal(data.installations.filter(i => i.name === stage).length, 0);
  } finally { await rm(home, { recursive: true, force: true }); }
});
