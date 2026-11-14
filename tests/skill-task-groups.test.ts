import assert from 'node:assert/strict';
import test from 'node:test';
import { groupSkillsByTask } from '../src/lib/skill-task-groups.js';
import type { Installation } from '../src/shared/types.js';
const item = (name: string, tags?: string[], generatedAt = '2026-10-25T12:00:00Z'): Installation => ({ id: name, name, description: '', path: '/native/SKILL.md', enabled: true, agent: 'codex', scope: 'user', ...(tags ? { classification: { topics: ['research'], tags, provider: 'codex', generatedAt } } : {}) });
test('unseen task tags create groups without skill or repository mappings and never duplicate skills', () => {
  const groups = groupSkillsByTask([
    ['q7', [item('q7', ['Ocean sampling', 'Research']), { ...item('q7', ['Ocean sampling']), agent: 'claude' }]],
    ['z9', [item('z9', ['Ocean sampling'])]],
    ['k2', [item('k2', ['Ceramic dating'])]],
    ['unknown', [item('unknown')]],
  ]);
  assert.deepEqual(groups.map(group => [group.task, group.skills.length]), [['Ocean sampling', 2], ['Ceramic dating', 1], ['Other skills', 1]]);
  assert.equal(groups.flatMap(group => group.skills).length, 4);
});
test('new classifications move skills automatically and newest installation evidence wins regardless of order', () => {
  const old = item('unseen', ['Research'], '2026-10-24T12:00:00Z');
  const updated = item('unseen', ['Artifact conservation']);
  for (const copies of [[old, updated], [updated, old]]) assert.equal(groupSkillsByTask([['unseen', copies]])[0].task, 'Artifact conservation');
  assert.equal(groupSkillsByTask([['unseen', [{ ...updated, classification: { ...updated.classification!, tags: [] } }]]])[0].task, 'Other skills');
});
test('content-based fallback works before agent classification; explicit uncertainty stays unassigned', () => {
  const original = { ...item('x1'), description: 'Review keyboard navigation and screen reader accessibility.' };
  assert.equal(groupSkillsByTask([['x1', [original]]])[0].task, 'Accessibility');
  assert.equal(groupSkillsByTask([['x1', [{ ...original, classification: { topics: [], tags: [], provider: 'codex', generatedAt: '2026-10-25T12:00:00Z' } }]]])[0].task, 'Other skills');
  assert.deepEqual(groupSkillsByTask([]), []);
});
