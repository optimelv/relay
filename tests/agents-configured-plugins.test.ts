import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createAgentsAdapter } from '../server/agents.js';

test('configured Codex marketplaces discover ARS-shaped and unknown bundles while ignoring stale caches', async () => {
  const home = await mkdtemp(join(tmpdir(), 'relay-configured-plugins-'));
  const previous = process.env.CODEX_HOME; process.env.CODEX_HOME = join(home, '.codex');
  const plugins = [
    { name: 'ars-codex', marketplaceName: 'ars-codex', version: '3.24.0', enabled: true, skill: 'academic-research-suite' },
    { name: 'unfamiliar-kit', marketplaceName: 'unknown-marketplace', version: '2.0.0', enabled: false, skill: 'unfamiliar-skill' },
  ].map(plugin => ({ ...plugin, pluginId: `${plugin.name}@${plugin.marketplaceName}`, installed: true }));
  const cachedSkill = async (marketplace: string, name: string, version: string, skill: string) => {
    const root = join(process.env.CODEX_HOME!, 'plugins', 'cache', marketplace, name, version);
    await mkdir(join(root, '.codex-plugin'), { recursive: true });
    await writeFile(join(root, '.codex-plugin/plugin.json'), JSON.stringify({ name, version, skills: './skills/' }));
    await mkdir(join(root, 'skills', skill), { recursive: true });
    await writeFile(join(root, 'skills', skill, 'SKILL.md'), `---\nname: ${skill}\ndescription: Isolated plugin fixture\n---\n`);
    return join(root, 'skills', skill, 'SKILL.md');
  };
  try {
    const paths = await Promise.all(plugins.map(plugin => cachedSkill(plugin.marketplaceName, plugin.name, plugin.version, plugin.skill)));
    const workflow = join(dirname(paths[0]!), 'ars', 'deep-research');
    await mkdir(workflow, { recursive: true });
    await writeFile(join(workflow, 'WORKFLOW.md'), 'Bundled router recipe, not a native skill entrypoint.');
    await cachedSkill('ars-codex', 'ars-codex', '3.23.0', 'old-version');
    await cachedSkill('unknown-marketplace', 'removed-kit', '1.0.0', 'removed-skill');
    await cachedSkill('unregistered-market', 'orphan-kit', '1.0.0', 'orphan-skill');
    const adapter = createAgentsAdapter({ home,
      codexSkills: async () => ({ data: [{ skills: [] }] }),
      run: async (command, args) => ({ code: 0, stderr: '', stdout: args[0] === '--version' ? '0.165.0' : command === 'claude' ? '[]' : args[1] === 'marketplace'
        ? JSON.stringify({ marketplaces: plugins.map(plugin => ({ name: plugin.marketplaceName, root: join(home, 'sources', plugin.marketplaceName) })) })
        : JSON.stringify({ installed: [
          ...plugins.filter(plugin => plugin.marketplaceName === args.at(-1)),
          { name: 'removed-kit', marketplaceName: 'unknown-marketplace', pluginId: 'removed-kit@unknown-marketplace', version: '1.0.0', enabled: true, installed: false },
        ], available: [] }) }),
    });
    const initial = await adapter.inventory();
    const children = initial.installations.filter(item => item.path.endsWith('/SKILL.md'));
    assert.deepEqual(children.map(item => item.path).sort(), paths.sort());
    for (const plugin of plugins) {
      const owned = initial.installations.filter(item => item.pluginId === plugin.pluginId);
      assert.equal(owned.length, 2);
      assert.ok(owned.every(item => item.enabled === plugin.enabled && item.readOnlyReason));
      assert.equal(owned.find(item => item.scope === 'plugin')?.version, plugin.version);
      assert.equal(initial.marketplaces?.find(item => item.id === `codex:${plugin.marketplaceName}`)?.installedPluginCount, 1);
    }
    plugins[0]!.installed = false;
    const refreshed = await adapter.inventory();
    assert.ok(!refreshed.installations.some(item => item.pluginId === 'ars-codex@ars-codex'));
    assert.equal(refreshed.marketplaces?.find(item => item.id === 'codex:ars-codex')?.installedPluginCount, 0);
    assert.equal(refreshed.installations.filter(item => item.path.endsWith('/SKILL.md')).length, 1);
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = previous;
    await rm(home, { recursive: true, force: true });
  }
});
