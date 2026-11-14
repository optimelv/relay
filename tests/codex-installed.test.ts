import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { parseCodexInstalled } from '../server/codex-installed.js';

const root = '/tmp/relay-codex';
const plugin = (overrides: Record<string, unknown> = {}) => ({ id: 'opaque-app@new-account-market', name: 'opaque-app', installed: true, enabled: true, source: { type: 'remote' }, version: '1.2.3', localVersion: null, remotePluginId: 'plugin_asdk_123', interface: { displayName: 'A useful app', shortDescription: 'Works through your account' }, ...overrides });
const market = (plugins: unknown[] = [plugin()], overrides: Record<string, unknown> = {}) => ({ name: 'new-account-market', path: null, plugins, ...overrides });
const response = (marketplaces: unknown[] = [market()], errors: unknown[] = []) => ({ marketplaces, marketplaceLoadErrors: errors });

test('recognizes arbitrary native remote installation identities without local materialization', () => {
  const parsed = parseCodexInstalled(response(), root);
  assert.equal(parsed.accountConfirmed, true);
  assert.deepEqual(parsed.warnings, []);
  assert.equal(parsed.installations.length, 1);
  const item = parsed.installations[0]!;
  assert.equal(item.pluginId, 'opaque-app@new-account-market');
  assert.equal(item.displayName, 'A useful app');
  assert.equal(item.pluginOrigin, 'account');
  assert.equal(item.remotePluginId, 'plugin_asdk_123');
  assert.equal(item.version, '1.2.3');
  assert.equal(item.localAvailable, false);
  assert.equal(item.path, join(root, 'plugins', 'cache', 'new-account-market', 'opaque-app'));
  assert.equal(item.scope, 'plugin');
  assert.equal(item.readOnlyReason, 'Managed by your Codex account. Install and remove through a Relay review; settings and updates stay in Codex.');
  assert.deepEqual(parsed.marketplaces, [{ id: 'codex:new-account-market', agent: 'codex', name: 'new-account-market', origin: 'account', installedPluginCount: 1 }]);
});

test('disabled plugins stay installed and account IDs remain stable across versions and local cache roots', () => {
  const old = parseCodexInstalled(response([market([plugin({ enabled: false, version: '1.0.0' })])]), root);
  const fresh = parseCodexInstalled(response([market([plugin({ version: '2.0.0' })])]), '/tmp/other-codex');
  assert.equal(old.installations[0]!.enabled, false);
  assert.equal(old.installations[0]!.id, fresh.installations[0]!.id);
  assert.equal(old.marketplaces[0]!.installedPluginCount, 1);
});

test('explicit empty remote markets confirm an empty inventory and uninstalled suggestions never become installations', () => {
  for (const plugins of [[], [plugin({ installed: false })]]) {
    const parsed = parseCodexInstalled(response([market(plugins)]), root);
    assert.equal(parsed.accountConfirmed, true);
    assert.deepEqual(parsed.installations, []);
    assert.equal(parsed.marketplaces[0]!.installedPluginCount, 0);
  }
});

test('configured local inventory remains with its existing adapter and cannot confirm account completeness', () => {
  const parsed = parseCodexInstalled(response([market([plugin({ source: { type: 'local', path: '/tmp/source' } })], { path: '/tmp/marketplace.json' })]), root);
  assert.equal(parsed.accountConfirmed, false);
  assert.deepEqual(parsed.installations, []);
  assert.deepEqual(parsed.marketplaces, []);
  assert.deepEqual(parsed.warnings, []);
});

test('native remote source recognizes account plugins even when a marketplace has a local manifest path', () => {
  const parsed = parseCodexInstalled(response([market([plugin()], { path: '/tmp/marketplace.json' })]), root);
  assert.equal(parsed.accountConfirmed, true);
  assert.equal(parsed.installations.length, 1);
  assert.equal(parsed.marketplaces[0]!.origin, 'account');
  const remoteMarketplace = parseCodexInstalled(response([market([plugin({ source: { type: 'local', path: '/tmp/materialized' } })])]), root);
  assert.equal(remoteMarketplace.accountConfirmed, true);
  assert.equal(remoteMarketplace.installations[0]!.localAvailable, false);
});

