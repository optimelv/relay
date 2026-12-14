import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { parseFrontmatter } from '../vendor/frontmatter.js';
import type { AgentId, AgentStatus, Installation, NativeMarketplace, SkillMode } from '../src/shared/types.js';
import type { AgentEnvironment, AgentInventory, AgentsAdapter, ModeChange } from './agent-contract.js';
import { assertSafeRoot } from './files.js';
import { codexAccountContext, codexCredentialStorage, parseCodexInstalled } from './codex-installed.js';
import { nativeSkillLocations } from './install-source.js';
import { nativeAgentRoot } from './native-roots.js';

const OUTPUT_LIMIT = 2_000_000;
const PROCESS_TIMEOUT_MS = 12_000;
const APP_SERVER_TIMEOUT_MS = 15_000;

function stopAppServer(child: ChildProcessWithoutNullStreams, grouped: boolean): void {
  const terminate = (signal: NodeJS.Signals) => { try { if (grouped && child.pid) process.kill(-child.pid, signal); else child.kill(signal); } catch { /* the owned process may have exited */ } };
  terminate('SIGTERM');
  child.stdin.destroy(); child.stdout.destroy(); child.stderr.destroy();
  setTimeout(() => terminate('SIGKILL'), 250).unref();
}

type RunResult = { stdout: string; stderr: string; code: number };
type Runner = (command: string, args: string[], cwd?: string) => Promise<RunResult>;
type AppServer = (cwd?: string) => Promise<unknown>;

interface InternalEnvironment extends AgentEnvironment {
  run?: Runner;
  codexSkills?: AppServer;
  codexInstalled?: AppServer;
  codexAuthStorage?: AppServer;
}

type ClaudePlugin = {
  id?: string; version?: string; scope?: string; enabled?: boolean | null;
  installPath?: string; projectEnabled?: boolean;
};

type CodexPlugin = { pluginId: string; name: string; marketplaceName: string; version?: string | null; enabled: boolean; installed: boolean };

function idFor(agent: 'codex' | 'claude', path: string, context = ''): string {
  return createHash('sha256').update(`${agent}\0${context}\0${resolve(path)}`).digest('hex').slice(0, 24);
}

function valueMode(value: unknown): SkillMode {
  return value === 'on' || value === 'name-only' || value === 'user-invocable-only' || value === 'off' ? value : 'on';
}

function commandVersion(command: string, args: string[] = ['--version'], runner: Runner = run): Promise<string | undefined> {
  return runner(command, args).then((result) => result.code === 0 ? result.stdout.trim().split(/\r?\n/)[0]?.slice(0, 200) : undefined).catch(() => undefined);
}

function run(command: string, args: string[], cwd?: string): Promise<RunResult> {
  return new Promise((resolveResult, reject) => {
    let stdout = '';
    let stderr = '';
    let killed = false;
    let settled = false;
    let force: ReturnType<typeof setTimeout> | undefined;
    const grouped = process.platform !== 'win32';
    const child = spawn(command, args, { cwd, shell: false, detached: grouped, stdio: ['ignore', 'pipe', 'pipe'] });
    const terminate = (signal: NodeJS.Signals) => {
      try { if (grouped && child.pid) process.kill(-child.pid, signal); else child.kill(signal); } catch { /* the process may already have exited */ }
    };
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true; clearTimeout(timer); if (force) clearTimeout(force);
      resolveResult({ stdout, stderr: killed ? `${stderr}\nProcess exceeded its time or output limit` : stderr, code: killed ? 1 : code ?? 1 });
    };
    const stop = () => {
      if (killed || settled) return;
      killed = true; terminate('SIGTERM');
      force = setTimeout(() => {
        terminate('SIGKILL'); child.stdout.destroy(); child.stderr.destroy(); finish(1);
      }, 250);
    };
    const timer = setTimeout(stop, PROCESS_TIMEOUT_MS);
    const append = (target: 'stdout' | 'stderr', chunk: unknown) => {
      const next = String(chunk);
      if (stdout.length + stderr.length + next.length > OUTPUT_LIMIT) {
        stop();
        return;
      }
      if (target === 'stdout') stdout += next;
      else stderr += next;
    };
    child.stdout.on('data', (chunk) => append('stdout', chunk));
    child.stderr.on('data', (chunk) => append('stderr', chunk));
    child.on('error', (error) => { if (settled) return; settled = true; clearTimeout(timer); if (force) clearTimeout(force); reject(error); });
    child.on('close', (code) => {
      if (killed) terminate('SIGKILL');
      finish(code);
    });
  });
}

async function jsonFile(path: string): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch { return {}; }
}

async function writableJson(path: string): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('settings root is not an object');
    const settings = parsed as Record<string, unknown>;
    if (settings.skillOverrides !== undefined) {
      const overrides = settings.skillOverrides;
      if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides) ||
          Object.values(overrides).some(value => valueMode(value) !== value)) throw new Error('Invalid skill overrides');
    }
    return settings;
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw new Error(`Refusing to overwrite unreadable Claude settings at ${path}`);
  }
}

async function atomicJson(path: string, value: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.relay-${process.pid}-${Date.now()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
}

function frontmatter(text: string): { name?: string; description: string; version?: string } {
  try {
    const data = parseFrontmatter(text).data;
    const metadata = data.metadata && typeof data.metadata === 'object' ? data.metadata as Record<string, unknown> : {};
    const version = data.version ?? metadata.version;
    return {
      name: typeof data.name === 'string' ? data.name.trim() : undefined,
      description: typeof data.description === 'string' ? data.description.trim() : '',
      version: typeof version === 'string' && /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,63}$/.test(version) ? version : undefined,
    };
  } catch { return { description: '' }; }
}

