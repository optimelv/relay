import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createConnection } from 'node:net';
import { promisify } from 'node:util';

// No model request and no credential access. Keep HOME intact and test only disposable project writes.
assert.equal(process.platform, 'darwin');
const root = resolve('.');
const fixture = await mkdtemp('/private/tmp/relay-native-preflight-');
const project = join(fixture, 'project');
const data = join(fixture, 'data');
const home = join(fixture, 'native');
const appRoot = join(root, 'release/Relay-darwin-arm64/Relay.app/Contents');
const env = { ...process.env, CODEX_HOME: join(home, 'codex'), CLAUDE_CONFIG_DIR: join(home, 'claude'), RELAY_DATA_DIR: data, XDG_STATE_HOME: join(fixture, 'state') };
delete env.ELECTRON_RUN_AS_NODE;
delete env.RELAY_DEV_URL;
const run = promisify(execFile);
const call = async (tool, input = {}) => JSON.parse((await run(process.execPath, [join(appRoot, 'Resources/app.asar.unpacked/.electron/cli.cjs'), tool, JSON.stringify(input)], { cwd: project, env, timeout: 180_000, maxBuffer: 16 * 1024 * 1024 })).stdout);
const result = { startedAt: new Date().toISOString(), homePreserved: env.HOME === process.env.HOME, modelRequests: 0, fixture, checks: [], passed: false, cleanup: false };
let app;
const ready = () => new Promise(resolveReady => {
  const socket = createConnection(join(data, 'relay.sock'));
  socket.on('connect', () => { socket.destroy(); resolveReady(true); });
  socket.on('error', () => resolveReady(false));
});
try {
  for (const dir of [project, data, env.CODEX_HOME, env.CLAUDE_CONFIG_DIR]) await mkdir(dir, { recursive: true });
  for (const directory of ['.agents', '.claude']) {
    const skills = join(project, directory, 'skills');
    await mkdir(skills, { recursive: true });
    await cp(join(root, 'skills/relay-hub'), join(skills, 'relay-hub'), { recursive: true });
  }
  app = spawn(join(appRoot, 'MacOS/Relay'), ['--relay-headless'], { cwd: project, env, stdio: 'ignore' });
  const deadline = Date.now() + 30_000;
  while (!await ready()) {
    assert.equal(app.exitCode, null);
    assert.ok(Date.now() < deadline, 'Owned packaged app socket startup timeout');
    await new Promise(resolveWait => setTimeout(resolveWait, 100));
  }
  await call('project_add', { path: project });
  const personal = await call('library_list');
  assert.equal(personal.selectedProjectId, null);
  const baseline = await call('library_list', { projectPath: project });
  assert.equal(baseline.selectedProjectId, baseline.projects.find(item => item.path === project)?.id);
  for (const agent of ['codex', 'claude']) {
    const prefix = join(project, agent === 'codex' ? '.agents' : '.claude', 'skills') + '/';
    const fixtureSkill = baseline.packages.flatMap(pack => pack.installations).find(item => item.agent === agent && item.name === 'relay-hub' && item.path.startsWith(prefix));
    assert.ok(fixtureSkill, `${agent} fixture project skill must be visible without changing HOME`);
    const preview = await call('skill_install_preview', { url: 'https://github.com/emilkowalski/skills/tree/main/skills/break-ui', agent, scope: 'project', projectPath: project });
    assert.equal(preview.canApply, true);
    assert.equal(preview.items.length, 1);
    assert.equal(preview.items[0].name, 'break-ui');
    assert.ok(preview.items.every(item => item.destination.startsWith(prefix)), 'Every install target must remain inside the fixture project');
    const applied = await call('plan_apply', { planId: preview.id, itemIds: [preview.items[0].id] });
    const installed = applied.snapshot.packages.flatMap(pack => pack.installations).find(item => item.agent === agent && item.name === 'break-ui' && item.path.startsWith(prefix));
    assert.ok(installed);
    assert.match(await readFile(installed.path, 'utf8'), /name: break-ui/);
    const removal = await call('skill_action_preview', { installationId: installed.id, action: 'remove', projectPath: project });
    assert.equal(removal.canApply, true);
    assert.ok(removal.scopeLabel.startsWith(prefix), 'The removal target must remain inside the fixture project');
    assert.equal(removal.scopeLabel, join(installed.path, '..'));
    await call('plan_apply', { planId: removal.id });
    await assert.rejects(readFile(installed.path), { code: 'ENOENT' });
    result.checks.push({ agent, fixtureSkillVisible: true, previewTargetsProjectOnly: true, explicitInstallApply: true, nativeFileVerified: true, previewRemovalTargetsProjectOnly: true, removalVerified: true, revision: preview.revision });
  }
  assert.equal((await call('library_list')).selectedProjectId, null);
  result.passed = true;
} catch (error) { result.error = error.message; process.exitCode = 1; }
finally {
  if (app && app.exitCode === null && app.signalCode === null) {
    const exited = new Promise(resolveExit => app.once('close', resolveExit));
    app.kill('SIGTERM');
    const timer = setTimeout(() => { if (app.exitCode === null && app.signalCode === null) app.kill('SIGKILL'); }, 5000);
    await exited;
    clearTimeout(timer);
  }
  result.ownedAppExited = !app || app.exitCode !== null || app.signalCode !== null;
  await rm(fixture, { recursive: true, force: true });
  result.cleanup = true;
  result.completedAt = new Date().toISOString();
  await writeFile(join(root, 'artifacts/native-agent-preflight.json'), JSON.stringify(result, null, 2) + '\n');
  const summaryPath = join(root, 'artifacts/native-agent-results.json');
  const summary = JSON.parse(await readFile(summaryPath, 'utf8'));
  summary.finalRunnerPreflight = result;
  await writeFile(summaryPath, JSON.stringify(summary, null, 2) + '\n');
  console.log(JSON.stringify(result));
}