test('duplicate plugin or marketplace identities fail closed', () => {
  for (const marketplaces of [[market([plugin(), plugin()])], [market(), market()]]) {
    const parsed = parseCodexInstalled(response(marketplaces), root);
    assert.equal(parsed.accountConfirmed, false);
    assert.deepEqual(parsed.installations, []);
    assert.deepEqual(parsed.marketplaces, []);
    assert.match(parsed.warnings.join(' '), /duplicate/);
  }
});

test('rejects bad native identities and unsafe cache path segments without claiming a complete remote inventory', () => {
  for (const overrides of [{ name: '../escape', id: '../escape@new-account-market' }, { name: '.', id: '.@new-account-market' }, { id: 'different@new-account-market' }, { enabled: 'true' }, { installed: null }, { remotePluginId: {} }, { source: { type: 'unknown' } }, { interface: { displayName: 3 } }]) {
    const parsed = parseCodexInstalled(response([market([plugin(overrides)])]), root);
    assert.equal(parsed.accountConfirmed, false);
    assert.deepEqual(parsed.installations, []);
    assert.equal(parsed.marketplaces[0]!.installedPluginCount, null);
    assert.ok(parsed.warnings.length);
  }
});

test('opaque backend IDs and advertised versions retain punctuation without affecting cache paths', () => {
  const remotePluginId = 'plugins~Plugin_abc/opaque:id';
  const version = 'release 1.2 / build #6+beta';
  const parsed = parseCodexInstalled(response([market([plugin({ remotePluginId, version })])]), root);
  assert.equal(parsed.accountConfirmed, true);
  assert.equal(parsed.installations[0]!.remotePluginId, remotePluginId);
  assert.equal(parsed.installations[0]!.version, version);
  assert.equal(parsed.installations[0]!.path, join(root, 'plugins', 'cache', 'new-account-market', 'opaque-app'));
  const noMetadata = parseCodexInstalled(response([market([plugin({ remotePluginId: null, version: null })])]), root);
  assert.equal(noMetadata.accountConfirmed, true);
});

test('opaque backend metadata rejects empty or oversized values and ASCII control characters', () => {
  for (const overrides of [{ remotePluginId: '' }, { version: '' }, { remotePluginId: 'x'.repeat(513) }, { version: 'x'.repeat(201) }, { remotePluginId: 'Plugin_abc\nsecret' }, { version: '1.2\u0000extra' }, { remotePluginId: 'Plugin_abc\u007f' }]) {
    const parsed = parseCodexInstalled(response([market([plugin(overrides)])]), root);
    assert.equal(parsed.accountConfirmed, false);
    assert.deepEqual(parsed.installations, []);
    assert.ok(parsed.warnings.length);
  }
});

test('unknown malformed marketplace rows and malformed errors do not imply account completeness', () => {
  for (const value of [response([market(), { name: 'broken' }]), response([market()], [{}])]) {
    const parsed = parseCodexInstalled(value, root);
    assert.equal(parsed.accountConfirmed, false);
    assert.equal(parsed.installations.length, 1);
    assert.ok(parsed.warnings.length);
  }
});

test('local marketplace errors remain warnings while explicit valid account evidence stays confirmed', () => {
  const parsed = parseCodexInstalled(response(undefined, [{ marketplacePath: '/tmp/broken-marketplace.json', message: 'Could not read local manifest' }]), root);
  assert.equal(parsed.accountConfirmed, true);
  assert.match(parsed.warnings.join(' '), /Could not read local manifest/);
});

test('unsupported envelopes and excessive inventories fail closed', () => {
  for (const value of [null, {}, { marketplaces: [] }, { marketplaces: [], marketplaceLoadErrors: null }, response(Array.from({ length: 129 }, () => market())), response([market(Array.from({ length: 2001 }, () => plugin({ installed: false })))])]) {
    const parsed = parseCodexInstalled(value, root);
    assert.equal(parsed.accountConfirmed, false);
    assert.deepEqual(parsed.installations, []);
    assert.deepEqual(parsed.marketplaces, []);
    assert.ok(parsed.warnings.length);
  }
  assert.equal(parseCodexInstalled(response(), '../codex').accountConfirmed, false);
});