type InventoryReads = { warnings: string[]; unreadable: Set<string> };
function unreadableSkillPath(reads: InventoryReads, path: string, error: unknown) {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
  if (reads.unreadable.has(path)) return;
  reads.unreadable.add(path);
  reads.warnings.push(`Skill inventory unavailable at ${path}: ${error instanceof Error ? error.message : String(error)}`);
}

async function skillAt(agent: 'codex' | 'claude', path: string, scope: Installation['scope'], projectPath: string | undefined = undefined, overrides: Record<string, unknown> = {}, extras: Partial<Installation> = {}, identityContext = '', reads: InventoryReads): Promise<Installation | undefined> {
  try {
    const content = await readFile(path, 'utf8');
    const data = frontmatter(content);
    const name = data.name || dirname(path).split('/').pop() || 'unnamed-skill';
    const mode = extras.mode || valueMode(overrides[name]);
    return { id: idFor(agent, path, identityContext), agent, name, description: data.description, version: data.version, path, scope, projectPath, enabled: mode !== 'off', mode, ...extras };
  } catch (error) { unreadableSkillPath(reads, path, error); return undefined; }
}

const relayStage = /^\.relay-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

async function scanSkillRoot(agent: 'codex' | 'claude', root: string, scope: Installation['scope'], projectPath: string | undefined = undefined, overrides: Record<string, unknown> = {}, extras: Partial<Installation> = {}, identityContext = '', safeRoot: string | undefined, reads: InventoryReads): Promise<Installation[]> {
  try {
    if (safeRoot) await assertSafeRoot(root, safeRoot);
    const entries = await readdir(root, { withFileTypes: true });
    if (safeRoot && entries.length > 2000) throw new Error('Plugin skill directory exceeds inventory limits');
    const collected = await Promise.all(entries.filter((entry) => !relayStage.test(entry.name) && (entry.isDirectory() || entry.isSymbolicLink()) && !existsSync(join(root, entry.name, '.claude-plugin', 'plugin.json'))).map(async (entry) => {
      const path = join(root, entry.name, 'SKILL.md');
      if (safeRoot) {
        try {
          await assertSafeRoot(path, safeRoot);
          const info = await lstat(path);
          if (!info.isFile() || info.size > OUTPUT_LIMIT) return undefined;
        } catch (error) { unreadableSkillPath(reads, path, error); return undefined; }
      }
      const item = await skillAt(agent, path, scope, projectPath, overrides, extras, identityContext, reads);
      return item;
    }));
    return collected.filter((item): item is Installation => Boolean(item));
  } catch (error) { unreadableSkillPath(reads, root, error); return []; }
}

async function scanPluginSkills(agent: 'codex' | 'claude', root: string, scope: Installation['scope'], projectPath: string | undefined,
  extras: Partial<Installation>, identity: string, safeRoot: string | undefined, reads: InventoryReads) {
  try {
    await assertSafeRoot(root, safeRoot || root);
    const locations = await nativeSkillLocations(root, extras.pluginId!, agent);
    const found = new Map<string, Installation>();
    for (const dir of locations) {
      const path = join(dir, 'SKILL.md');
      await assertSafeRoot(path, root);
      const info = await lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
      if (info) {
        if (!info.isFile() || info.size > OUTPUT_LIMIT) continue;
        const item = await skillAt(agent, path, scope, projectPath, {}, extras, identity, reads);
        if (item) found.set(item.id, item);
      } else {
        for (const item of await scanSkillRoot(agent, dir, scope, projectPath, {}, extras, identity, root, reads)) found.set(item.id, item);
      }
    }
    return [...found.values()];
  } catch (error) { unreadableSkillPath(reads, root, error); return []; }
}

async function accountCachedSkills(plugin: Installation, codexRoot: string, reads: InventoryReads): Promise<Installation[]> {
  if (!plugin.pluginId || !plugin.version || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$/.test(plugin.version)) return [];
  const root = join(plugin.path, plugin.version); const manifestPath = join(root, '.codex-plugin/plugin.json');
  try {
    await assertSafeRoot(manifestPath, codexRoot);
    const info = await lstat(manifestPath);
    if (!info.isFile() || info.size > OUTPUT_LIMIT) return [];
    const manifest: unknown = JSON.parse(await readFile(manifestPath, 'utf8'));
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return [];
    const declared = manifest as Record<string, unknown>;
    if (declared.name !== plugin.pluginId.split('@')[0] || declared.version !== plugin.version || !['./skills', './skills/'].includes(String(declared.skills))) return [];
    return await scanSkillRoot('codex', join(root, 'skills'), 'user', undefined, {}, { pluginId: plugin.pluginId, enabled: plugin.enabled === false ? false : null, mode: undefined, readOnlyReason: 'Plugin skills are managed by Codex.' }, '', codexRoot, reads);
  } catch (error) { unreadableSkillPath(reads, root, error); return []; }
}

async function skillDirPlugins(root: string, scope: 'user' | 'project', reads: InventoryReads): Promise<ClaudePlugin[]> {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    const plugins = await Promise.all(entries.filter((entry) => entry.isDirectory()).map(async (entry) => {
      const path = join(root, entry.name, '.claude-plugin', 'plugin.json');
      const manifest = await jsonFile(path);
      const name = typeof manifest.name === 'string' ? manifest.name : entry.name;
      return existsSync(path) ? { id: `${name}@skills-dir`, installPath: join(root, entry.name), scope, enabled: null } : undefined;
    }));
    return plugins.filter(Boolean) as ClaudePlugin[];
  } catch (error) { unreadableSkillPath(reads, root, error); return []; }
}

