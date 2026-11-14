import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import type { Installation, NativeMarketplace } from '../src/shared/types.js';
import { z } from 'zod';

const segment = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const metadata = (value: unknown, limit: number) => value === null || typeof value === 'string' && value.length > 0 && value.length <= limit && !/[\x00-\x1f\x7f]/.test(value);

const text = z.string().max(2000);
const accountInstallation = z.object({
  id: z.string().min(1).max(128), agent: z.literal('codex'), name: text, description: text,
  path: z.string().max(4096).refine(isAbsolute), scope: z.enum(['user', 'project', 'plugin', 'managed']), projectPath: z.string().max(4096).refine(isAbsolute).optional(),
  enabled: z.boolean().nullable(), mode: z.enum(['on', 'name-only', 'user-invocable-only', 'off']).optional(),
  pluginId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}@[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/),
  pluginOrigin: z.literal('account'), remotePluginId: z.string().max(512).optional(), version: z.string().max(200).optional(),
  readOnlyReason: text.optional(), displayName: text.optional(), localAvailable: z.boolean().optional(),
});
const accountMarketplace = z.object({
  id: text, agent: z.literal('codex'), name: z.string().regex(segment), origin: z.literal('account'),
  root: z.string().max(4096).refine(isAbsolute).optional(), source: text.optional(), installedPluginCount: z.number().int().nonnegative().max(2000).nullable(),
});
const confirmedInventory = z.object({ confirmedAt: z.string().datetime(), installations: z.array(accountInstallation).max(4000), marketplaces: z.array(accountMarketplace).max(128) }).strict().superRefine((value, ctx) => {
  if (new Set(value.installations.map(item => item.id)).size !== value.installations.length || new Set(value.marketplaces.map(item => item.id)).size !== value.marketplaces.length) ctx.addIssue({ code: 'custom', message: 'Duplicate inventory identity' });
  const pluginIds = new Set(value.installations.filter(item => item.scope === 'plugin').map(item => item.pluginId));
  if (value.installations.some(item => !pluginIds.has(item.pluginId))) ctx.addIssue({ code: 'custom', message: 'Missing account plugin root' });
  if (value.marketplaces.some(item => item.id !== `codex:${item.name}`) || value.installations.some(item => !value.marketplaces.some(market => item.pluginId.endsWith(`@${market.name}`)))) ctx.addIssue({ code: 'custom', message: 'Invalid account marketplace membership' });
});
export const codexAccountCacheSchema = z.object({
  version: z.literal(1), context: z.string().regex(/^[a-f0-9]{64}$/),
  inventories: z.record(z.string().regex(/^[a-f0-9]{64}$/), confirmedInventory).refine(value => Object.keys(value).length <= 128),
}).strict();
export type CodexAccountCache = z.infer<typeof codexAccountCacheSchema>;

export function codexCredentialStorage(configResponse: unknown, requirementsResponse: unknown): string | undefined {
  const mode = z.enum(['file', 'keyring', 'auto', 'ephemeral']);
  const config = z.object({ config: z.object({ cli_auth_credentials_store: mode.nullable().optional() }) }).safeParse(configResponse);
  const requirements = z.object({ requirements: z.object({ cliAuthCredentialsStore: mode.nullable() }).nullable() }).safeParse(requirementsResponse);
  return config.success && requirements.success ? requirements.data.requirements?.cliAuthCredentialsStore ?? config.data.config.cli_auth_credentials_store ?? undefined : undefined;
}

