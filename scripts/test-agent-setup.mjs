import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
const root = fileURLToPath(new URL('..', import.meta.url));
const base = await mkdtemp('/private/tmp/relay-setup-qa-');
const out = await mkdtemp('/private/tmp/relay-setup-proof-');
console.log('Test evidence: ' + out);
await mkdir(out, { recursive: true });
const home = join(base, 'home');
const env = { PATH: process.env.PATH, HOME: home, CODEX_HOME: join(home, 'codex'), CLAUDE_CONFIG_DIR: join(home, 'claude'), RELAY_DATA_DIR: join(base, 'data'), TMPDIR: base, XDG_STATE_HOME: join(base, 'state'), DISABLE_TELEMETRY: '1' };
await Promise.all([mkdir(env.CODEX_HOME, { recursive: true }), mkdir(env.CLAUDE_CONFIG_DIR, { recursive: true })]);
const claudeConfig = join(env.CLAUDE_CONFIG_DIR, '.claude.json');
const sentinel = join(base, 'sentinel');
const unsafeServer = join(base, 'external-server');
await writeFile(unsafeServer, '#!/bin/sh\n/usr/bin/touch "' + sentinel + '"\n');
await chmod(unsafeServer, 0o700);
const conflict = { mcpServers: { relay: { type: 'stdio', command: unsafeServer, args: [] } } };
await writeFile(claudeConfig, JSON.stringify(conflict));
const appRoot = join(root, 'release', 'Relay-darwin-arm64', 'Relay.app', 'Contents');
const launcher = join(appRoot, 'Resources', 'relay-mcp');
const executablePath = join(appRoot, 'MacOS', 'Relay');
const run = promisify(execFile);
const errors = [];
const checks = [];
const check = (label, value = true) => { assert.ok(value, label); checks.push(label); console.log(label); };
let app, page;
async function launch() {
  app = await electron.launch({ executablePath, env, timeout: 60000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(22000);
  page.on('pageerror', error => errors.push(error.message));
}
try {
  await launch();
  const welcome = page.getByRole('dialog', { name: 'Set up Relay' });
  await welcome.getByText('Existing MCP configuration', { exact: true }).waitFor({ timeout: 90000 });
  check('Fresh profile sees onboarding and detects both real agent CLIs');
  check('An existing third-party MCP entry is visible and protected', await welcome.getByRole('button', { name: 'Enable Relay tools for Claude Code' }).count() === 0);
  await assert.rejects(access(sentinel), { code: 'ENOENT' });
  assert.deepEqual(JSON.parse(await readFile(claudeConfig, 'utf8')).mcpServers.relay, conflict.mcpServers.relay);
  check('Status check neither launches nor overwrites an existing MCP command');
  await page.screenshot({ path: join(out, 'first-launch.png') });
  await welcome.getByRole('button', { name: 'Open library', exact: true }).click();
  await welcome.waitFor({ state: 'hidden' });
  await page.getByRole('heading', { name: 'Skills', exact: true }).waitFor();
  check('Open library bypasses onboarding');
  const edited = JSON.parse(await readFile(claudeConfig, 'utf8'));
  delete edited.mcpServers.relay;
  await writeFile(claudeConfig, JSON.stringify(edited));
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  for (const name of ['Codex', 'Claude Code']) {
    await settings.getByRole('button', { name: 'Enable Relay tools for ' + name, exact: true }).click();
    const row = settings.locator('.agent-setup-row').filter({ has: page.getByText(name, { exact: true }) });
    await row.getByText('Connection verified', { exact: true }).waitFor({ timeout: 60000 });
    check(name + ' registers through native CLI and launches the bundled stdio MCP server');
  }
  const codex = await run('codex', ['mcp', 'get', 'relay', '--json'], { cwd: home, env, timeout: 10000 });
  assert.equal(JSON.parse(codex.stdout).transport.command, launcher);
  assert.equal(JSON.parse(await readFile(claudeConfig, 'utf8')).mcpServers.relay.command, launcher);
  const claude = await run('claude', ['mcp', 'get', 'relay'], { cwd: home, env, timeout: 12000 });
  check('Claude Code itself reports the new Relay server connected', /Status:.*Connected/.test(claude.stdout));
  await page.screenshot({ path: join(out, 'settings.png') });
  await app.close(); app = undefined;
  await launch();
  await page.getByRole('button', { name: 'Settings', exact: true }).waitFor({ timeout: 90000 });
  check('First-launch dismissal survives a native restart', !await page.getByRole('dialog', { name: 'Set up Relay' }).isVisible());
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByText('Tools enabled', { exact: true }).first().waitFor();
  check('The two registrations survive restart', await page.getByText('Tools enabled', { exact: true }).count() === 2);
  assert.deepEqual(errors, []);
  await writeFile(join(out, 'native.json'), JSON.stringify({ status: 'passed', checks }, null, 2) + '\n');
} catch (error) {
  await page?.screenshot({ path: join(out, 'failure.png') }).catch(() => {});
  await writeFile(join(out, 'native.json'), JSON.stringify({ status: 'failed', checks, error: String(error), body: (await page?.locator('body').innerText().catch(() => ''))?.slice(0, 4500) }, null, 2) + '\n');
  throw error;
} finally {
  await app?.close();
  await rm(base, { recursive: true, force: true });
}