function lastJson(text: string): unknown {
  const start = text.lastIndexOf('\n[') >= 0 ? text.lastIndexOf('\n[') + 1 : text.indexOf('[');
  if (start < 0) return undefined;
  try { return JSON.parse(text.slice(start)); } catch { return undefined; }
}

function publicSource(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const repo = value.replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '');
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ? `https://github.com/${repo}` : undefined;
}

async function nativeMarketplaces(agent: AgentId, command: string, runner: Runner, cwd?: string): Promise<NativeMarketplace[]> {
  const result = await runner(command, ['plugin', 'marketplace', 'list', '--json'], cwd);
  if (result.code !== 0) throw new Error(`${agent === 'codex' ? 'Codex' : 'Claude'} marketplace list failed`);
  const parsed: unknown = agent === 'claude' ? lastJson(result.stdout) : JSON.parse(result.stdout);
  const items = agent === 'codex' && parsed && typeof parsed === 'object' ? (parsed as { marketplaces?: unknown }).marketplaces : parsed;
  if (!Array.isArray(items)) throw new Error('Native marketplace list returned an unsupported response');
  if (items.length > 32) throw new Error('Native marketplace list exceeds inventory limits');
  const marketplaces = items.map((item: unknown): NativeMarketplace => {
    if (!item || typeof item !== 'object') throw new Error('Native marketplace entry is invalid');
    const entry = item as Record<string, unknown>;
    const root = agent === 'codex' ? entry.root : entry.installLocation;
    if (typeof entry.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/.test(entry.name) || typeof root !== 'string' || !isAbsolute(root)) throw new Error('Native marketplace identity or root is invalid');
    const nativeSource = entry.marketplaceSource && typeof entry.marketplaceSource === 'object' ? entry.marketplaceSource as { sourceType?: unknown; source?: unknown } : undefined;
    const source = agent === 'codex' ? nativeSource?.sourceType === 'git' ? publicSource(nativeSource.source) : undefined : entry.source === 'github' ? publicSource(entry.repo) : undefined;
    return { id: `${agent}:${entry.name}`, agent, name: entry.name, root, source, installedPluginCount: null };
  });
  if (new Set(marketplaces.map(item => item.id)).size !== marketplaces.length) throw new Error('Native marketplace identities are ambiguous');
  return marketplaces;
}

async function codexAppInventory(command: string, cwd?: string): Promise<{ skills?: unknown; installed?: unknown; authStorage?: unknown; warnings: string[] }> {
  return new Promise((resolveResult, reject) => {
    const grouped = process.platform !== 'win32';
    const child = spawn(command, ['app-server', '--stdio'], { shell: false, detached: grouped, stdio: ['pipe', 'pipe', 'pipe'] });
    let buffer = '';
    let outputSize = 0;
    let settled = false;
    const result: { skills?: unknown; installed?: unknown; authStorage?: unknown; warnings: string[] } = { warnings: [] };
    let config: unknown; let requirements: unknown;
    const pending = new Set([2, 3, 4, 5]);
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stopAppServer(child, grouped);
      result.authStorage = codexCredentialStorage(config, requirements);
      error ? reject(error) : resolveResult(result);
    };
    const finishPartial = (reason: string) => {
      if (settled) return;
      if (!result.skills && !result.installed) return finish(new Error(`Codex app-server ${reason}`));
      if (pending.has(2)) result.warnings.push(`Codex skill inventory unavailable: native request ${reason}.`);
      if (pending.has(3)) result.warnings.push(`Codex account plugin inventory unavailable: native request ${reason}.`);
      if (pending.has(4) || pending.has(5)) result.warnings.push('Codex credential storage could not be confirmed; saved account inventory cannot be reused.');
      finish();
    };
    const timer = setTimeout(() => finishPartial('timed out'), APP_SERVER_TIMEOUT_MS);
    child.on('error', (error) => finish(error));
    child.on('close', () => finishPartial('closed before completing inventory'));
    child.stdin.on('error', (error) => finish(error));
    child.stdout.setEncoding('utf8');
    child.stderr.on('data', () => undefined);
    child.stdout.on('data', (chunk) => {
      const text = String(chunk);
      outputSize += text.length;
      if (outputSize > OUTPUT_LIMIT) return finish(new Error('Codex app-server output limit exceeded'));
      buffer += text;
      let index: number;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        try {
          const message = JSON.parse(line) as { id?: number; result?: unknown; error?: { message?: string } };
          if (message.id === 1) {
            if (message.error) return finish(new Error(message.error.message || 'Codex initialize failed'));
            notify('initialized');
            send(2, 'skills/list', { cwds: cwd ? [cwd] : [], forceReload: true });
            send(3, 'plugin/installed', { cwds: cwd ? [cwd] : [] });
            send(4, 'config/read', { includeLayers: false });
            send(5, 'configRequirements/read');
          }
          if (message.id === 2 || message.id === 3 || message.id === 4 || message.id === 5) {
            if (message.error) result.warnings.push(message.id === 2 ? 'Codex skill inventory unavailable: native request failed.' : message.id === 3 ? 'Codex account plugin inventory unavailable: this Codex version could not provide installed plugins.' : 'Codex credential storage could not be confirmed; saved account inventory cannot be reused.');
            else if (message.id === 2) result.skills = message.result;
            else if (message.id === 3) result.installed = message.result;
            else if (message.id === 4) config = message.result;
            else requirements = message.result;
            pending.delete(message.id);
            if (!pending.size) return finish();
          }
        } catch { /* app-server may emit diagnostics; only JSON-RPC responses matter */ }
      }
    });
    const send = (id: number, method: string, params?: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    const notify = (method: string) => child.stdin.write(`${JSON.stringify({ method })}\n`);
    send(1, 'initialize', { clientInfo: { name: 'relay', version: '0.1.0' }, capabilities: { experimentalApi: true } });
  });
}