export async function codexAccountContext(root: string, verifiedStorage: unknown): Promise<string | undefined> {
  if (!isAbsolute(root) || verifiedStorage !== 'file') return undefined;
  try {
    const auth = JSON.parse(await readFile(join(root, 'auth.json'), 'utf8'));
    if (typeof auth.tokens?.id_token !== 'string' || auth.tokens.id_token.length > 100_000) return undefined;
    const claims = JSON.parse(Buffer.from(auth.tokens.id_token.split('.')[1] || '', 'base64url').toString('utf8'));
    const account = claims['https://api.openai.com/auth'];
    const accountId = auth.tokens.account_id ?? account?.chatgpt_account_id;
    const userId = claims.sub ?? account?.chatgpt_user_id ?? account?.user_id;
    const identity = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\x00-\x1f\x7f]/.test(value);
    return identity(accountId) && identity(userId)
      ? createHash('sha256').update(`${resolve(root)}\0${accountId}\0${userId}`).digest('hex') : undefined;
  } catch { return undefined; }
}
export function parseCodexInstalled(response: unknown, codexRoot: string): {
  installations: Installation[]; marketplaces: NativeMarketplace[]; warnings: string[]; accountConfirmed: boolean;
} {
  const installations: Installation[] = [];
  const marketplaces: NativeMarketplace[] = [];
  const warnings: string[] = [];
  const unavailable = (message: string) => ({ installations: [], marketplaces: [], warnings: [`Codex account plugin inventory unavailable: ${message}`], accountConfirmed: false });
  if (!isAbsolute(codexRoot) || !record(response) || !Array.isArray(response.marketplaces) || response.marketplaces.length > 128 || !Array.isArray(response.marketplaceLoadErrors) || response.marketplaceLoadErrors.length > 128) return unavailable('unsupported response');

  let valid = true;
  let remoteSeen = false;
  let pluginCount = 0;
  const marketplaceNames = new Set<string>();
  const pluginIds = new Set<string>();
  const malformed = (message: string) => { valid = false; warnings.push(`Codex account plugin inventory incomplete: ${message}`); };
  for (const error of response.marketplaceLoadErrors) {
    if (!record(error) || typeof error.marketplacePath !== 'string' || !isAbsolute(error.marketplacePath) || typeof error.message !== 'string') {
      malformed('invalid marketplace load error');
      continue;
    }
    warnings.push(`Codex marketplace inventory unavailable: ${error.message.slice(0, 300)}`);
  }
  for (const market of response.marketplaces) {
    if (!record(market) || typeof market.name !== 'string' || !segment.test(market.name) || !(market.path === null || typeof market.path === 'string' && isAbsolute(market.path)) || !Array.isArray(market.plugins)) {
      malformed('invalid marketplace entry');
      continue;
    }
    if (marketplaceNames.has(market.name)) return unavailable('duplicate marketplace identity');
    marketplaceNames.add(market.name);
    pluginCount += market.plugins.length;
    if (pluginCount > 2000) return unavailable('plugin inventory exceeds limits');
    let remote = market.path === null;
    let marketValid = true;
    let installedCount = 0;
    for (const plugin of market.plugins) {
      if (record(plugin) && plugin.installed === false) continue;
      if (!record(plugin) || plugin.installed !== true || typeof plugin.enabled !== 'boolean' || typeof plugin.name !== 'string' || !segment.test(plugin.name) || plugin.id !== `${plugin.name}@${market.name}` || !record(plugin.source) || !['local', 'git', 'npm', 'remote'].includes(String(plugin.source.type))) {
        malformed(`invalid installed plugin in ${market.name}`);
        marketValid = false;
        continue;
      }
      if (pluginIds.has(plugin.id as string)) return unavailable('duplicate plugin identity');
      pluginIds.add(plugin.id as string);
      if (plugin.source.type !== 'remote' && market.path !== null) continue;
      remote = true;
      if (!metadata(plugin.version, 200) || !metadata(plugin.remotePluginId, 512) || !(plugin.interface === null || record(plugin.interface)) || record(plugin.interface) && !(plugin.interface.displayName === null || typeof plugin.interface.displayName === 'string')) {
        malformed(`invalid remote plugin metadata in ${market.name}`);
        marketValid = false;
        continue;
      }
      const id = plugin.id as string;
      installations.push({
        id: createHash('sha256').update(`codex\0account\0${id}`).digest('hex').slice(0, 24),
        agent: 'codex', name: id,
        displayName: record(plugin.interface) && typeof plugin.interface.displayName === 'string' ? plugin.interface.displayName.slice(0, 200) : undefined,
        description: record(plugin.interface) && typeof plugin.interface.shortDescription === 'string' ? plugin.interface.shortDescription.slice(0, 1000) : 'Codex account plugin',
        path: join(codexRoot, 'plugins', 'cache', market.name, plugin.name),
        scope: 'plugin', enabled: plugin.enabled, pluginId: id, pluginOrigin: 'account', localAvailable: false,
        remotePluginId: typeof plugin.remotePluginId === 'string' ? plugin.remotePluginId : undefined,
        version: typeof plugin.version === 'string' ? plugin.version : undefined,
        readOnlyReason: 'Managed by your Codex account. Install and remove through a Relay review; settings and updates stay in Codex.',
      });
      installedCount += 1;
    }
    if (remote) {
      remoteSeen = true;
      marketplaces.push({ id: `codex:${market.name}`, agent: 'codex', name: market.name, origin: 'account', installedPluginCount: marketValid ? installedCount : null });
    }
  }
  return { installations, marketplaces, warnings, accountConfirmed: remoteSeen && valid };
}
