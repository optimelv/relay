import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cp, lstat, mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { ReviewPlan } from '../src/shared/types.js';
import { assertSafeRoot, fingerprint, gitTreeHash, snapshotDiff } from './files.js';
import { prepareMarketplace, type MarketplaceSource } from './standalone-plugin.js';
import { previewClaudePlugin } from './claude-plugins.js';
import { fetchReferenceSource } from './github.js';

const segment = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/).refine(value => value !== '.' && value !== '..');
const selector = z.string().max(256).refine(value => value.split('@').length === 2 && value.split('@').every(piece => segment.safeParse(piece).success), 'Use an exact plugin-name@marketplace-name.');
function pluginSelector(value: string): string {
  const result = selector.safeParse(value);
  if (!result.success) throw new Error('Use an exact plugin-name@marketplace-name.');
  return result.data;
}
const catalogue = z.object({ installed: z.array(z.object({ pluginId: z.string(), enabled: z.boolean().optional() }).passthrough()), available: z.array(z.object({ pluginId: z.string() }).passthrough()) });
const markets = z.object({ marketplaces: z.array(z.object({ name: z.string(), root: z.string() }).passthrough()) });
type Runner = (args: string[], cwd?: string) => Promise<unknown>;
export interface NativePluginPin {
  action: 'install' | 'remove'; pluginId: string; sourcePath?: string; sourceHash?: string; sourceTree?: string;
  installClaude?: () => Promise<void>; writes?: Map<string, string>;
  registration?: { repository: string; revision: string; marketplaceRoot: string; localRoot?: string };
  targets: Array<{ path: string; root: string; before: string }>;
  view: Omit<ReviewPlan, 'id'>; cleanup(): Promise<void>;
}
export interface NativePluginEnvironment { home: string; dataDir: string; codexCommand?: string; claudeCommand?: string; run?: Runner; sourceFetcher?: typeof fetchReferenceSource }
export interface NativePluginInstaller {
  preview(input: { agent?: 'codex' | 'claude'; pluginId: string; marketplaceSource?: string }): Promise<NativePluginPin>;
  previewRemove(pluginId: string): Promise<NativePluginPin>;
  apply(pin: NativePluginPin): Promise<string>;
}