function codexInstallations(response: unknown): Installation[] {
  const data = response && typeof response === 'object' && Array.isArray((response as { data?: unknown }).data) ? (response as { data: unknown[] }).data : [];
  return data.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || !Array.isArray((entry as { skills?: unknown }).skills)) return [];
    return (entry as { skills: Array<Record<string, unknown>> }).skills.flatMap((skill) => {
      if (!skill || typeof skill.name !== 'string' || typeof skill.path !== 'string' || !isAbsolute(skill.path) || typeof skill.enabled !== 'boolean') return [];
      if (relayStage.test(basename(dirname(skill.path)))) return [];
      const scope = skill.scope === 'repo' ? 'project' : skill.scope === 'system' || skill.scope === 'admin' ? 'managed' : 'user';
      return [{ id: idFor('codex', skill.path), agent: 'codex' as const, name: skill.name, description: typeof skill.description === 'string' ? skill.description : '', path: skill.path, scope, enabled: Boolean(skill.enabled), pluginId: typeof skill.pluginId === 'string' ? skill.pluginId : undefined, readOnlyReason: scope === 'managed' ? 'Managed by Codex' : typeof skill.pluginId === 'string' ? 'Plugin skills are managed by Codex.' : undefined }];
    });
  });
}

function codexWarnings(response: unknown): string[] {
  const data = response && typeof response === 'object' && Array.isArray((response as { data?: unknown }).data) ? (response as { data: unknown[] }).data : [];
  const warnings = data.flatMap((entry) => entry && typeof entry === 'object' && Array.isArray((entry as { errors?: unknown }).errors)
    ? (entry as { errors: Array<{ message?: unknown }> }).errors.flatMap((error) => typeof error?.message === 'string' ? [`Codex skill skipped: ${error.message.slice(0, 300)}`] : [])
    : []);
  if (response && !completeCodexSkills(response)) warnings.unshift('Codex skill inventory incomplete: native response contains invalid or unavailable entries.');
  return warnings;
}

function completeCodexSkills(response: unknown): boolean {
  if (!response || typeof response !== 'object' || !Array.isArray((response as { data?: unknown }).data)) return false;
  return (response as { data: unknown[] }).data.every(entry => {
    if (!entry || typeof entry !== 'object') return false;
    const row = entry as { skills?: unknown; errors?: unknown };
    return Array.isArray(row.skills) && (row.errors === undefined || Array.isArray(row.errors) && !row.errors.length) && row.skills.every(skill => skill && typeof skill === 'object' && typeof skill.name === 'string' && typeof skill.path === 'string' && isAbsolute(skill.path) && typeof skill.enabled === 'boolean');
  });
}

async function codexPlugins(command: string, runner: Runner, root: string, cwd?: string, marketplace?: string): Promise<Installation[]> {
  const result = await runner(command, ['plugin', 'list', '--json', ...(marketplace ? ['--marketplace', marketplace] : [])], cwd);
  if (result.code !== 0) throw new Error('Codex plugin list failed');
  const parsed: unknown = JSON.parse(result.stdout);
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { installed?: unknown }).installed)) throw new Error('Codex plugin list returned an unsupported response');
  return (parsed as { installed: CodexPlugin[] }).installed.flatMap(plugin => {
    const segment = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;
    if (!plugin || plugin.installed !== true || typeof plugin.enabled !== 'boolean' || typeof plugin.name !== 'string' || !segment.test(plugin.name) || typeof plugin.marketplaceName !== 'string' || !segment.test(plugin.marketplaceName) || plugin.pluginId !== `${plugin.name}@${plugin.marketplaceName}` || (marketplace && plugin.marketplaceName !== marketplace)) return [];
    const version = typeof plugin.version === 'string' && segment.test(plugin.version) ? plugin.version : 'local';
    const path = join(root, 'plugins', 'cache', plugin.marketplaceName, plugin.name, version);
    return [{ id: idFor('codex', path), agent: 'codex' as const, name: plugin.pluginId, description: 'Codex plugin', path, scope: 'plugin' as const, enabled: plugin.enabled, pluginId: plugin.pluginId, version, readOnlyReason: 'Plugin files are managed by Codex.' }];
  });
}

