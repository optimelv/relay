import assert from 'node:assert/strict';
import test from 'node:test';
import { agentAvailability, installationMode, unknownSkillLibraries } from '../src/lib/availability';
import type { Installation } from '../src/shared/types';

const installation = (id: string, path: string, enabled: boolean | null, pluginId?: string): Installation => ({ id, path, enabled, pluginId, agent: 'codex', name: id, description: '', scope: pluginId ? 'plugin' : 'user' });

test('affected-library navigation uses skill state, including stale data, without source or name exceptions', () => {
  const pack = (id: string, rows: Installation[]) => ({ id, name: id, description: '', installations: rows, skillCount: rows.length, collectionIds: [], updateState: 'unknown' as const });
  const unknown = pack('unfamiliar-repo', [installation('x', '/native/x/SKILL.md', null), installation('copy', '/native/y/SKILL.md', null)]);
  const stale = pack('another-name', [{ ...installation('z', '/native/z/SKILL.md', true), staleAt: '2026-10-25T00:00:00Z' }]);
  const certain = pack('known', [installation('yes', 'SKILL.md', true), installation('off', '/native/off/SKILL.md', false)]);
  const tools = pack('tool-only', [installation('root', '/plugins/root', null)]);
  assert.deepEqual(unknownSkillLibraries([unknown, stale, certain, tools]).map(item => item.id), ['unfamiliar-repo', 'another-name']);
});

test('native plugin roots count as installations while their skills stay separate', () => {
  const root = installation('plugin', '/plugins/example', true, 'example@market');
  const result = agentAvailability([root, installation('on', '/plugins/example/on/SKILL.md', true, 'example@market'), installation('off', '/plugins/example/off/SKILL.md', false, 'example@market')]);
  assert.deepEqual(result, { owners: [root], enabled: 1, unknown: 0, bundledSkills: 2 });
});

test('standalone skills retain their individual installation and unknown states', () => {
  const rows = [installation('on', '/skills/on/SKILL.md', true), installation('unknown', '/skills/unknown/SKILL.md', null)];
  assert.deepEqual(agentAvailability(rows), { owners: rows, enabled: 1, unknown: 1, bundledSkills: 0 });
});

test('partial native inventory never treats bundled skills as plugin ownership', () => {
  assert.deepEqual(agentAvailability([installation('child', '/plugins/example/child/SKILL.md', true, 'example@market')]), { owners: [], enabled: 0, unknown: 0, bundledSkills: 1 });
});

test('unknown native enablement requires an explicit mode choice', () => {
  assert.equal(installationMode(installation('unknown', '/plugins/example', null, 'example@market')), null);
  assert.equal(installationMode(installation('on', '/skills/on/SKILL.md', true)), 'on');
  assert.equal(installationMode(installation('off', '/skills/off/SKILL.md', false)), 'off');
  assert.equal(installationMode({ ...installation('manual', '/skills/manual/SKILL.md', true), mode: 'user-invocable-only' }), 'user-invocable-only');
});
