import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { homedir } from 'node:os';
import { codexAccountContext, codexCredentialStorage } from './codex-installed.js';
import { nativeAgentRoot } from './native-roots.js';
import type { ReviewPlan } from '../src/shared/types.js';

const text = z.string().max(16_000);
const segment = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/);
const identity = z.string().min(1).max(512).regex(/^[^\x00-\x20\x7f]+$/);
const summary = z.object({ id: identity, name: segment, remotePluginId: identity.nullable(), version: text.nullable(), localVersion: text.nullable(), installed: z.boolean(), enabled: z.boolean(), source: z.object({ type: z.enum(['local', 'git', 'npm', 'remote']) }).passthrough() }).passthrough();
const inventorySchema = z.object({ marketplaces: z.array(z.object({ name: segment, path: text.nullable(), plugins: z.array(summary).max(2000) })).max(128), marketplaceLoadErrors: z.array(z.unknown()).max(128) });
const app = z.object({ id: identity, name: text }).passthrough();
const detailSchema = z.object({ plugin: z.object({ marketplaceName: segment, marketplacePath: text.nullable(), summary: summary.extend({ availability: z.enum(['AVAILABLE', 'DISABLED_BY_ADMIN']), installPolicy: z.enum(['NOT_AVAILABLE', 'AVAILABLE', 'INSTALLED_BY_DEFAULT']), authPolicy: z.enum(['ON_INSTALL', 'ON_USE']), installPolicySource: z.enum(['WORKSPACE_SETTING', 'IMPLICIT_CANONICAL_APP']).nullable().optional(), mustShowInstallationInterstitial: z.boolean().nullable().optional(), disabledReason: z.enum(['disabled_by_admin', 'plan_not_eligible', 'required_app_unavailable', 'unknown']).nullable().optional(), eligiblePlanTypes: z.array(text).nullable().optional(), interface: z.record(z.string(), z.unknown()).nullable() }), description: text.nullable(), skills: z.array(z.object({ name: text, description: text, path: text.nullable(), enabled: z.boolean() }).passthrough()).max(2000), hooks: z.array(z.object({ key: text, eventName: text })).max(2000), apps: z.array(app).max(2000), appTemplates: z.array(z.record(z.string(), z.unknown())).max(2000), mcpServers: z.array(text).max(2000), scheduledTasks: z.array(z.record(z.string(), z.unknown())).max(2000).nullable() }) });
export interface AccountPluginState { pluginId: string; remotePluginId: string; version: string; enabled: boolean; localVersion: string | null }
export interface AccountPluginReview {
  description: string | null; interface: Record<string, unknown> | null;
  skills: Array<{ name: string; description: string; path: string | null; enabled: boolean }>;
  hooks: Array<{ key: string; eventName: string }>;
  apps: Array<{ id: string; name: string }>; appTemplates: Record<string, unknown>[];
  mcpServers: string[]; scheduledTasks: Record<string, unknown>[];
  availability: string; installPolicy: string; authPolicy: string;
  installPolicySource?: string | null; mustShowInstallationInterstitial?: boolean | null; disabledReason?: string | null; eligiblePlanTypes?: string[] | null;
}
export interface AccountPluginPin {
  accountContext: string;
  action: 'install' | 'remove'; pluginId: string; remotePluginId: string; marketplaceName: string; name: string; version: string;
  beforeState: AccountPluginState | null; review: AccountPluginReview; reviewFingerprint: string; view: Omit<ReviewPlan, 'id'>;
}
export interface AccountPluginUndo { pin: AccountPluginPin; after: AccountPluginState | null }
export class AccountPluginMutationError extends Error {
  readonly outcomeUnknown = true;
  constructor(message: string) { super(message); this.name = 'AccountPluginMutationError'; }
}
export interface AccountPluginRpc { call(method: string, params: Record<string, unknown>): Promise<unknown>; close(): void }
export interface AccountPluginEnvironment { codexCommand?: string; cwd?: string; openRpc?: () => Promise<AccountPluginRpc>; accountContext?: () => Promise<string | undefined> }
export interface AccountPluginService {
  previewInstall(pluginId: string): Promise<AccountPluginPin>;
  previewRemove(pluginId: string): Promise<AccountPluginPin>;
  apply(pin: AccountPluginPin): Promise<{ after: AccountPluginState | null; appsNeedingAuth: string[] }>;
  undo(record: AccountPluginUndo): Promise<void>;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  return JSON.stringify(value);
}
const equal = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const hash = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex');
function withoutRuntime(value: Record<string, unknown> | null, keys: string[]) {
  return value === null ? null : Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
}
function declaredReview(review: AccountPluginReview) {
  // Native materialization changes paths and workspace bindings without changing the reviewed declaration.
  return { ...review,
    interface: withoutRuntime(review.interface, ['composerIcon', 'logo', 'logoDark', 'screenshots']),
    skills: review.skills.map(skill => {
      const declared = withoutRuntime(skill, ['path', 'enabled'])!;
      if (declared.interface && typeof declared.interface === 'object' && !Array.isArray(declared.interface)) declared.interface = withoutRuntime(declared.interface as Record<string, unknown>, ['iconSmall', 'iconLarge']);
      return declared;
    }),
    appTemplates: review.appTemplates.map(template => withoutRuntime(template, ['materializedAppIds', 'reason'])),
  };
}
export const accountPluginReviewFingerprint = (review: AccountPluginReview): string => hash(declaredReview(review));
export function accountPluginDisclosure(review: AccountPluginReview) {
  const httpsUrl = (value: unknown): string | undefined => {
    if (typeof value !== 'string' || value.length > 2048) return undefined;
    try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined; } catch { return undefined; }
  };
  return { privacyPolicyUrl: httpsUrl(review.interface?.privacyPolicyUrl), termsOfServiceUrl: httpsUrl(review.interface?.termsOfServiceUrl), requiresInstallationDisclosure: review.mustShowInstallationInterstitial === true };
}
function disclosureBlock(review: AccountPluginReview): string | undefined {
  const disclosure = accountPluginDisclosure(review);
  if (!disclosure.requiresInstallationDisclosure) return undefined;
  return !disclosure.privacyPolicyUrl || !disclosure.termsOfServiceUrl
    ? 'Required privacy or terms documents are unavailable. Install and manage this plugin in Codex to complete its required installation disclosure.'
    : 'Codex requires its native installation disclosure. Relay cannot confirm that interstitial through plugin/install. Install and manage this plugin in Codex.';
}
function authoritativeState<T extends { remotePluginId: string | null; localVersion: string | null }>(state: T | null) {
  if (!state || !state.remotePluginId) return state;
  const { localVersion: _cacheVersion, ...accountState } = state;
  return accountState;
}
const sameState = (a: AccountPluginState | null, b: AccountPluginState | null) => equal(authoritativeState(a), authoritativeState(b));
function selector(pluginId: string) {
  const parts = pluginId.split('@');
  if (parts.length !== 2 || !parts.every(part => segment.safeParse(part).success)) throw new Error('Use an exact plugin-name@marketplace-name.');
  return { name: parts[0]!, marketplaceName: parts[1]! };
}