async function claudeInstallations(claudeRoot: string, projectPath: string | undefined, plugins: ClaudePlugin[], reads: InventoryReads): Promise<Installation[]> {
  let unknown = false;
  const effectiveOverrides: Record<string, unknown> = Object.create(null);
  const paths = [join(claudeRoot, 'settings.json')];
  if (projectPath) paths.push(join(projectPath, '.claude', 'settings.json'), join(projectPath, '.claude', 'settings.local.json'));
  for (const path of paths) {
    try {
      const { skillOverrides } = await writableJson(path);
      if (skillOverrides !== undefined) Object.assign(effectiveOverrides, skillOverrides);
    } catch {
      unknown = true;
      reads.warnings.push(`Could not read Claude settings at ${path}. Check the file and refresh.`);
    }
  }
  const availability = unknown ? { enabled: null, mode: undefined } : {};
  const skillDir = join(claudeRoot, 'skills');
  const projectSkillDir = projectPath ? join(projectPath, '.claude', 'skills') : undefined;
  const standalone = [
    ...(await scanSkillRoot('claude', skillDir, 'user', undefined, effectiveOverrides, availability, '', undefined, reads)),
    ...(projectSkillDir ? await scanSkillRoot('claude', projectSkillDir, 'project', projectPath, effectiveOverrides, availability, '', undefined, reads) : []),
  ];
  const pluginSkills: Installation[] = [];
  for (const plugin of plugins) {
    if (!plugin.installPath || !plugin.id) continue;
    const pluginScope = plugin.scope || 'user';
    const writableScope = pluginScope === 'user' || pluginScope === 'project' || pluginScope === 'local';
    const scope = pluginScope === 'user' ? 'plugin' : 'project';
    const mode = plugin.enabled === false ? 'off' : 'on';
    const skills = await scanPluginSkills('claude', plugin.installPath, scope, scope === 'project' ? projectPath : undefined, { pluginId: plugin.id, pluginScope: writableScope ? pluginScope : undefined, enabled: plugin.enabled ?? null, mode, readOnlyReason: writableScope ? 'Plugin skills are controlled by the Claude plugin engine.' : `Plugin is ${pluginScope}-managed and read-only.` }, `${pluginScope}\0${projectPath || ''}`, undefined, reads);
    pluginSkills.push(...skills);
  }
  return [...standalone, ...pluginSkills];
}

function pluginInstallations(plugins: ClaudePlugin[], projectPath?: string): Installation[] {
  return plugins.filter((plugin): plugin is ClaudePlugin & { id: string; installPath: string } => typeof plugin.id === 'string' && typeof plugin.installPath === 'string').map((plugin) => ({
    id: idFor('claude', plugin.installPath, `${plugin.scope || 'user'}\0${projectPath || ''}`), agent: 'claude', name: plugin.id!, description: 'Claude Code plugin', path: plugin.installPath!, scope: 'plugin', enabled: plugin.enabled ?? null, pluginId: plugin.id!, pluginScope: plugin.scope === 'user' || plugin.scope === 'project' || plugin.scope === 'local' ? plugin.scope : undefined, readOnlyReason: plugin.scope && !['user', 'project', 'local'].includes(plugin.scope) ? `Plugin is ${plugin.scope}-managed and read-only.` : 'Plugin state is controlled through Claude Code.',
  }));
}

async function claudePluginList(command: string, runner: Runner, cwd?: string): Promise<ClaudePlugin[]> {
  const result = await runner(command, ['plugin', 'list', '--json'], cwd);
  if (result.code !== 0) throw new Error('Claude plugin list failed');
  const value = lastJson(result.stdout);
  if (!Array.isArray(value)) throw new Error('Claude plugin list returned an unsupported response');
  return value.filter((item): item is ClaudePlugin => Boolean(item && typeof item === 'object'));
}

