import assert from 'node:assert/strict';
import test from 'node:test';
import { createSkillsCatalog, matchesCatalogSkill } from '../server/catalog.js';

const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const skill = { id: 'emilkowalski/skills/break-ui', source: 'emilkowalski/skills', skillId: 'break-ui', name: 'break-ui', installs: 22248 };

test('uses only the fixed public skills.sh search endpoint and returns bounded validated cards', async () => {
  let requested: URL | undefined; let redirect: RequestRedirect | undefined;
  const catalog = createSkillsCatalog({ fetch: async (url, init) => { requested = url; redirect = init.redirect; return response({ skills: [skill] }); } });
  const results = await catalog.searchSkills({ query: ' break-ui ', limit: 1 });
  assert.equal(requested?.origin, 'https://skills.sh');
  assert.equal(requested?.pathname, '/api/search');
  assert.deepEqual([...requested!.searchParams.entries()], [['q', 'break-ui'], ['limit', '1']]);
  assert.equal(redirect, 'error');
  assert.deepEqual(results, [{ ...skill, url: 'https://skills.sh/emilkowalski/skills/break-ui', repository: 'https://github.com/emilkowalski/skills' }]);
});

test('rejects invalid requests, non-success, oversized and malformed API responses', async () => {
  const catalog = createSkillsCatalog({ fetch: async () => response({ skills: [skill] }) });
  await assert.rejects(catalog.searchSkills({ query: 'x' }), /2–200/);
  await assert.rejects(catalog.searchSkills({ query: 'valid', limit: 21 }), /1 to 20/);
  await assert.rejects(createSkillsCatalog({ fetch: async () => response({}, 503) }).searchSkills({ query: 'valid' }), /HTTP 503/);
  await assert.rejects(createSkillsCatalog({ fetch: async () => ({ ok: true, status: 200, text: async () => '{not json' }) }).searchSkills({ query: 'valid' }), /Invalid skills\.sh search response/);
  await assert.rejects(createSkillsCatalog({ fetch: async () => ({ ok: true, status: 200, text: async () => 'x'.repeat(1_000_001) }) }).searchSkills({ query: 'valid' }), /1 MB/);
  assert.deepEqual(await createSkillsCatalog({ fetch: async () => response({ skills: [{ ...skill, source: 'https://attacker.invalid' }] }) }).searchSkills({ query: 'valid' }), []);
  assert.deepEqual(await createSkillsCatalog({ fetch: async () => response({ skills: [{ ...skill, id: 'emilkowalski/skills/not-break-ui' }] }) }).searchSkills({ query: 'valid' }), []);
  assert.equal((await createSkillsCatalog({ fetch: async () => response({ skills: [{ source: 'smithery.ai', id: 'foreign' }, skill] }) }).searchSkills({ query: 'valid' }))[0]?.repository, 'https://github.com/emilkowalski/skills');
});

test('aborts a slow search and matches catalog provenance without display-name guesses', async () => {
  await assert.rejects(createSkillsCatalog({ timeoutMs: 5, fetch: async () => new Promise(() => undefined) }).searchSkills({ query: 'valid' }), /timed out/);
  const catalog = createSkillsCatalog({ timeoutMs: 5, fetch: async (_url, init) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))) });
  await assert.rejects(catalog.searchSkills({ query: 'valid' }), /timed out/);
  const slowBody = createSkillsCatalog({ timeoutMs: 5, fetch: async () => ({ ok: true, status: 200, text: async () => new Promise<string>(() => undefined) }) });
  await assert.rejects(slowBody.searchSkills({ query: 'valid' }), /timed out/);
  assert.equal(matchesCatalogSkill({ repository: 'https://github.com/emilkowalski/skills.git', skillPath: 'skills/break-ui/SKILL.md' }, skill), true);
  assert.equal(matchesCatalogSkill({ repository: 'https://github.com/emilkowalski/skills', skillPath: 'skills/break-ui/SKILL.md' }, { ...skill, skillId: 'different' }), false);
  const renamedCard = { ...skill, name: 'A misleading display name' };
  assert.equal(matchesCatalogSkill({ repository: 'https://github.com/emilkowalski/skills', skillPath: 'skills/break-ui/SKILL.md' }, renamedCard), true);
});
