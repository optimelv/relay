import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, readdir, realpath, rm, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import type { AgentId, AgentUpdate, ReviewPlan } from '../src/shared/types.js';

const packages = { codex: '@openai/codex', claude: '@anthropic-ai/claude-code' };
type RunResult = { stdout: string; stderr: string; code: number };
type Runner = (command: string, args: string[], timeout?: number) => Promise<RunResult>;
export interface AgentRuntime {
  agent: AgentId; command: string; resolvedPath: string; currentVersion: string; signature: string;
  method: AgentUpdate['method']; channel: string; configuredChannel?: 'stable' | 'latest' | null; installer?: string; args?: string[]; packageName?: string; prefix?: string; disabledReason?: string; needsRepair?: boolean; receiptVersion?: string;
}
export interface AgentUpdatePin { runtime: AgentRuntime; latestVersion: string }
export interface AgentUpdater {
  status(): Partial<Record<AgentId, AgentUpdate>>;
  check(force?: boolean): Promise<Partial<Record<AgentId, AgentUpdate>>>;
  preview(agent: AgentId): Promise<{ pin?: AgentUpdatePin; view: Omit<ReviewPlan, 'id'> }>;
  apply(pin: AgentUpdatePin): Promise<string>;
}
interface Environment {
  home: string; codexCommand?: string; claudeCommand?: string; platform?: string; arch?: string; path?: string; claudeConfigDir?: string; managedSettingsPath?: string;
  run?: Runner; latest?: (runtime: AgentRuntime) => Promise<string>; now?: () => number;
}
const run: Runner = (command, args, timeout = 12_000) => new Promise((resolveResult, reject) => {
  execFile(command, args, { timeout, maxBuffer: 512 * 1024, cwd: '/', env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: '1', HOMEBREW_NO_ENV_HINTS: '1' } }, (error, stdout, stderr) => {
    if (error && !('code' in error)) return reject(error);
    resolveResult({ stdout, stderr, code: error ? (typeof error.code === 'number' ? error.code : 1) : 0 });
  });
});
export function parseAgentVersion(text: string): string | undefined {
  return /(?:^|\s|v)(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\s|$)/.exec(text.trim())?.[1];
}
export function newerVersion(candidate: string, current: string): boolean {
  const a = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(candidate); const b = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(current);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) if (+a[i] !== +b[i]) return +a[i] > +b[i];
  if (!a[4] || !b[4]) return Boolean(b[4] && !a[4]);
  const aa = a[4].split('.'); const bb = b[4].split('.');
  for (let i = 0; i < Math.max(aa.length, bb.length); i++) {
    if (aa[i] === bb[i]) continue;
    if (aa[i] === undefined || bb[i] === undefined) return bb[i] === undefined;
    const an = /^\d+$/.test(aa[i]); const bn = /^\d+$/.test(bb[i]);
    return an && bn ? +aa[i] > +bb[i] : an !== bn ? !an : aa[i] > bb[i];
  }
  return false;
}
async function json(path: string): Promise<Record<string, any>> {
  try { const value = JSON.parse(await readFile(path, 'utf8')); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid object'); return value; } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw new Error(`Cannot read update settings or receipt: ${path}`); }
}
async function present(path: string): Promise<boolean> {
  try { await access(path); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
}
async function fetched(url: string): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: 'error', headers: { Accept: 'application/json, text/plain' } });
  if (!response.ok) throw new Error(`Official version check failed (${response.status}).`);
  return response;
}
export async function officialLatest(runtime: AgentRuntime): Promise<string> {
  if (runtime.method === 'homebrew') {
    const kind = runtime.args?.[0] === '--cask' ? 'cask' : 'formula';
    const data = await (await fetched(`https://formulae.brew.sh/api/${kind}/${runtime.packageName!.split('/').at(-1)}.json`)).json() as Record<string, any>;
    return String(kind === 'cask' ? data.version : data.versions?.stable);
  }
  if (runtime.method === 'claude-native') return (await (await fetched(`https://downloads.claude.ai/claude-code-releases/${runtime.channel}`)).text()).trim();
  const data = await (await fetched(`https://registry.npmjs.org/${encodeURIComponent(packages[runtime.agent])}/${runtime.channel}`)).json() as Record<string, any>;
  return String(data.version);
}
export function createAgentUpdater(env: Environment): AgentUpdater {
  const runner = env.run || run; const now = env.now || Date.now; const latest = env.latest || officialLatest;
  let checked = -Infinity; let statuses: Partial<Record<AgentId, AgentUpdate>> = {};
  const commands = { codex: env.codexCommand || 'codex', claude: env.claudeCommand || 'claude' };
  async function executable(command: string): Promise<string> {
    const candidates = isAbsolute(command) ? [command] : (env.path ?? process.env.PATH ?? '').split(':').filter(Boolean).map(path => join(path, command));
    for (const path of candidates) { try { await access(path, constants.X_OK); return resolve(path); } catch {} }
    throw new Error('CLI executable is not available.');
  }
  async function executableIdentity(path: string): Promise<string> {
    const canonical = await realpath(path); const info = await stat(canonical);
    return `${canonical}:${info.size}:${info.mtimeMs}:${info.ino}`;
  }
  async function inspect(agent: AgentId): Promise<AgentRuntime> {
    const command = await executable(commands[agent]); const resolvedPath = await realpath(command);
    const output = await runner(command, ['--version']); const currentVersion = output.code === 0 ? parseAgentVersion(output.stdout) : undefined;
    const arch = env.arch || process.arch;
    const missingDependency = !currentVersion && output.code !== 0 && agent === 'codex' && (env.platform || process.platform) === 'darwin' && ['arm64', 'x64'].includes(arch) && output.stderr.includes(`Missing optional dependency @openai/codex-darwin-${arch}.`);
    if (!currentVersion && !missingDependency) throw new Error('Installed CLI version could not be verified.');
    const info = await stat(resolvedPath);
    const runtime: AgentRuntime = { agent, command, resolvedPath, currentVersion: currentVersion || '', signature: `${info.size}:${info.mtimeMs}`, method: 'unknown', channel: 'latest' };
    try {
      if ((env.platform || process.platform) !== 'darwin') return { ...runtime, disabledReason: 'CLI updates are supported only on macOS.' };
      let settings: Record<string, any> = {};
      if (agent === 'claude') {
        const configDir = env.claudeConfigDir || process.env.CLAUDE_CONFIG_DIR || join(env.home, '.claude');
        const managedPath = env.managedSettingsPath || '/Library/Application Support/ClaudeCode/managed-settings.json';
        const userSettings = await json(join(configDir, 'settings.json'));
        const managedSettings = await json(managedPath);
        settings = { ...userSettings, ...managedSettings, env: { ...userSettings.env, ...managedSettings.env } };
        const fragments = await readdir(join(dirname(managedPath), 'managed-settings.d')).catch(error => { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; });
        const additionalPolicy = process.env.CLAUDE_CODE_REMOTE_SETTINGS_PATH || settings.policyHelper || fragments.some(name => !name.startsWith('.') && name.endsWith('.json')) || (await Promise.all([join(configDir, 'remote-settings.json'), '/Library/Managed Preferences/com.anthropic.claudecode.plist', join('/Library/Managed Preferences', basename(env.home), 'com.anthropic.claudecode.plist')].map(present))).some(Boolean);
        if (additionalPolicy) return { ...runtime, disabledReason: 'Claude uses additional managed or remote policy. Relay cannot verify its update channel; update with the installed CLI.' };
        if (settings.autoUpdatesChannel !== undefined && !['latest', 'stable'].includes(settings.autoUpdatesChannel)) return { ...runtime, disabledReason: 'Unknown Claude update channel; use the installed CLI.' };
        runtime.configuredChannel = settings.autoUpdatesChannel ?? null;
        runtime.channel = settings.autoUpdatesChannel || 'latest';
        if ([process.env.DISABLE_UPDATES, settings.env?.DISABLE_UPDATES].some(value => ['1', 'true'].includes(String(value)))) return { ...runtime, disabledReason: 'Claude updates are disabled by DISABLE_UPDATES.' };
        // Managed version limits cannot be bypassed by a package-manager upgrade.
        if (settings.minimumVersion || settings.requiredMaximumVersion) return { ...runtime, disabledReason: 'Claude version limits are configured; use its native updater to preserve that policy.' };
      } else if (currentVersion?.includes('-')) runtime.channel = currentVersion.includes('-alpha.') ? 'alpha' : 'unknown';
      const npmSegment = `/lib/node_modules/${packages[agent]}/`;
      const npmIndex = resolvedPath.indexOf(npmSegment);
      if (npmIndex >= 0) {
        const prefix = resolvedPath.slice(0, npmIndex); const packageRoot = join(prefix, 'lib', 'node_modules', packages[agent]); const manifest = await json(join(packageRoot, 'package.json'));
        if (missingDependency) {
          const dependency = `@openai/codex-darwin-${arch}`; const target = arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
          const absent = !(await Promise.all([join(packageRoot, 'node_modules', dependency, 'package.json'), join(prefix, 'lib', 'node_modules', dependency, 'package.json'), join(packageRoot, 'vendor', target, 'bin', 'codex')].map(present))).some(Boolean);
          if (manifest.name !== packages.codex || parseAgentVersion(manifest.version || '') !== manifest.version || manifest.bin?.codex !== 'bin/codex.js' || resolvedPath !== join(packageRoot, 'bin', 'codex.js') || command !== join(prefix, 'bin', 'codex') || manifest.optionalDependencies?.[dependency] !== `npm:@openai/codex@${manifest.version}-darwin-${arch}` || !absent) throw new Error('Broken CLI installation cannot be verified for repair. Use its original installer.');
          runtime.needsRepair = true; runtime.receiptVersion = manifest.version;
          if (manifest.version.includes('-')) runtime.channel = manifest.version.includes('-alpha.') ? 'alpha' : 'unknown';
        } else if (manifest.name !== packages[agent] || manifest.version !== currentVersion) return { ...runtime, disabledReason: 'npm receipt does not match the active CLI.' };
        const installer = join(prefix, 'bin', 'npm'); await access(installer, constants.X_OK);
        const npmPrefix = await runner(installer, ['prefix', '--global']);
        if (npmPrefix.code || await realpath(npmPrefix.stdout.trim()).catch(() => '') !== await realpath(prefix)) return { ...runtime, disabledReason: 'The npm manager does not own this CLI prefix.' };
        return { ...runtime, method: 'npm', installer, prefix, packageName: packages[agent], signature: `${runtime.signature}:${JSON.stringify(manifest)}:${await executableIdentity(installer)}:${await executableIdentity(await executable('node'))}`, ...(runtime.channel === 'unknown' ? { disabledReason: 'This Codex prerelease channel is not supported.' } : {}) };
      }
      if (!currentVersion) throw new Error('Broken CLI installation cannot be verified for repair. Use its original installer.');
      const brewMatch = /^(.*)\/(Cellar|Caskroom)\/(codex|claude-code|claude-code@latest)\//.exec(resolvedPath);
      if (brewMatch) {
        const [, prefix, location, name] = brewMatch; const installer = join(prefix, 'bin', 'brew'); await access(installer, constants.X_OK);
        if ((agent === 'codex') !== (name === 'codex')) return { ...runtime, disabledReason: 'Homebrew package does not match the active CLI.' };
        const flag = location === 'Caskroom' ? '--cask' : '--formula';
        const receipt = await runner(installer, ['info', '--json=v2', flag, name]);
        const data = receipt.code === 0 ? JSON.parse(receipt.stdout) : {};
        const item = flag === '--cask' ? data.casks?.find((item: any) => item.token === name) : data.formulae?.find((item: any) => item.name === name);
        const officialTap = flag === '--cask' ? 'homebrew/cask' : 'homebrew/core';
        if (item?.tap !== officialTap || (flag === '--formula' && ![name, `${officialTap}/${name}`].includes(item?.full_name))) return { ...runtime, disabledReason: 'This Homebrew package is not verified as an official core formula or cask.' };
        const installed = flag === '--cask' ? item?.installed : item?.installed?.map((item: any) => item.version);
        if (!(Array.isArray(installed) ? installed : [installed]).some(version => parseAgentVersion(String(version)) === currentVersion)) return { ...runtime, disabledReason: 'Homebrew receipt does not match the active CLI.' };
        const channel = agent === 'claude' && name === 'claude-code' ? 'stable' : 'latest';
        const disabledReason = agent === 'claude' && runtime.configuredChannel && runtime.configuredChannel !== channel ? `Claude is configured for ${runtime.configuredChannel}, but the installed Homebrew package uses ${channel}. Update through Claude or align the installation channel before reviewing.` : undefined;
        return { ...runtime, method: 'homebrew', installer, packageName: `${officialTap}/${name}`, args: [flag], channel, disabledReason, signature: `${runtime.signature}:${JSON.stringify({ installed, tap: item.tap, full_name: item.full_name, token: item.token, ruby_source_checksum: item.ruby_source_checksum, urls: item.urls })}:${await executableIdentity(installer)}` };
      }
      if (agent === 'claude' && command === join(env.home, '.local', 'bin', 'claude') && resolvedPath === join(env.home, '.local', 'share', 'claude', 'versions', currentVersion)) {
        return { ...runtime, method: 'claude-native', installer: command };
      }
      return { ...runtime, disabledReason: 'Installation method is not verified. Update this CLI with its original installer.' };
    } catch (error) {
      return { ...runtime, disabledReason: error instanceof Error ? error.message : String(error) };
    }
  }
  async function checkedRuntime(agent: AgentId): Promise<{ runtime?: AgentRuntime; update: AgentUpdate }> {
    let runtime: AgentRuntime | undefined;
    try {
      runtime = await inspect(agent);
      if (runtime.channel === 'unknown' || (env.platform || process.platform) !== 'darwin') return { runtime, update: { currentVersion: runtime.currentVersion, method: runtime.method, available: false, disabledReason: runtime.disabledReason, checkedAt: new Date(now()).toISOString() } };
      const version = await latest(runtime);
      if (parseAgentVersion(version) !== version) throw new Error('Official source returned an invalid release version.');
      return { runtime, update: { currentVersion: runtime.currentVersion, latestVersion: version, method: runtime.method, available: Boolean(runtime.needsRepair) || newerVersion(version, runtime.currentVersion), needsRepair: runtime.needsRepair, disabledReason: runtime.disabledReason, checkedAt: new Date(now()).toISOString() } };
    } catch (error) { return { runtime, update: { currentVersion: runtime?.currentVersion || '', method: runtime?.method || 'unknown', available: false, checkedAt: new Date(now()).toISOString(), disabledReason: error instanceof Error ? error.message : String(error) } }; }
  }
  function invocation(runtime: AgentRuntime, version: string): { command: string; args: string[] } {
    if (runtime.method === 'npm') return { command: runtime.installer!, args: ['install', '--global', '--prefix', runtime.prefix!, '--include=optional', `${runtime.packageName}@${version}`] };
    if (runtime.method === 'homebrew') return { command: runtime.installer!, args: ['upgrade', ...runtime.args!, runtime.packageName!] };
    if (runtime.method === 'claude-native') return { command: runtime.command, args: ['update'] };
    throw new Error('No verified updater is available.');
  }
  return {
    status: () => structuredClone(statuses),
    async check(force = false) {
      if (!force && now() - checked < 60 * 60 * 1000) return structuredClone(statuses);
      checked = now();
      await Promise.all((['codex', 'claude'] as const).map(async agent => { statuses[agent] = (await checkedRuntime(agent)).update; }));
      return structuredClone(statuses);
    },
    async preview(agent) {
      const { runtime, update } = await checkedRuntime(agent); statuses[agent] = update;
      const pin = runtime && !runtime.disabledReason && update.available && update.latestVersion ? { runtime, latestVersion: update.latestVersion } : undefined;
      const call = pin ? invocation(runtime!, pin.latestVersion) : undefined;
      const summary = pin ? runtime!.needsRepair ? `Repair the verified npm installation using release ${pin.latestVersion}. Its native component is missing; the active CLI version is unavailable. The installation receipt records ${runtime!.receiptVersion}.` : runtime!.method === 'npm' ? `Upgrade the installed CLI from ${runtime!.currentVersion} to ${pin.latestVersion}.` : `Update the installed CLI using the ${runtime!.channel} channel; currently available version: ${pin.latestVersion}.` : update.disabledReason || 'The installed CLI is already current.';
      return { pin, view: { kind: 'agent-update', agent, title: `${runtime?.needsRepair ? 'Repair' : 'Update'} ${agent === 'codex' ? 'Codex' : 'Claude Code'}`, summary, scopeLabel: runtime?.command || 'Native CLI', installer: runtime?.method, command: call ? [call.command, ...call.args].map(value => JSON.stringify(value)).join(' ') : undefined, currentVersion: runtime?.needsRepair ? 'Unavailable' : runtime?.currentVersion, latestVersion: update.latestVersion, canApply: Boolean(pin), warnings: ['Native CLI updates cannot be undone by Relay. The package manager may update its own receipts or dependencies.', ...(runtime?.method === 'npm' ? ['Relay checks versions on npmjs.org. Installation uses your existing npm registry and authentication settings; Relay does not independently verify the downloaded package.', 'Relay first installs and verifies this release in a temporary directory, using your existing npm cache. Codex native components are required in that check. Download or version-check failures stop before the installed CLI is changed.'] : []), ...(['homebrew', 'claude-native'].includes(runtime?.method || '') ? ['The native updater chooses the current release at execution time; Relay rechecks the reviewed channel and release immediately before starting, then verifies the active CLI version.'] : []), ...(update.disabledReason ? [update.disabledReason] : [])] } };
    },
    async apply(pin) {
      const current = await inspect(pin.runtime.agent);
      if (JSON.stringify(current) !== JSON.stringify(pin.runtime)) throw new Error('The installed CLI or update channel changed after review. Create a new plan.');
      if (await latest(current) !== pin.latestVersion) throw new Error('The official release changed after review. Create a new plan.');
      const stage = current.method === 'npm' ? await mkdtemp(join(tmpdir(), 'relay-cli-stage-')) : undefined;
      try {
        if (stage) {
          const required = [`${current.packageName}@${pin.latestVersion}`, ...(current.agent === 'codex' ? [`@openai/codex-darwin-${env.arch || process.arch}@npm:@openai/codex@${pin.latestVersion}-darwin-${env.arch || process.arch}`] : [])];
          let staged: RunResult;
          try { staged = await runner(current.installer!, ['install', '--prefix', stage, '--include=optional', ...required], 10 * 60 * 1000); }
          catch { throw new Error('CLI download preflight failed. The installed CLI was left unchanged. Review your npm connection and try a new plan.'); }
          if (staged.code) throw new Error(`CLI download preflight failed with exit status ${staged.code}. The installed CLI was left unchanged. Review your npm connection and try a new plan.`);
          const stagedCommand = join(stage, 'node_modules', '.bin', current.agent === 'codex' ? 'codex' : 'claude');
          let verified = false;
          try { await access(stagedCommand, constants.X_OK); const version = await runner(stagedCommand, ['--version']); verified = !version.code && parseAgentVersion(version.stdout) === pin.latestVersion; } catch {}
          if (!verified) throw new Error('CLI preflight could not verify the requested release. The installed CLI was left unchanged. Review the download and create a new plan.');
          if (JSON.stringify(await inspect(current.agent)) !== JSON.stringify(pin.runtime)) throw new Error('The installed CLI or update channel changed during preflight. Create a new plan.');
          if (await latest(current) !== pin.latestVersion) throw new Error('The official release changed during preflight. Create a new plan.');
        }
        const call = invocation(current, pin.latestVersion);
        let result: RunResult;
        try { result = await runner(call.command, call.args, 10 * 60 * 1000); } catch (error) { result = { stdout: '', stderr: error instanceof Error ? error.message : String(error), code: 1 }; }
        const after = await checkedRuntime(current.agent); statuses[current.agent] = after.update;
        const actual = after.runtime?.currentVersion;
        if (!actual) throw new Error('CLI update failed verification. Active version: unavailable. The native component is still missing or could not run. Refresh and review a repair before another attempt; Relay has no CLI rollback.');
        if (!result.code && actual === pin.latestVersion) return `${current.agent === 'codex' ? 'Codex' : 'Claude Code'} updated to ${actual}. Relay cannot undo this CLI update.`;
        throw new Error(`CLI update could not be fully verified. Active version: ${actual}. ${result.code ? `Updater failed with exit status ${result.code}. Use the original installer to troubleshoot.` : `Expected ${pin.latestVersion}; the active executable may not have changed.`} Refresh and review the actual state before another attempt. Relay has no CLI rollback.`);
      } finally { if (stage) await rm(stage, { recursive: true, force: true }).catch(() => undefined); }
    },
  };
}