export function createAgentsAdapter(environment: InternalEnvironment): AgentsAdapter {
  const home = environment.home;
  let claudeRoot = join(home, '.claude'); let codexRoot = join(home, '.codex');
  let invalidClaudeRoot = false; let invalidCodexRoot = false;
  try { claudeRoot = nativeAgentRoot(home, 'claude'); } catch { invalidClaudeRoot = true; }
  try { codexRoot = nativeAgentRoot(home, 'codex'); } catch { invalidCodexRoot = true; }
  const codexCommand = environment.codexCommand || 'codex';
  const claudeCommand = environment.claudeCommand || 'claude';
  const runner = environment.run || run;
  const appInventory = environment.codexSkills
    ? async (cwd?: string) => {
      const [skills, installed, storage] = await Promise.allSettled([environment.codexSkills!(cwd), environment.codexInstalled?.(cwd), environment.codexAuthStorage?.(cwd)]);
      return { skills: skills.status === 'fulfilled' ? skills.value : undefined, installed: installed.status === 'fulfilled' ? installed.value : undefined, authStorage: storage.status === 'fulfilled' ? storage.value : undefined, warnings: skills.status === 'rejected' || installed.status === 'rejected' ? ['Codex inventory unavailable: native request failed.'] : [] };
    }
    : (cwd?: string) => codexAppInventory(codexCommand, cwd || home);
  let claudeAvailable: boolean | undefined;
  const previousInventories = new Map<string, { installations: Installation[]; at: string }>();

  return {
    async inventory(projectPath?: string): Promise<AgentInventory> {
      const warnings: string[] = [];
      const reads: InventoryReads = { warnings, unreadable: new Set() };
      invalidCodexRoot = false; invalidClaudeRoot = false;
      try { codexRoot = nativeAgentRoot(home, 'codex'); } catch { invalidCodexRoot = true; }
      try { claudeRoot = nativeAgentRoot(home, 'claude'); } catch { invalidClaudeRoot = true; }
      const contextBefore = invalidCodexRoot ? undefined : await codexAccountContext(codexRoot, 'file');
      if (invalidClaudeRoot) warnings.push('CLAUDE_CONFIG_DIR must be absolute and cannot be a filesystem root; Claude writes are blocked.');
      if (invalidCodexRoot) warnings.push('CODEX_HOME must be absolute and cannot be a filesystem root; Codex writes are blocked.');
      const [codexVersion, claudeVersion, codexResult, pluginResult, diskSkillDirPlugins, codexMarkets, claudeMarkets] = await Promise.all([
        commandVersion(codexCommand, ['--version'], runner), commandVersion(claudeCommand, ['--version'], runner),
        appInventory(projectPath).catch((error: unknown) => { warnings.push(`Codex inventory unavailable: ${error instanceof Error ? error.message : 'unknown error'}`); return undefined; }),
        claudePluginList(claudeCommand, runner, projectPath).catch((error: unknown) => { warnings.push(`Claude plugin inventory unavailable: ${error instanceof Error ? error.message : 'unknown error'}`); return undefined; }),
        Promise.all([skillDirPlugins(join(claudeRoot, 'skills'), 'user', reads), projectPath ? skillDirPlugins(join(projectPath, '.claude', 'skills'), 'project', reads) : Promise.resolve([])]).then((items) => items.flat()),
        nativeMarketplaces('codex', codexCommand, runner, projectPath).catch((error: unknown) => { warnings.push(`Codex marketplace inventory unavailable: ${error instanceof Error ? error.message : 'unknown error'}`); return [] as NativeMarketplace[]; }),
        nativeMarketplaces('claude', claudeCommand, runner, projectPath).catch((error: unknown) => { warnings.push(`Claude marketplace inventory unavailable: ${error instanceof Error ? error.message : 'unknown error'}`); return [] as NativeMarketplace[]; }),
      ]);
      const accountPlugins = parseCodexInstalled(codexResult?.installed, codexRoot);
      warnings.push(...(codexResult?.warnings || []), ...accountPlugins.warnings);
      claudeAvailable = Boolean(claudeVersion);
      const configuredPluginRows = (await Promise.all((codexMarkets.length ? codexMarkets : [undefined]).map(async marketplace => {
        try {
          const installed = await codexPlugins(codexCommand, runner, codexRoot, projectPath, marketplace?.name);
          if (marketplace) marketplace.installedPluginCount = new Set(installed.map(item => item.pluginId)).size;
          return installed;
        } catch (error: unknown) {
          warnings.push(`Codex plugin inventory unavailable${marketplace ? ` for ${marketplace.name}` : ''}: ${error instanceof Error ? error.message : 'unknown error'}`);
          return [];
        }
      }))).flat();
      const accountIds = new Set(accountPlugins.installations.map(plugin => plugin.pluginId));
      const configuredPlugins = configuredPluginRows.filter(plugin => !accountIds.has(plugin.pluginId));
      const codexPluginResult = [...configuredPlugins, ...accountPlugins.installations];
      if (!accountPlugins.accountConfirmed) warnings.push('Codex account plugin inventory unavailable. Local installations are shown; account-managed installation state could not be verified.');
      if (codexMarkets.length && !accountPlugins.accountConfirmed) {
        const configuredNames = new Set(codexMarkets.map(item => item.name));
        const cachedMarkets = await readdir(join(codexRoot, 'plugins', 'cache'), { withFileTypes: true }).catch(() => []);
        if (cachedMarkets.some(entry => (entry.isDirectory() || entry.isSymbolicLink()) && !configuredNames.has(entry.name))) warnings.push('Additional Codex plugin cache entries are outside the configured marketplace inventory. Remote/account-managed installation state could not be verified; their plugin counts are unknown.');
      }
      if (!claudeVersion) warnings.push('Claude CLI is unavailable. Local skill files are shown, but native availability and writes are unavailable.');
      if (pluginResult) for (const marketplace of claudeMarkets) marketplace.installedPluginCount = new Set(pluginResult.filter(plugin => plugin.id?.split('@').length === 2 && plugin.id.split('@')[1] === marketplace.name).map(plugin => plugin.id)).size;
      const nativeClaudePlugins = pluginResult || [];
      const plugins = [...nativeClaudePlugins, ...diskSkillDirPlugins.filter((candidate) => !nativeClaudePlugins.some((plugin) => plugin.id === candidate.id && plugin.installPath === candidate.installPath))];
      const agents: AgentStatus[] = [
        { id: 'codex', name: 'Codex', available: Boolean(codexVersion && codexResult?.skills), version: codexVersion, error: codexVersion && !codexResult?.skills ? 'App server could not list skills.' : undefined },
        { id: 'claude', name: 'Claude Code', available: Boolean(claudeVersion), version: claudeVersion, error: claudeVersion ? undefined : 'CLI not available.' },
      ];
      const nativeCodexSkills = codexInstallations(codexResult?.skills);
      for (const skill of nativeCodexSkills) if (skill.scope === 'project') skill.projectPath = projectPath;
      const nativeCodexIds = new Set(nativeCodexSkills.map(item => item.id));
      const codexDiskSkills = (await Promise.all(configuredPlugins.map(plugin => scanPluginSkills('codex', plugin.path, 'user', undefined, { pluginId: plugin.pluginId, enabled: plugin.enabled, mode: plugin.enabled ? 'on' : 'off', readOnlyReason: 'Plugin skills are managed by Codex.' }, '', codexRoot, reads)))).flat();
      const accountDiskSkills = accountPlugins.accountConfirmed ? (await Promise.all(accountPlugins.installations.map(plugin => accountCachedSkills(plugin, codexRoot, reads)))).flat().filter(skill => !nativeCodexIds.has(skill.id)) : [];
      if (accountDiskSkills.length) warnings.push('Some installed Codex account plugin files were verified locally, but native skill visibility could not be confirmed. Their per-skill enabled state is unknown.');
      const installations = [...new Map([
        ...nativeCodexSkills,
        ...accountDiskSkills,
        ...codexDiskSkills.filter(skill => !nativeCodexIds.has(skill.id)),
        ...codexPluginResult,
        ...await claudeInstallations(claudeRoot, projectPath, plugins, reads),
        ...pluginInstallations(plugins, projectPath),
      ].map(item => [item.id, item] as const)).values()];
      const inventoryKey = `${codexRoot}\0${claudeRoot}\0${projectPath || ''}\0${contextBefore || ''}`;
      const previous = previousInventories.get(inventoryKey);
      const presentIds = new Set(installations.map(item => item.id));
      for (const item of previous?.installations || []) {
        if (item.pluginOrigin === 'account' || presentIds.has(item.id) || ![...reads.unreadable].some(path => item.path === path || item.path.startsWith(`${path}/`))) continue;
        installations.push({ ...item, enabled: null, mode: undefined, staleAt: item.staleAt || previous!.at, readOnlyReason: 'Native skill files could not be read. Refresh the inventory before changing this installation.' });
      }
      for (const skill of installations.filter(item => item.agent === 'codex' && item.path.endsWith('/SKILL.md'))) {
        const plugin = codexPluginResult.find(item => item.pluginOrigin === 'account' ? skill.pluginId === item.pluginId : skill.path.startsWith(`${item.path}/`));
        if (plugin) {
          skill.pluginId = plugin.pluginId; skill.readOnlyReason = 'Plugin skills are managed by Codex.'; skill.enabled = skill.enabled && plugin.enabled;
          if (plugin.pluginOrigin === 'account') { skill.pluginOrigin = 'account'; plugin.localAvailable = true; }
        }
      }
      if (!claudeVersion) for (const item of installations.filter(item => item.agent === 'claude')) {
        item.readOnlyReason = 'Claude CLI is unavailable; local files are read-only.';
        item.pluginScope = undefined;
      }
      warnings.push(...codexWarnings(codexResult?.skills));
      await Promise.all(installations.filter(item => item.agent === 'codex' && item.path.endsWith('/SKILL.md')).map(async item => { try { item.version = frontmatter(await readFile(item.path, 'utf8')).version; } catch { /* optional native version */ } }));
      const combinedMarkets = new Map(codexMarkets.map(market => [market.id, market]));
      for (const market of accountPlugins.marketplaces) {
        const configured = combinedMarkets.get(market.id);
        combinedMarkets.set(market.id, { ...configured, ...market, installedPluginCount: market.installedPluginCount === null || configured?.installedPluginCount === null ? null : new Set(codexPluginResult.filter(plugin => plugin.pluginId?.endsWith(`@${market.name}`)).map(plugin => plugin.pluginId)).size });
      }
      const context = invalidCodexRoot ? undefined : await codexAccountContext(codexRoot, codexResult?.authStorage);
      previousInventories.set(inventoryKey, { installations: structuredClone(installations), at: new Date().toISOString() });
      return { agents, installations, warnings, marketplaces: [...combinedMarkets.values(), ...claudeMarkets], codexAccountInventory: { confirmed: accountPlugins.accountConfirmed && !accountPlugins.installations.some(plugin => [...reads.unreadable].some(path => path === plugin.path || path.startsWith(`${plugin.path}/`))) && completeCodexSkills(codexResult?.skills) && (codexResult?.authStorage !== 'file' || contextBefore === context) && !invalidCodexRoot, context } };
    },
    modeTarget(change: ModeChange) {
      const { installation, settingScope, projectPath } = change;
      if (installation.staleAt) return { scopeLabel: 'Unconfirmed native inventory', warnings: ['Refresh the native inventory before changing this installation.'] };
      if (installation.agent === 'claude' && claudeAvailable === false) return { scopeLabel: 'Claude settings', warnings: ['Claude CLI is unavailable; writing is blocked.'] };
      if (installation.agent === 'codex') return invalidCodexRoot
        ? { scopeLabel: 'Global Codex configuration', warnings: ['CODEX_HOME must be absolute and cannot be a filesystem root; writing is blocked.'] }
        : installation.pluginId ? { scopeLabel: 'Codex plugin', warnings: ['Codex plugin skills are read-only in Relay.'] }
        : { path: join(codexRoot, 'config.toml'), scopeLabel: 'Global Codex configuration', warnings: ['Codex accepts only on or off, globally.'] };
      if (invalidClaudeRoot) return { scopeLabel: 'Claude settings', warnings: ['CLAUDE_CONFIG_DIR must be absolute and cannot be a filesystem root; writing is blocked.'] };
      if (installation.pluginId || installation.scope === 'plugin') {
        if (!installation.pluginScope) return { scopeLabel: 'Claude managed plugin', warnings: ['This plugin is managed or synced and read-only.'] };
        if (settingScope === 'user' && installation.pluginScope !== 'user') return { scopeLabel: 'Claude plugin', warnings: [`This plugin is installed with ${installation.pluginScope} scope and cannot be changed as a user plugin.`] };
        if (settingScope === 'project-local' && !projectPath) return { scopeLabel: 'Claude local plugin', warnings: ['Choose a project before changing a local plugin.'] };
        return { path: settingScope === 'project-local' ? join(projectPath!, '.claude', 'settings.local.json') : join(claudeRoot, 'settings.json'), scopeLabel: settingScope === 'project-local' ? 'Claude local plugin configuration' : 'Claude user plugin configuration', warnings: ['Plugin enablement accepts only on or off.'] };
      }
      if (settingScope === 'project-local') {
        if (!projectPath) return { scopeLabel: 'Project-local Claude settings', warnings: ['Choose a project before changing a project-local mode.'] };
        return { path: join(projectPath, '.claude', 'settings.local.json'), scopeLabel: 'Project-local Claude settings', warnings: ['The same skill name in this project uses the selected mode.'] };
      }
      if (invalidClaudeRoot) return { scopeLabel: 'Claude settings', warnings: ['CLAUDE_CONFIG_DIR must be absolute and cannot be a filesystem root; writing is blocked.'] };
      return { path: join(claudeRoot, 'settings.json'), scopeLabel: 'Personal Claude settings', warnings: ['Personal modes affect every Claude project that resolves this skill name.'] };
    },
    async setMode(change: ModeChange): Promise<void> {
      const { installation, mode, settingScope, projectPath } = change;
      if (installation.staleAt) throw new Error('Refresh the native inventory before changing this installation.');
      if (installation.agent === 'codex') {
        if (installation.pluginId) throw new Error('Codex plugin skills are read-only in Relay.');
        if (settingScope !== 'user') throw new Error('Codex only supports global skill enablement.');
        if (invalidCodexRoot) throw new Error('CODEX_HOME must be absolute and cannot be a filesystem root; Codex writing is blocked.');
        if (mode !== 'on' && mode !== 'off') throw new Error('Codex supports only on or off.');
        // The app-server owns the validated global setting write; no project cwd is sent.
        await writeCodexSkill(codexCommand, installation, mode !== 'off');
        return;
      }
      if (invalidClaudeRoot) throw new Error('CLAUDE_CONFIG_DIR must be absolute and cannot be a filesystem root; Claude writing is blocked.');
      if (!await commandVersion(claudeCommand, ['--version'], runner)) throw new Error('Claude CLI is unavailable; writing is blocked.');
      if (installation.pluginId || installation.scope === 'plugin') {
        if (mode !== 'on' && mode !== 'off') throw new Error('Claude plugins support only on or off.');
        if (!installation.pluginScope) throw new Error('Managed or synced Claude plugins are read-only.');
        if (settingScope === 'user' && installation.pluginScope !== 'user') throw new Error(`This plugin is installed with ${installation.pluginScope} scope and cannot be changed as a user plugin.`);
        if (settingScope === 'project-local' && !projectPath) throw new Error('Choose a project before changing a local plugin.');
        const args = ['plugin', mode === 'off' ? 'disable' : 'enable', installation.pluginId || installation.name, '--json'];
        const nativeScope = settingScope === 'project-local' ? 'local' : installation.pluginScope;
        args.push('--scope', nativeScope);
        const result = await runner(claudeCommand, args, nativeScope === 'user' ? undefined : projectPath);
        if (result.code !== 0) throw new Error('Claude plugin change failed.');
        return;
      }
      const target = this.modeTarget(change);
      if (!target.path) throw new Error(target.warnings[0] || 'No settings target available.');
      const settings = await writableJson(target.path);
      const overrides = settings.skillOverrides && typeof settings.skillOverrides === 'object' && !Array.isArray(settings.skillOverrides) ? settings.skillOverrides as Record<string, unknown> : {};
      settings.skillOverrides = { ...overrides, [installation.name]: mode };
      await atomicJson(target.path, settings);
    },
  };
}

