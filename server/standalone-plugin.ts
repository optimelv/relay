import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { fetchReferenceSource } from './github.js';
import { inspectInstallSource } from './install-source.js';
import type { NativePluginEnvironment } from './native-plugins.js';

type Source = Awaited<ReturnType<typeof fetchReferenceSource>>;
export type MarketplaceSource = Source & { localWrapper?: boolean };

// Both native CLIs need a marketplace. For a manifest-only repository, the
// reviewed marketplace sits OUTSIDE the unmodified plugin. Never use a
// wrapper to override a real marketplace's identities, policy or sources.
export async function prepareMarketplace(environment: NativePluginEnvironment, fetch: typeof fetchReferenceSource,
  url: string, pluginId: string, agent: 'codex' | 'claude', bounded: (path: string) => Promise<void>): Promise<MarketplaceSource> {
  const parent = join(environment.dataDir, 'staging');
  const source = await fetch(url, parent);
  let wrapper: string | undefined;
  const cleanup = async () => {
    try { if (wrapper) await rm(wrapper, { recursive: true, force: true }); }
    finally { await source.cleanup(); }
  };
  try {
    if (source.subpath || source.directSkill) throw new Error('Use the marketplace repository root URL.');
    const [name, market] = pluginId.split('@');
    if (!market.startsWith('relay-local-')) return source;
    const review = await inspectInstallSource(source.root, '', false, agent, source.repository);
    const payload = review.standalone?.get(pluginId);
    if (!payload) return source;
    await bounded(payload);
    await mkdir(parent, { recursive: true });
    wrapper = await mkdtemp(join(parent, 'relay-market-'));
    const marker = join(wrapper, agent === 'codex' ? '.agents/plugins' : '.claude-plugin', 'marketplace.json');
    await mkdir(dirname(marker), { recursive: true });
    const descriptor = { name: market, owner: { name: 'Relay' }, plugins: [
      { name, source: agent === 'codex' ? { source: 'local', path: './plugin' } : './plugin' },
    ] };
    await writeFile(marker, JSON.stringify(descriptor, null, 2) + '\n', { flag: 'wx' });
    await cp(payload, join(wrapper, 'plugin'), { recursive: true, force: false, errorOnExist: true });
    return { ...source, root: wrapper, cleanup, localWrapper: true };
  } catch (error) { await cleanup(); throw error; }
}
