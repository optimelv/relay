import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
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
const appRoot = await realpath(join(process.argv[2] || join(root, 'release', 'Relay-darwin-arm64', 'Relay.app'), 'Contents'));
const launcher = join(appRoot, 'Resources', 'relay-mcp');
const executablePath = join(appRoot, 'MacOS', 'Relay');
const run = promisify(execFile);
const errors = [];
const checks = [];
const check = (label, value = true) => { assert.ok(value, label); checks.push(label); console.log(label); };
let app, page;
async function launch(binary = executablePath) {
  app = await electron.launch({ executablePath: binary, env, timeout: 60000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(22000);
  page.on('pageerror', error => errors.push(error.message));
}
try {
  // Optional second bundle is the app on the read-only disk. The same profile
  // must still offer setup when subsequently launching the installed copy.
  if (process.argv[3]) {
    const mounted = await realpath(join(process.argv[3], 'Contents', 'MacOS', 'Relay'));
    await launch(mounted);
    const preview = page.getByRole('dialog', { name: 'Set up Relay' });
    await preview.getByText('Move Relay to Applications and open it there to enable agent tools.').waitFor();
    check('Installer preview offers no tool registration', !await preview.getByRole('button', { name: /Enable Relay tools/ }).count());
    await preview.getByRole('button', { name: 'Open library' }).click();
    await preview.waitFor({ state: 'hidden' });
    await app.close(); app = undefined;
  }
  await launch();
  const welcome = page.getByRole('dialog', { name: 'Set up Relay' });
  await welcome.getByText(/^Existing MCP configuration(?:\s*Signed (?:in|out))?$/).waitFor({ timeout: 90000 });
  check('Fresh profile sees onboarding and detects both real agent CLIs');
  check('An existing third-party MCP entry is visible and protected', await welcome.getByRole('button', { name: 'Enable Relay tools for Claude Code' }).count() === 0);
  await assert.rejects(access(sentinel), { code: 'ENOENT' });
  assert.deepEqual(JSON.parse(await readFile(claudeConfig, 'utf8')).mcpServers.relay, conflict.mcpServers.relay);
  check('Status check neither launches nor overwrites an existing MCP command');
  const artwork = welcome.locator('.onboarding-art img');
  await artwork.evaluate(image => image.decode());
  const initialSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getContentSize());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(720, 560));
  await page.waitForFunction(() => innerWidth === 720 && innerHeight === 560);
  check('The minimum window fits the setup actions and keeps the welcome artwork still', await welcome.evaluate(dialog => {
    const image = dialog.querySelector('.onboarding-art img');
    return image.offsetWidth > 0 && getComputedStyle(image).animationName === 'none'
      && dialog.scrollWidth <= dialog.clientWidth && dialog.scrollHeight <= dialog.clientHeight;
  }));
  await page.screenshot({ path: join(out, 'first-launch-small.png') });
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), initialSize);
  await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, initialSize);
  await page.emulateMedia({ reducedMotion: null });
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
    await row.getByText(/^Connection verified(?:\s*Signed (?:in|out))?$/).waitFor({ timeout: 60000 });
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
  await page.getByText(/^Tools enabled(?:\s*Signed (?:in|out))?$/).first().waitFor();
  check('The two registrations survive restart', await page.getByText(/^Tools enabled(?:\s*Signed (?:in|out))?$/).count() === 2);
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