const nativeDetail = detailSchema.shape.plugin;
const nativeSummary = nativeDetail.shape.summary;
const reviewSchema = nativeDetail.omit({ marketplaceName: true, marketplacePath: true, summary: true }).extend({
  interface: nativeSummary.shape.interface,
  availability: nativeSummary.shape.availability, installPolicy: nativeSummary.shape.installPolicy, authPolicy: nativeSummary.shape.authPolicy,
  installPolicySource: nativeSummary.shape.installPolicySource, mustShowInstallationInterstitial: nativeSummary.shape.mustShowInstallationInterstitial,
  disabledReason: nativeSummary.shape.disabledReason, eligiblePlanTypes: nativeSummary.shape.eligiblePlanTypes,
  scheduledTasks: z.array(z.record(z.string(), z.unknown())).max(2000),
});
const accountStateSchema = z.object({ pluginId: identity, remotePluginId: identity, version: text.min(1), enabled: z.boolean(), localVersion: text.nullable() });
const pinSchema = z.object({ accountContext: z.string().regex(/^[a-f0-9]{64}$/), action: z.enum(['install', 'remove']), pluginId: identity, remotePluginId: identity, marketplaceName: segment, name: segment, version: text.min(1), beforeState: accountStateSchema.nullable(), review: reviewSchema, reviewFingerprint: z.string().regex(/^[a-f0-9]{64}$/) });
function validatePin(value: unknown): asserts value is AccountPluginPin {
  const parsed = pinSchema.safeParse(value);
  if (!parsed.success) throw new Error('Account plugin undo receipt is invalid.');
  const pin = parsed.data; const target = selector(pin.pluginId);
  if (target.name !== pin.name || target.marketplaceName !== pin.marketplaceName || pin.reviewFingerprint !== accountPluginReviewFingerprint(pin.review)) throw new Error('Account plugin undo receipt is invalid.');
  if (pin.action === 'install' ? pin.beforeState !== null : !pin.beforeState || pin.beforeState.pluginId !== pin.pluginId || pin.beforeState.remotePluginId !== pin.remotePluginId || pin.beforeState.version !== pin.version || !pin.beforeState.enabled) throw new Error('Account plugin undo receipt is invalid.');
}
export function validateAccountPluginUndo(value: unknown): asserts value is AccountPluginUndo {
  if (!value || typeof value !== 'object' || !('pin' in value) || !('after' in value)) throw new Error('Account plugin undo receipt is invalid.');
  validatePin(value.pin);
  const parsed = accountStateSchema.nullable().safeParse(value.after);
  if (!parsed.success) throw new Error('Account plugin undo receipt is invalid.');
  const pin = value.pin; const after = parsed.data;
  if (pin.action === 'remove' ? after !== null : !after || after.pluginId !== pin.pluginId || after.remotePluginId !== pin.remotePluginId || after.version !== pin.version || !after.enabled) throw new Error('Account plugin undo receipt is invalid.');
}

