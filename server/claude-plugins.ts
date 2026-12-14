import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { assertSafeRoot, fingerprint, gitTreeHash, snapshotDiff } from './files.js';
import { fetchReferenceSource } from './github.js';
import { inspectInstallSource } from './install-source.js';
import { prepareMarketplace } from './standalone-plugin.js';
import { nativeAgentRoot } from './native-roots.js';
import type { NativePluginEnvironment, NativePluginPin } from './native-plugins.js';

type Json = Record<string, unknown>;
function record(value: unknown): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Unsupported Claude Code plugin settings. Existing files were kept.');
  return value as Json;
}
async function json(path: string): Promise<Json> {
  const raw = await readFile(path, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (raw === undefined) return {};
  try { return record(JSON.parse(raw)); }
  catch { throw new Error('Claude Code settings or plugin metadata could not be read. Repair the file before installing.'); }
}

// Ask the real CLI to resolve a local marketplace in a disposable profile. No
// credentials, project settings or unreviewed changes from that profile migrate.
async function installInScratch(command: string, scratch: string, repo: string, pluginId: string, github?: { slug: string; tree: string; revision: string }) {
  const home = join(scratch, 'home');
  const root = join(home, '.claude');
  await mkdir(root, { recursive: true, mode: 0o700 });
  const exec = promisify(execFile);
  async function run(args: string[]) {
    const { stdout } = await exec(command, ['plugin', ...args, '--scope', 'user', '--json'], {
      cwd: home, timeout: 90_000, maxBuffer: 2_000_000, shell: false,
      env: { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: root, TMPDIR: scratch,
        GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
        DISABLE_TELEMETRY: '1', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
    }).catch(error => { throw new Error(error.code === 'ENOENT' ? 'Install Claude Code to add the complete plugin.'
      : 'Claude Code could not install this marketplace in the test profile. Check the CLI version or install individual skills.'); });
    const result = record(JSON.parse(stdout));
    if (result.outcome !== 'ok') throw new Error('Claude Code did not confirm the requested operation.');
    return result;
  }
  const [name, market] = pluginId.split('@');
  const added = await run(['marketplace', 'add', github?.slug ?? repo]);
  if (added.marketplace !== market) throw new Error('Claude Code returned an unexpected marketplace.');
  const marketRoot = github ? join(root, 'plugins', 'marketplaces', market) : repo;
  if (github) {
    await assertSafeRoot(marketRoot, root);
    if (await gitTreeHash(marketRoot) !== github.tree) throw new Error('The GitHub marketplace changed. Review the current revision again.');
  }
  const installed = await run(['install', pluginId]);
  if (installed.pluginId !== pluginId || installed.scope !== 'user') throw new Error('Claude Code returned an unexpected plugin or scope.');
  const index = await json(join(root, 'plugins', 'installed_plugins.json'));
  const items = record(index.plugins)[pluginId];
  if (index.version !== 2 || !Array.isArray(items) || items.length !== 1) throw new Error('Unsupported Claude plugin registry.');
  const item = record(items[0]);
  const cache = join(root, 'plugins', 'cache', market, name);
  if (item.scope !== 'user' || typeof item.installPath !== 'string' || dirname(resolve(item.installPath)) !== cache ||
      resolve(item.installPath) !== item.installPath || typeof item.version !== 'string') throw new Error('Claude Code returned an unexpected installation path.');
  await assertSafeRoot(item.installPath, cache);
  if (github && item.gitCommitSha !== github.revision) throw new Error('Claude Code could not confirm the requested GitHub revision.');
  return { path: item.installPath, version: item.version, marketRoot };
}

export async function previewClaudePlugin(environment: NativePluginEnvironment, pluginId: string, url: string | undefined,
  bounded: (path: string) => Promise<void>): Promise<NativePluginPin> {
  if (!url) throw new Error('Use a GitHub marketplace URL to review the Claude Code plugin.');
  const root = nativeAgentRoot(environment.home, 'claude');
  const staging = join(environment.dataDir, 'staging');
  const [name, market] = pluginId.split('@');
  const source = await prepareMarketplace(environment, environment.sourceFetcher || fetchReferenceSource, url, pluginId, 'claude', bounded);
  try {
    await bounded(source.root);
    const review = await inspectInstallSource(source.root, '', false, 'claude');
    if (!review.nativeIds.includes(pluginId)) throw new Error('This marketplace does not declare a unique local Claude Code plugin with this name.');
    const manifest = await json(join(source.root, '.claude-plugin', 'marketplace.json'));
    const matches = (manifest.plugins as Json[]).filter(entry => entry?.name === name);
    if (matches.length !== 1 || typeof matches[0].source !== 'string') throw new Error('Ambiguous Claude Code plugin identity.');
    const sourcePath = resolve(source.root, matches[0].source);
    await assertSafeRoot(sourcePath, source.root);
    const sourceHash = await fingerprint(source.root);
    const sourceTree = await gitTreeHash(sourcePath);
    const settings = join(root, 'settings.json');
    const known = join(root, 'plugins', 'known_marketplaces.json');
    const installed = join(root, 'plugins', 'installed_plugins.json');
    const cache = join(root, 'plugins', 'cache', market, name);
    // Inline marketplaces have no plugin.json. Their publisher identity
    // and plugin list must come from GitHub, including reserved marketplaces.
    const github = matches[0].strict === false ? { slug: source.repository.slice('https://github.com/'.length),
      tree: await gitTreeHash(source.root), revision: source.revision } : undefined;
    if (github && !/^[\w.-]+\/[\w.-]+$/.test(github.slug)) throw new Error('Expected a public GitHub repository.');
    const repo = join(root, 'plugins', github ? 'marketplaces' : 'relay-sources', market);
    const targets = await Promise.all([repo, cache, known, installed, settings].map(async path => {
      await assertSafeRoot(path, root);
      return { root, path, before: await fingerprint(path) };
    }));
    const [prefs, markets, registry] = await Promise.all([json(settings), json(known), json(installed)]);
    const enabled = prefs.enabledPlugins === undefined ? {} : record(prefs.enabledPlugins);
    const extra = prefs.extraKnownMarketplaces === undefined ? {} : record(prefs.extraKnownMarketplaces);
    if (targets[3].before !== 'absent' && registry.version !== 2) throw new Error('Unsupported Claude Code plugin registry. Update Claude Code before installing.');
    const plugins = registry.version === 2 ? record(registry.plugins) : {};
    const existing = Object.hasOwn(plugins, pluginId) || Object.hasOwn(enabled, pluginId) || targets[1].before !== 'absent';
    const reuse = targets[0].before !== 'absent';
    if (reuse || Object.hasOwn(markets, market) || Object.hasOwn(extra, market)) {
      const existingMarket = markets[market] && extra[market] ? record(record(extra[market]).source) : undefined;
      const sameSource = github ? existingMarket?.source === 'github' && existingMarket.repo === github.slug
        : existingMarket?.source === 'directory' && existingMarket.path === repo;
      if (!reuse || !sameSource || record(markets[market]).installLocation !== repo
          || (github ? await gitTreeHash(repo) !== github.tree : targets[0].before !== sourceHash)) {
        throw new Error('Another Claude Code marketplace uses this name or revision. Its settings were kept. Review individual skills instead.');
      }
      targets.splice(2, 1);
      targets.shift(); // Reused marketplace and registry belong to the previous install.
    }
    const writes = new Map<string, string>();
    const check = async (path: string) => {
      await assertSafeRoot(path, root);
      if (await fingerprint(path) !== targets.find(t => t.path === path)?.before) throw new Error('Claude Code files changed during the review. Try again.');
    };
    async function publish(path: string, content: string | Json) {
      await check(path);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      const tmp = join(dirname(path), '.relay-' + randomUUID());
      try {
        if (typeof content === 'string') await cp(content, tmp, { recursive: true, force: false, errorOnExist: true });
        else await writeFile(tmp, JSON.stringify(content, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
        const hash = await fingerprint(tmp);
        if (path === repo && (github ? await gitTreeHash(tmp) !== github.tree : hash !== sourceHash)) throw new Error('The Claude marketplace changed after review.');
        if (path === cache && await gitTreeHash(tmp) !== await gitTreeHash(String(content))) throw new Error('The Claude plugin cache changed during installation.');
        await check(path);
        await rename(tmp, path);
        writes.set(path, hash);
      } finally { await rm(tmp, { recursive: true, force: true }); }
    }
    return {
      action: 'install', pluginId, sourceHash, sourcePath, sourceTree, targets, writes, cleanup: source.cleanup,
      view: { kind: 'plugin', agent: 'claude', title: 'Install ' + pluginId, targetScope: 'Personal', scopeLabel: cache,
        revision: source.revision, installer: 'Claude Code', canApply: !existing,
        summary: source.localWrapper ? 'Create a local marketplace for this repository and enable the complete Claude Code plugin.'
          : 'Install the complete Claude Code plugin and keep a local copy of this marketplace at the reviewed revision.',
        warnings: existing ? ['This plugin or its cache already exists. No files will be overwritten.'] :
          ['This enables the plugin for all projects. Review any hooks, commands and MCP servers before installing.'],
        changes: await snapshotDiff(undefined, source.root) },
      async installClaude() {
        if (existing || await fingerprint(source.root) !== sourceHash) throw new Error('The Claude plugin has changed. Request a new preview.');
        await mkdir(staging, { recursive: true });
        const scratch = await mkdtemp(join(staging, 'claude-install-'));
        try {
          const result = await installInScratch(environment.claudeCommand || 'claude', scratch, source.root, pluginId, github);
          await bounded(result.path);
          if (await gitTreeHash(result.path) !== sourceTree || await fingerprint(source.root) !== sourceHash) throw new Error('Claude Code installed different files from the reviewed plugin.');
          if (!reuse) await publish(repo, result.marketRoot);
          await assertSafeRoot(repo, root);
          if (github ? await gitTreeHash(repo) !== github.tree : await fingerprint(repo) !== sourceHash) throw new Error('The pinned Claude marketplace changed during installation.');
          const versionDir = basename(result.path);
          const prepared = join(scratch, 'verified');
          await mkdir(prepared);
          await cp(result.path, join(prepared, versionDir), { recursive: true });
          // Claude creates this empty directory on first inventory. Include it
          // before journaling, so an idle scan permits undo, while active use
          // (or any other file change) still invalidates the exact fingerprint.
          await mkdir(join(prepared, versionDir, '.in_use'), { recursive: true, mode: 0o755 });
          if (await gitTreeHash(join(prepared, versionDir)) !== sourceTree) throw new Error('The Claude plugin changed after verification.');
          await publish(cache, prepared);
          const now = new Date().toISOString();
          const directory = github ? { source: 'github', repo: github.slug } : { source: 'directory', path: repo };
          if (!reuse) await publish(known, { ...markets, [market]: { source: directory, installLocation: repo, lastUpdated: now, ...(github ? { autoUpdate: false } : {}) } });
          await publish(installed, { ...registry, version: 2, plugins: { ...plugins, [pluginId]: [
            { scope: 'user', installPath: join(cache, versionDir), version: result.version, installedAt: now, lastUpdated: now, ...(github ? { gitCommitSha: github.revision } : {}) },
          ] } });
          await publish(settings, { ...prefs, extraKnownMarketplaces: { ...extra, [market]: { source: directory } },
            enabledPlugins: { ...enabled, [pluginId]: true } });
        } finally { await rm(scratch, { recursive: true, force: true }); }
      },
    };
  } catch (error) { await source.cleanup(); throw error; }
}