async function writeCodexSkill(command: string, installation: Installation, enabled: boolean): Promise<void> {
  await new Promise<void>((resolveResult, reject) => {
    const grouped = process.platform !== 'win32';
    const child = spawn(command, ['app-server', '--stdio'], { shell: false, detached: grouped, stdio: ['pipe', 'pipe', 'pipe'] });
    let buffer = '';
    let outputSize = 0;
    let settled = false;
    const finish = (error?: Error) => { if (!settled) { settled = true; clearTimeout(timer); stopAppServer(child, grouped); error ? reject(error) : resolveResult(); } };
    const timer = setTimeout(() => finish(new Error('Codex app-server timed out')), APP_SERVER_TIMEOUT_MS);
    child.on('error', (error) => finish(error));
    child.on('close', () => finish(new Error('Codex app-server closed before writing skill configuration')));
    child.stdin.on('error', (error) => finish(error));
    child.stdout.setEncoding('utf8');
    child.stderr.on('data', () => undefined);
    child.stdout.on('data', (chunk) => {
      const text = String(chunk);
      outputSize += text.length;
      if (outputSize > OUTPUT_LIMIT) return finish(new Error('Codex app-server output limit exceeded'));
      buffer += text;
      let index: number;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim(); buffer = buffer.slice(index + 1);
        try {
          const message = JSON.parse(line) as { id?: number; result?: { effectiveEnabled?: boolean }; error?: { message?: string } };
          if (message.id === 1) {
            if (message.error) return finish(new Error(message.error.message || 'Codex initialize failed'));
            notify('initialized');
            send(2, 'skills/config/write', { path: installation.path, enabled });
          }
          if (message.id === 2) {
            if (message.error) return finish(new Error(message.error.message || 'Codex skill write failed'));
            return message.result?.effectiveEnabled === enabled ? finish() : finish(new Error('Codex skill configuration did not take effect'));
          }
        } catch { /* ignore non-RPC output */ }
      }
    });
    const send = (id: number, method: string, params: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    const notify = (method: string) => child.stdin.write(`${JSON.stringify({ method })}\n`);
    send(1, 'initialize', { clientInfo: { name: 'relay', version: '0.1.0' }, capabilities: {} });
  });
}