async function openNative(environment: AccountPluginEnvironment): Promise<AccountPluginRpc> {
  const grouped = process.platform !== 'win32';
  const child = spawn(environment.codexCommand || process.env.RELAY_CODEX_COMMAND || 'codex', ['app-server', '--stdio'], { cwd: environment.cwd, detached: grouped, stdio: ['pipe', 'pipe', 'pipe'] });
  let sequence = 0; let buffer = ''; let outputSize = 0; let diagnostic = ''; let closed = false;
  const pending = new Map<number, { method: string; timer: NodeJS.Timeout; resolve(value: unknown): void; reject(error: Error): void }>();
  const fail = (message: string) => { for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error(message)); } pending.clear(); };
  const terminate = (signal: NodeJS.Signals) => { try { if (grouped && child.pid) process.kill(-child.pid, signal); else child.kill(signal); } catch { /* Owned process already exited. */ } };
  const close = () => {
    if (closed) return; closed = true; fail('Codex account plugin connection closed.'); terminate('SIGTERM');
    child.stdin.destroy(); child.stdout.destroy(); child.stderr.destroy(); setTimeout(() => terminate('SIGKILL'), 250).unref();
  };
  const stop = (message: string) => { fail(message); close(); };
  child.on('error', () => stop('Codex account plugin service could not start.'));
  child.on('close', () => stop('Codex account plugin service ended before completion.'));
  child.stdin.on('error', () => stop('Codex account plugin service connection failed.'));
  child.stderr.setEncoding('utf8'); child.stdout.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    outputSize += chunk.length; diagnostic = (diagnostic + chunk).slice(-8192);
    // Native remote failures can silently return a local-only inventory with no RPC error.
    if (/\b(?:WARN|ERROR)\b/i.test(diagnostic)) return stop('Codex emitted a native warning; account plugin state cannot be confirmed. Refresh in Codex before retrying.');
    if (outputSize > 8_000_000) stop('Codex account plugin output exceeded its limit.');
  });
  child.stdout.on('data', (chunk: string) => {
    outputSize += chunk.length; if (outputSize > 8_000_000) return stop('Codex account plugin output exceeded its limit.');
    buffer += chunk;
    for (;;) {
      const newline = buffer.indexOf('\n'); if (newline < 0) break;
      const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
      let response: { id?: number; error?: unknown; result?: unknown; method?: string };
      try { response = JSON.parse(line); } catch { continue; }
      if (response.method === 'error') return stop('Codex account plugin service reported an error.');
      if (typeof response.id !== 'number') continue;
      const item = pending.get(response.id); if (!item) continue;
      pending.delete(response.id); clearTimeout(item.timer);
      if (response.error) item.reject(new Error(`Codex ${item.method} failed. Refresh in Codex before retrying.`)); else item.resolve(response.result);
    }
  });
  const call = (method: string, params: Record<string, unknown>): Promise<unknown> => new Promise((resolve, reject) => {
    if (closed) return reject(new Error('Codex account plugin connection closed.'));
    const id = ++sequence; const mutation = method === 'plugin/install' || method === 'plugin/uninstall';
    const timer = setTimeout(() => stop(mutation ? 'Codex account plugin mutation timed out. Its outcome is uncertain; refresh in Codex before retrying.' : 'Codex account plugin read timed out.'), mutation ? 90_000 : 20_000);
    pending.set(id, { method, timer, resolve, reject });
    child.stdin.write(`${JSON.stringify({ id, method, params: method === 'configRequirements/read' ? undefined : params })}\n`);
  });
  try {
    await call('initialize', { clientInfo: { name: 'relay-account-plugins', version: '0.1.0' }, capabilities: { experimentalApi: true } });
    child.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`); return { call, close };
  } catch (error) { close(); throw error; }
}

export function createAccountPluginService(environment: AccountPluginEnvironment = {}): AccountPluginService {
  const open = environment.openRpc || (() => openNative(environment));
  async function verifiedContext(rpc: AccountPluginRpc) {
    const storage = environment.accountContext ? undefined : codexCredentialStorage(await call(rpc, 'config/read', { includeLayers: false }), await call(rpc, 'configRequirements/read', {}));
    const value = environment.accountContext
      ? await environment.accountContext().catch(() => undefined)
      : await codexAccountContext(nativeAgentRoot(homedir(), 'codex'), storage);
    if (!value || !/^[a-f0-9]{64}$/.test(value)) throw new Error('Codex account identity cannot be confirmed. Refresh in Codex before reviewing this operation.');
    return value;
  }
  async function session<T>(work: (rpc: AccountPluginRpc) => Promise<T>): Promise<T> {
    let rpc: AccountPluginRpc;
    try { rpc = await open(); } catch { throw new Error('Codex account plugin service unavailable. Refresh in Codex before retrying.'); }
    try { return await work(rpc); } finally { rpc.close(); }
  }
  async function call(rpc: AccountPluginRpc, method: string, params: Record<string, unknown>) {
    try { return await rpc.call(method, params); } catch {
      if (method === 'plugin/install' || method === 'plugin/uninstall') throw new AccountPluginMutationError('Codex account plugin mutation failed or timed out. Its outcome is uncertain; refresh in Codex before retrying.');
      throw new Error('Codex account plugin read unavailable. Refresh in Codex before retrying.');
    }
  }
  async function snapshot(rpc: AccountPluginRpc, pluginId: string) {
    const accountContext = await verifiedContext(rpc);
    const { name, marketplaceName } = selector(pluginId);
    const installed = inventorySchema.safeParse(await call(rpc, 'plugin/installed', { cwds: [] }));
    if (!installed.success || installed.data.marketplaceLoadErrors.length) throw new Error('Codex account plugin inventory is incomplete. Refresh in Codex before retrying.');
    const marketplaces = installed.data.marketplaces;
    if (new Set(marketplaces.map(market => market.name)).size !== marketplaces.length) throw new Error('Codex marketplace identity is ambiguous.');
    const market = marketplaces.find(item => item.name === marketplaceName);
    if (!market || market.path !== null) throw new Error('Codex remote marketplace unavailable; account plugin inventory cannot be confirmed.');
    const all = marketplaces.flatMap(item => item.plugins.filter(plugin => plugin.installed).map(plugin => {
      if (plugin.id !== `${plugin.name}@${item.name}`) throw new Error('Codex installed plugin identity is invalid.');
      return { pluginId: plugin.id, remotePluginId: plugin.remotePluginId, version: plugin.version, localVersion: plugin.localVersion, enabled: plugin.enabled };
    })).sort((a, b) => a.pluginId.localeCompare(b.pluginId));
    if (new Set(all.map(plugin => plugin.pluginId)).size !== all.length || new Set(all.filter(plugin => plugin.remotePluginId).map(plugin => plugin.remotePluginId)).size !== all.filter(plugin => plugin.remotePluginId).length) throw new Error('Codex installed plugin identity is ambiguous.');
    const parsed = detailSchema.safeParse(await call(rpc, 'plugin/read', { remoteMarketplaceName: marketplaceName, pluginName: name }));
    if (!parsed.success) throw new Error('Codex account plugin metadata is incomplete.');
    const plugin = parsed.data.plugin; const info = plugin.summary;
    if (plugin.marketplaceName !== marketplaceName || plugin.marketplacePath !== null || info.id !== pluginId || info.name !== name || info.source.type !== 'remote' || !info.remotePluginId || !info.version) throw new Error('Codex account plugin identity or version cannot be confirmed.');
    const row = all.find(item => item.pluginId === pluginId);
    const backendRow = all.find(item => item.remotePluginId === info.remotePluginId);
    if (row && row.remotePluginId !== info.remotePluginId || backendRow && backendRow.pluginId !== pluginId) throw new Error('Codex account plugin backend identity changed.');
    if (row && !row.version) throw new Error('Codex installed account plugin version cannot be confirmed.');
    const beforeState: AccountPluginState | null = row ? { ...row, remotePluginId: info.remotePluginId, version: row.version! } : null;
    const review: AccountPluginReview = { description: plugin.description, interface: info.interface, skills: plugin.skills, hooks: plugin.hooks, apps: plugin.apps, appTemplates: plugin.appTemplates, mcpServers: plugin.mcpServers, scheduledTasks: plugin.scheduledTasks || [], availability: info.availability, installPolicy: info.installPolicy, authPolicy: info.authPolicy, installPolicySource: info.installPolicySource ?? null, mustShowInstallationInterstitial: info.mustShowInstallationInterstitial ?? null, disabledReason: info.disabledReason ?? null, eligiblePlanTypes: info.eligiblePlanTypes ?? null };
    if (await verifiedContext(rpc) !== accountContext) throw new Error('Codex account or configuration root changed during the read. Refresh and review again.');
    return { accountContext, pluginId, remotePluginId: info.remotePluginId, marketplaceName, name, version: info.version, beforeState, review, reviewFingerprint: accountPluginReviewFingerprint(review), all };
  }
  async function preview(pluginId: string, action: AccountPluginPin['action']): Promise<AccountPluginPin> {
    const { all: _all, ...state } = await session(rpc => snapshot(rpc, pluginId));
    if (state.review.availability !== 'AVAILABLE' || state.review.installPolicy === 'NOT_AVAILABLE') throw new Error('Codex account policy blocks this plugin or its restoration.');
    if (action === 'install' && state.beforeState) throw new Error('This account plugin is already installed. Refresh before reviewing.');
    if (action === 'remove' && !state.beforeState) throw new Error('This account plugin is not installed. Refresh before reviewing.');
    if (action === 'remove' && (!state.beforeState!.enabled || state.beforeState!.version !== state.version)) throw new Error('Removal is blocked: Codex cannot restore the disabled state or previous plugin version.');
    const warnings = [`Authorization policy: ${state.review.authPolicy === 'ON_INSTALL' ? 'on installation' : 'when used'}.`, 'Codex installs the current remote version; Relay checks the reviewed version before and after the request.', 'Undo compensates through Codex. Account connections and authorization cannot be restored by Relay.'];
    const blocked = disclosureBlock(state.review);
    if (blocked) warnings.push(blocked, ...(action === 'remove' ? ['Removal is blocked because Relay cannot safely perform the required disclosure during undo.'] : []));
    if (state.review.hooks.length) warnings.push(`${state.review.hooks.length} native hooks may execute commands.`);
    if (state.review.apps.length || state.review.appTemplates.length) warnings.push(`${state.review.apps.length} apps and ${state.review.appTemplates.length} app templates may require account authorization.`);
    if (state.review.mcpServers.length) warnings.push(`${state.review.mcpServers.length} MCP servers expose external tools.`);
    if (state.review.scheduledTasks.length) warnings.push(`${state.review.scheduledTasks.length} scheduled tasks may run automatically.`);
    return { ...state, action, view: { kind: action === 'remove' ? 'remove' : 'plugin', title: `${action === 'remove' ? 'Remove' : 'Install'} ${state.name}`, summary: `${state.pluginId} · ${state.version}. ${state.review.description || 'Codex account plugin.'}`, agent: 'codex', scopeLabel: 'Codex account', warnings, canApply: !blocked, currentVersion: state.beforeState?.version, latestVersion: state.version, installer: 'Codex account app-server', command: action === 'install' ? 'plugin/install' : 'plugin/uninstall', items: state.review.skills.map(skill => ({ id: skill.name, name: skill.name, description: skill.description, destination: 'Codex account', conflict: false })) } };
  }
  async function mutate(pin: AccountPluginPin, expected: AccountPluginState | null, action: AccountPluginPin['action']) {
    const before = await session(async rpc => {
      const state = await snapshot(rpc, pin.pluginId);
      if (state.accountContext !== pin.accountContext || state.marketplaceName !== pin.marketplaceName || state.name !== pin.name || state.remotePluginId !== pin.remotePluginId || state.version !== pin.version || state.reviewFingerprint !== pin.reviewFingerprint || !sameState(state.beforeState, expected)) throw new Error('Account plugin or account identity changed after review. Refresh and review again.');
      if (state.review.availability !== 'AVAILABLE' || state.review.installPolicy === 'NOT_AVAILABLE') throw new Error('Codex account policy blocks this operation.');
      const blocked = disclosureBlock(state.review);
      if (blocked) throw new Error(blocked);
      if (await verifiedContext(rpc) !== pin.accountContext) throw new Error('Codex account or configuration root changed after review. Refresh and review again.');
      const response = await call(rpc, action === 'install' ? 'plugin/install' : 'plugin/uninstall', action === 'install' ? { remoteMarketplaceName: pin.marketplaceName, pluginName: pin.remotePluginId, installAttemptId: randomUUID() } : { pluginId: pin.remotePluginId });
      let appsNeedingAuth: string[] = [];
      if (action === 'install') {
        const result = z.object({ appsNeedingAuth: z.array(app).max(2000) }).safeParse(response);
        if (!result.success) throw new AccountPluginMutationError('Codex mutation returned an unsupported response. Its outcome is uncertain; refresh in Codex before retrying.');
        appsNeedingAuth = result.data.appsNeedingAuth.map(item => item.name);
      }
      return { state, appsNeedingAuth };
    });
    let after: Awaited<ReturnType<typeof snapshot>>;
    try { after = await session(rpc => snapshot(rpc, pin.pluginId)); } catch { throw new AccountPluginMutationError('Codex mutation was sent but its resulting state could not be confirmed. Refresh in Codex before retrying.'); }
    if (after.accountContext !== pin.accountContext || after.reviewFingerprint !== pin.reviewFingerprint || !equal(before.state.all.filter(item => item.pluginId !== pin.pluginId).map(authoritativeState), after.all.filter(item => item.pluginId !== pin.pluginId).map(authoritativeState)) || after.remotePluginId !== pin.remotePluginId || after.version !== pin.version || (action === 'install' ? !after.beforeState || after.beforeState.remotePluginId !== pin.remotePluginId || after.beforeState.version !== pin.version || !after.beforeState.enabled : Boolean(after.beforeState))) throw new AccountPluginMutationError('Codex mutation was sent but its resulting state differs from the reviewed operation. Refresh in Codex before retrying.');
    return { after: after.beforeState, appsNeedingAuth: before.appsNeedingAuth };
  }
  return {
    previewInstall: pluginId => preview(pluginId, 'install'), previewRemove: pluginId => preview(pluginId, 'remove'),
    apply: async pin => { validatePin(pin); return mutate(pin, pin.beforeState, pin.action); },
    async undo(record) {
      validateAccountPluginUndo(record);
      const { pin, after } = record;
      const result = await mutate(pin, after, pin.action === 'install' ? 'remove' : 'install');
      if (pin.beforeState && !sameState(result.after, pin.beforeState)) throw new AccountPluginMutationError('Codex restoration differs from the recorded state. Refresh in Codex.');
    },
  };
}