async function catalogueFile(root: string) {
  for (const marker of ['.agents/plugins/marketplace.json', '.claude-plugin/marketplace.json']) {
    await assertSafeRoot(join(root, marker), root);
    try { return { path: join(root, marker), value: JSON.parse(await readFile(join(root, marker), 'utf8')) as { name?: string; plugins?: Array<{ name?: string; source?: string | { source?: string; path?: string; url?: string }; policy?: { installation?: string } }> } }; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  throw new Error('No supported native marketplace.json found in this source.');
}
async function boundedSource(root: string) {
  let entries = 0; let bytes = 0;
  async function visit(path: string) {
    const info = await lstat(path);
    if (info.isSymbolicLink()) throw new Error('Native plugin source contains a symlink; installation is blocked.');
    if (++entries > 2000 || (bytes += info.isFile() ? info.size : 0) > 50 * 1024 * 1024) throw new Error('Native plugin source exceeds review limits.');
    if (info.isDirectory()) for (const name of await readdir(path)) { if (name !== '.git') await visit(join(path, name)); }
    else if (!info.isFile()) throw new Error('Native plugin source contains an unsupported file type.');
  }
  await visit(root);
}

export function createNativePluginInstaller(environment: NativePluginEnvironment): NativePluginInstaller {
  const codexHome = process.env.CODEX_HOME || join(environment.home, '.codex');
  const command = environment.codexCommand || 'codex'; const exec = promisify(execFile);
  const run: Runner = environment.run || (async (args, cwd) => {
    const result = await exec(command, args, { cwd, env: { ...process.env, CODEX_HOME: codexHome }, shell: false, timeout: 120_000, maxBuffer: 2_000_000 }).catch((error: unknown) => {
      const code = (error as { code?: unknown }).code;
      throw new Error(typeof code === 'number' ? `Codex native plugin command failed (exit ${code}). Refresh before retrying.` : 'Codex native plugin command could not start or exceeded its limits. Refresh before retrying.');
    });
    if (args[0] === '--version') return result.stdout.trim();
    try { return JSON.parse(result.stdout); } catch { throw new Error('Codex returned an unsupported plugin response. Refresh before retrying.'); }
  });
  const paths = async (pluginId: string, marketplaceRoot?: string) => {
    if (!isAbsolute(codexHome)) throw new Error('CODEX_HOME must be absolute.');
    const [name, market] = pluginSelector(pluginId).split('@');
    const targets = [join(codexHome, 'config.toml'), join(codexHome, 'plugins', 'cache', market, name), ...(marketplaceRoot ? [marketplaceRoot] : [])];
    return Promise.all(targets.map(async path => { await assertSafeRoot(path, codexHome); return { path, root: codexHome, before: await fingerprint(path) }; }));
  };
  return {
    async preview(input) {
      if (input.agent === 'claude') return previewClaudePlugin(environment, pluginSelector(input.pluginId), input.marketplaceSource, boundedSource);
      if (!isAbsolute(codexHome)) throw new Error('CODEX_HOME must be absolute.');
      const pluginId = pluginSelector(input.pluginId); const [name, market] = pluginId.split('@');
      let source: MarketplaceSource | undefined;
      try {
        const configured = markets.parse(await run(['plugin', 'marketplace', 'list', '--json'])).marketplaces.filter(item => item.name === market);
        if (configured.length > 1) throw new Error('Marketplace identity is ambiguous. Choose a unique native marketplace.');
        let root = configured[0]?.root;
        let registration: NativePluginPin['registration'];
        if (input.marketplaceSource) {
          source = await prepareMarketplace(environment, environment.sourceFetcher || fetchReferenceSource, input.marketplaceSource, pluginId, 'codex', boundedSource);
          if (root) {
            if (!isAbsolute(root)) throw new Error('The configured Codex marketplace path must be absolute.');
            await assertSafeRoot(root, root);
            await boundedSource(root);
            if (await gitTreeHash(root) !== await gitTreeHash(source.root)) throw new Error('The configured marketplace differs from this revision. Update it in Codex before retrying.');
          } else {
            root = source.root;
            registration = { repository: source.repository, revision: source.revision, marketplaceRoot: source.localWrapper ? join(codexHome, 'plugins', 'relay-sources', market) : join(codexHome, '.tmp', 'marketplaces', market), localRoot: source.localWrapper ? root : undefined };
          }
        }
        if (!root || !isAbsolute(root)) throw new Error('Marketplace is not configured. Supply its public GitHub repository URL.');
        const manifest = await catalogueFile(root);
        if (manifest.value.name !== market) throw new Error('Marketplace manifest does not match the reviewed name.');
        const matches = Array.isArray(manifest.value.plugins) ? manifest.value.plugins.filter(plugin => plugin?.name === name) : [];
        if (matches.length !== 1) throw new Error('Plugin identity is absent or ambiguous in the marketplace.');
        const entry = matches[0]!;
        if (entry.policy?.installation === 'NOT_AVAILABLE') throw new Error('Native marketplace policy blocks this plugin installation.');
        const local = typeof entry.source === 'string' ? entry.source : entry.source?.source === 'local' ? entry.source.path
          : entry.source?.source === 'url' && entry.source.url === './' ? './' : undefined;
        if (!local || !local.startsWith('./')) throw new Error('This plugin uses an external Git, npm or remote source that Relay cannot pin yet. Installation is blocked.');
        const sourcePath = resolve(root, local); const subpath = relative(root, sourcePath);
        if ((!subpath && local !== './') || local.includes('\\') || local.split('/').includes('..') || subpath === '..' || subpath.startsWith(`..${sep}`) || isAbsolute(subpath)) throw new Error('Plugin source must remain inside its marketplace repository.');
        await assertSafeRoot(sourcePath, root); await boundedSource(sourcePath);
        let pluginManifest: { name?: string } | undefined;
        for (const marker of ['.codex-plugin/plugin.json', '.claude-plugin/plugin.json', 'plugin.json']) {
          const text = await readFile(join(sourcePath, marker), 'utf8').catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
          if (text !== undefined) { pluginManifest = JSON.parse(text); break; }
        }
        if (pluginManifest?.name !== name) throw new Error('Plugin manifest name does not match the reviewed native identity.');
        // Older Codex versions synthesized files for portable plugins. Test the
        // host before registration and always compare the complete cache after it.
        if (!(await lstat(join(sourcePath, '.codex-plugin', 'plugin.json')).catch(() => undefined))?.isFile()) {
          const portable = await lstat(join(sourcePath, '.claude-plugin', 'plugin.json')).catch(() => undefined);
          if (!portable?.isFile()) throw new Error('This plugin needs a .codex-plugin or .claude-plugin compatibility manifest.');
          const version = await run(['--version']);
          const match = typeof version === 'string' && /^codex-cli (\d+)\.(\d+)\./.exec(version);
          if (!match || (Number(match[1]) === 0 && Number(match[2]) < 175)) throw new Error('Update Codex to review Claude-compatible plugins.');
        }
        const installed = registration ? false : catalogue.parse(await run(['plugin', 'list', '--json', '--marketplace', market])).installed.some(plugin => plugin.pluginId === pluginId);
        const targets = await paths(pluginId, registration?.marketplaceRoot);
        if (registration && targets[2]?.before !== 'absent') throw new Error('A native marketplace cache already exists for this name. Register it natively first.');
        const sourceHash = await fingerprint(sourcePath); const sourceTree = await gitTreeHash(sourcePath);
        const marketplaceHash = await fingerprint(manifest.path);
        const pin: NativePluginPin = { action: 'install', pluginId, sourcePath, sourceHash, sourceTree, registration, targets,
          view: { kind: 'plugin', title: `Install ${pluginId}`, summary: source?.localWrapper ? 'Create a local marketplace for this repository and enable the complete Codex plugin.' : 'Install this complete native Codex plugin, including its skills and declared integrations.', agent: 'codex', targetScope: 'Personal', scopeLabel: join(codexHome, 'plugins', 'cache', market, name), canApply: !installed, revision: source?.revision, installer: 'Codex native plugin installer', command: `codex plugin add ${pluginId} --json`, warnings: [...(installed ? ['This native plugin is already installed.'] : []), 'Plugin integrations may require their own authentication after installation.'], changes: await snapshotDiff(undefined, source?.localWrapper ? root : sourcePath, true) }, cleanup: async () => { await source?.cleanup(); } };
        // Keep the catalogue fingerprint with the source pin; it is validated before the native installer runs.
        pins.set(pin, { marketplacePath: manifest.path, marketplaceHash });
        return pin;
      } catch (error) { await source?.cleanup(); throw error; }
    },
    async previewRemove(rawId) {
      if (!isAbsolute(codexHome)) throw new Error('CODEX_HOME must be absolute.');
      const pluginId = pluginSelector(rawId); const [name, market] = pluginId.split('@');
      const current = catalogue.parse(await run(['plugin', 'list', '--json', '--marketplace', market]));
      const installed = current.installed.find(plugin => plugin.pluginId === pluginId);
      if (!installed) throw new Error('This exact native plugin is no longer installed.');
      if (installed.source && typeof installed.source === 'object' && (installed.source as { source?: unknown }).source === 'remote') throw new Error('Remote account-managed plugins must be removed in Codex. Relay cannot restore their account state with local undo.');
      const targets = await paths(pluginId);
      return { action: 'remove', pluginId, targets, cleanup: async () => {}, view: { kind: 'remove', title: `Remove ${pluginId}`, summary: 'Uninstall the complete native plugin using Codex. Relay retains its exact configuration and cache for undo.', agent: 'codex', scopeLabel: targets[1]!.path, canApply: true, installer: 'Codex native plugin installer', command: `codex plugin remove ${name}@${market} --json`, warnings: [] } };
    },
    async apply(pin) {
      pluginSelector(pin.pluginId);
      for (const target of pin.targets) { await assertSafeRoot(target.path, target.root); if (await fingerprint(target.path) !== target.before) throw new Error('Native plugin files or configuration changed after review. Create a new plan.'); }
      if (pin.view.agent === 'claude') {
        if (!pin.installClaude || !pin.view.canApply) throw new Error('This Claude plugin cannot be installed.');
        await pin.installClaude();
        return 'Native plugin installed.';
      }
      if (pin.action === 'install') {
        const details = pins.get(pin);
        if (!details || await fingerprint(details.marketplacePath) !== details.marketplaceHash || await fingerprint(pin.sourcePath!) !== pin.sourceHash) throw new Error('Native plugin source changed after review. Create a new plan.');
        if (pin.registration) {
          const { localRoot, marketplaceRoot, repository, revision } = pin.registration;
          if (localRoot) {
            await mkdir(dirname(marketplaceRoot), { recursive: true, mode: 0o700 });
            await mkdir(marketplaceRoot, { mode: 0o700 });
            for (const dir of ['.agents', 'plugin']) {
              await cp(join(localRoot, dir), join(marketplaceRoot, dir), { recursive: true, force: false, errorOnExist: true });
            }
            if (await fingerprint(join(marketplaceRoot, 'plugin')) !== pin.sourceHash
                || await fingerprint(join(marketplaceRoot, '.agents/plugins/marketplace.json')) !== details.marketplaceHash) {
              throw new Error('The local marketplace changed after review.');
            }
          }
          const args = localRoot ? [marketplaceRoot] : [repository, '--ref', revision];
          const added = z.object({ marketplaceName: z.string(), installedRoot: z.string() }).parse(await run(['plugin', 'marketplace', 'add', ...args, '--json']));
          if (added.marketplaceName !== pin.pluginId.split('@')[1] || resolve(added.installedRoot) !== resolve(pin.registration.marketplaceRoot)) throw new Error('Native marketplace registration returned an unexpected identity or destination.');
        }
        const installed = z.object({ pluginId: z.string(), installedPath: z.string() }).parse(await run(['plugin', 'add', pin.pluginId, '--json']));
        const installedPath = resolve(installed.installedPath); const cacheRoot = resolve(pin.targets[1]!.path);
        if (installed.pluginId !== pin.pluginId || !isAbsolute(installed.installedPath) || dirname(installedPath) !== cacheRoot) throw new Error('Native plugin installer returned an unexpected identity or destination.');
        await assertSafeRoot(installedPath, cacheRoot);
        if (!(await lstat(installedPath).catch(() => undefined))?.isDirectory()) throw new Error('Native plugin cache is missing or is not a directory. Inspect the preserved configuration before retrying.');
        await boundedSource(installedPath);
        if (await gitTreeHash(installedPath) !== pin.sourceTree || await fingerprint(pin.sourcePath!) !== pin.sourceHash) throw new Error('Native plugin installed bytes differ from the reviewed source. Inspect the preserved configuration before retrying.');
      } else {
        const removed = z.object({ pluginId: z.string() }).parse(await run(['plugin', 'remove', pin.pluginId, '--json']));
        if (removed.pluginId !== pin.pluginId || await fingerprint(pin.targets[1]!.path) !== 'absent') throw new Error('Native plugin removal did not complete. Refresh before retrying.');
      }
      return `Native plugin ${pin.action === 'install' ? 'installed' : 'removed'}.`;
    },
  };
}
const pins = new WeakMap<NativePluginPin, { marketplacePath: string; marketplaceHash: string }>();
