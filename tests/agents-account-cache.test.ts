import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAgentsAdapter } from '../server/agents.js';

async function fixture(options: { installed?: boolean; enabled?: boolean; version?: string; manifestName?: string; manifestVersion?: string; manifestSkills?: string; nativeSkill?: boolean; linkManifest?: boolean; linkSkill?: boolean } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'relay-account-cache-')); const codex = join(home, '.codex');
  const previous = process.env.CODEX_HOME; process.env.CODEX_HOME = codex;
  const pluginId = 'kit@account-market'; const version = options.version || '1.0.0';
  const root = join(codex, 'plugins/cache/account-market/kit/1.0.0');
  await mkdir(join(root, '.codex-plugin'), { recursive: true });
  const manifest = join(root, '.codex-plugin/plugin.json');
  const body = JSON.stringify({ name: options.manifestName || 'kit', version: options.manifestVersion || '1.0.0', skills: options.manifestSkills || './skills/' });
  if (options.linkManifest) { const external = join(home, 'external-manifest.json'); await writeFile(external, body); await symlink(external, manifest); } else await writeFile(manifest, body);
  for (const name of ['one', 'two']) { await mkdir(join(root, 'skills', name), { recursive: true }); await writeFile(join(root, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: Verified fixture\n---\nContent`); }
  if (options.linkSkill) { const path = join(root, 'skills/two/SKILL.md'); await rm(path); const external = join(home, 'external-skill.md'); await writeFile(external, '---\nname: outside\n---'); await symlink(external, path); }
  const adapter = createAgentsAdapter({ home,
    run: async (_command, args) => ({ code: 0, stderr: '', stdout: args[0] === '--version' ? '1.0.0' : args[1] === 'marketplace' ? '{"marketplaces":[]}' : '{"installed":[]}' }),
    codexSkills: async () => ({ data: [{ skills: options.nativeSkill ? [{ name: 'one', path: join(root, 'skills/one/SKILL.md'), scope: 'user', enabled: true, pluginId }] : [] }] }),
    codexInstalled: async () => ({ marketplaceLoadErrors: [], marketplaces: [{ name: 'account-market', path: null, plugins: [{ id: pluginId, name: 'kit', remotePluginId: 'Plugin_backend', source: { type: 'remote' }, version, installed: options.installed !== false, enabled: options.enabled !== false, interface: null }] }] }),
  });
  return { adapter, pluginId, root, cleanup: async () => { if (previous === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = previous; await rm(home, { recursive: true, force: true }); } };
}

test('authoritatively installed account plugin displays exact validated cache skills when native listing omits them', async () => {
  const f = await fixture();
  try {
    const result = await f.adapter.inventory(); const children = result.installations.filter(item => item.path.endsWith('SKILL.md'));
    assert.equal(children.length, 2); assert.ok(children.every(item => item.pluginId === f.pluginId && item.pluginOrigin === 'account' && item.readOnlyReason && !item.source));
    assert.ok(children.every(item => item.enabled === null));
    assert.ok(result.warnings.some(warning => warning.includes('native skill visibility')));
    assert.equal(result.installations.find(item => item.scope === 'plugin')?.localAvailable, true);
  } finally { await f.cleanup(); }
});

test('native account skill rows retain authority and are deduplicated against validated cache files', async () => {
  const f = await fixture({ nativeSkill: true });
  try { const result = await f.adapter.inventory(); const children = result.installations.filter(item => item.path.endsWith('SKILL.md')); assert.equal(children.length, 2); assert.equal(children.find(item => item.name === 'one')?.enabled, true); assert.equal(children.find(item => item.name === 'two')?.enabled, null); } finally { await f.cleanup(); }
});

test('uninstalled, mismatched, unsafe and unsupported account caches never acquire native ownership', async () => {
  for (const options of [{ installed: false }, { manifestName: 'other' }, { manifestVersion: '2.0.0' }, { version: '../1.0.0' }, { manifestSkills: '../external' }, { linkManifest: true }]) {
    const f = await fixture(options); try { const result = await f.adapter.inventory(); assert.equal(result.installations.filter(item => item.path.endsWith('SKILL.md')).length, 0); } finally { await f.cleanup(); }
  }
});

test('disabled installed account plugins keep fallback children disabled and symlinked skill files stay excluded', async () => {
  const f = await fixture({ enabled: false, linkSkill: true });
  try { const result = await f.adapter.inventory(); const children = result.installations.filter(item => item.path.endsWith('SKILL.md')); assert.equal(children.length, 1); assert.equal(children[0]?.enabled, false); } finally { await f.cleanup(); }
});
