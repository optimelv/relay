import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { findHistoricalSkillRevision, getRepositoryUpstream, searchRepositoryCandidates } from '../server/github-discovery.js';

const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const repository = 'https://github.com/example/skills';
const path = 'skills/public-skill/SKILL.md';
const sha = 'a'.repeat(40); const previous = 'b'.repeat(40);
const body = Buffer.from('---\nname: public-skill\n---\nPublic bytes\n');
const hash = createHash('sha256').update(body).digest('hex');

test('repository search uses fixed unauthenticated endpoint and only clean public candidates', async () => {
  const results = await searchRepositoryCandidates('public-skill', { fetch: async (url, init) => {
    assert.equal(url.origin, 'https://api.github.com'); assert.equal(url.pathname, '/search/repositories');
    assert.deepEqual([...url.searchParams], [['q', 'public-skill in:name'], ['per_page', '5']]);
    assert.equal(init.redirect, 'error'); assert.equal(new Headers(init.headers).has('authorization'), false);
    return response({ items: [{ private: false, html_url: repository }, { private: true, html_url: 'https://github.com/private/repo' }, { html_url: repository }, { private: false, html_url: 'https://attacker.test/a/b' }, { private: false, html_url: `${repository}?token=secret` }] });
  } });
  assert.deepEqual(results, [repository]);
});

test('nonfork metadata preserves the same public repository', async () => {
  assert.equal(await getRepositoryUpstream(repository, { fetch: async (url, init) => {
    assert.equal(String(url), 'https://api.github.com/repos/example/skills');
    assert.equal(init.redirect, 'error'); assert.equal(init.body, undefined);
    assert.equal(new Headers(init.headers).has('authorization'), false);
    return response({ private: false, fork: false, html_url: repository });
  } }), repository);
});

test('fork metadata identifies the ultimate public source instead of its immediate parent', async () => {
  assert.equal(await getRepositoryUpstream(repository, { fetch: async () => response({ private: false, fork: true, html_url: repository, parent: { private: false, html_url: 'https://github.com/intermediate/skills' }, source: { private: false, html_url: 'https://github.com/Original/Skills' } }) }), 'https://github.com/original/skills');
});

test('upstream lookup rejects private, mismatched, malformed and failed metadata', async () => {
  for (const value of [null, {}, { private: true, fork: false, html_url: repository }, { private: false, fork: 'false', html_url: repository }, { private: false, fork: false, html_url: 'https://github.com/other/skills' }, { private: false, fork: true, html_url: repository }, { private: false, fork: true, html_url: repository, source: { private: true, html_url: 'https://github.com/upstream/skills' } }, { private: false, fork: true, html_url: repository, source: { private: false, html_url: 'https://attacker.test/upstream/skills' } }]) await assert.rejects(getRepositoryUpstream(repository, { fetch: async () => response(value) }), /Invalid|does not match|clean public/);
  await assert.rejects(getRepositoryUpstream(repository, { fetch: async () => response({}, 404) }), /HTTP 404/);
  await assert.rejects(getRepositoryUpstream(repository, { timeoutMs: 5, fetch: async () => new Promise<Response>(() => undefined) }), /timed out/);
});

const publicHtml = (repo: string, parent?: string) => `<meta property="og:url" content="${repo}"><span data-testid="repo-visibility-label">Public</span>${parent ? `<span data-testid="fork-parent"><span>forked from </span><a href="${parent}">parent</a></span>` : ''}`;

test('rate-limited API falls back to public HTML and follows bounded fork parents', async () => {
  const upstream = 'https://github.com/upstream/skills'; const original = 'https://github.com/original/skills'; const requested: string[] = [];
  assert.equal(await getRepositoryUpstream(repository, { fetch: async (url, init) => {
    requested.push(String(url)); assert.equal(init.redirect, 'error'); assert.equal(init.body, undefined); assert.equal(new Headers(init.headers).has('authorization'), false);
    if (url.hostname === 'api.github.com') return response({}, 403);
    assert.equal(url.hostname, 'github.com'); assert.equal(new Headers(init.headers).get('accept'), 'text/html');
    return new Response(publicHtml(String(url), String(url) === repository ? '/upstream/skills' : String(url) === upstream ? '/original/skills' : undefined));
  } }), original);
  assert.deepEqual(requested, ['https://api.github.com/repos/example/skills', repository, upstream, original]);
});

test('public nonfork HTML proves self when the API fails', async () => {
  assert.equal(await getRepositoryUpstream(repository, { fetch: async url => url.hostname === 'api.github.com' ? response({}, 403) : new Response(publicHtml(repository)) }), repository);
});

test('HTML fallback fails closed for missing public identity, malformed containers and foreign links', async () => {
  for (const html of [publicHtml('https://github.com/foreign/skills'), publicHtml(repository).replace('Public', 'Private'), publicHtml(repository).replace('og:url', 'og:title'), publicHtml(repository, 'https://attacker.test/source/skills'), publicHtml(repository, '//attacker.test/source/skills'), `${publicHtml(repository)}<span data-testid="fork-parent">forked from</span>`, `${publicHtml(repository)}<span data-testid="fork-parent"><a href="/upstream/skills">parent</a>`, publicHtml(repository, '/example/skills')]) {
    await assert.rejects(getRepositoryUpstream(repository, { fetch: async url => url.hostname === 'api.github.com' ? response({}, 403) : new Response(html) }), /Invalid|does not match|clean public|cycle/);
  }
  await assert.rejects(getRepositoryUpstream(repository, { fetch: async url => url.hostname === 'api.github.com' ? response({}, 403) : new Response('x'.repeat(1024 * 1024 + 1)) }), /exceeded/);
  await assert.rejects(getRepositoryUpstream(repository, { fetch: async url => url.hostname === 'api.github.com' ? response({}, 403) : new Response(publicHtml(String(url), `/parent-${url.pathname.split('/')[1]}/skills`)) }), /five parents/);
});

test('historical search bounds commits and compares downloaded raw bytes without uploading hashes or bodies', async () => {
  const requests: string[] = [];
  const found = await findHistoricalSkillRevision(repository, path, [hash], { fetch: async (url, init) => {
    requests.push(String(url)); assert.equal(init.redirect, 'error'); assert.equal(init.body, undefined);
    assert.equal(String(url).includes(hash), false); assert.equal(String(url).includes('Public bytes'), false);
    assert.equal(new Headers(init.headers).has('authorization'), false);
    if (url.hostname === 'api.github.com') {
      assert.equal(url.pathname, '/repos/example/skills/commits');
      assert.deepEqual([...url.searchParams], [['path', path], ['per_page', '10']]);
      return response([{ sha }, { sha: previous }]);
    }
    assert.equal(url.hostname, 'raw.githubusercontent.com');
    return new Response(url.pathname.includes(previous) ? body : 'newer content');
  } });
  assert.equal(found, previous); assert.equal(requests.length, 3);
});

test('invalid inputs never make a network request', async () => {
  const options = { fetch: async () => { throw new Error('unexpected network'); } };
  for (const query of ['x', '../skill', 'a b', 'x'.repeat(101)]) await assert.rejects(searchRepositoryCandidates(query, options), /safe slug/);
  for (const repo of ['git@github.com:example/skills', `${repository}.git`, `${repository}/tree/main`, 'https://user:pass@github.com/example/skills', 'https://github.com/example/..']) await assert.rejects(findHistoricalSkillRevision(repo, path, [hash], options), /clean public/);
  for (const skillPath of ['/SKILL.md', '../SKILL.md', 'skills/../SKILL.md', 'SKILL.md?token=x', 'README.md', `${'x'.repeat(301)}/SKILL.md`]) await assert.rejects(findHistoricalSkillRevision(repository, skillPath, [hash], options), /safe repository/);
  for (const hashes of [[], ['bad'], [hash, hash, hash, hash, hash]]) await assert.rejects(findHistoricalSkillRevision(repository, path, hashes, options), /SHA256/);
});

test('empty valid responses and unmatched public bytes produce no identity', async () => {
  assert.deepEqual(await searchRepositoryCandidates('skill', { fetch: async () => response({ items: [] }) }), []);
  assert.equal(await findHistoricalSkillRevision(repository, path, [hash], { fetch: async () => response([]) }), undefined);
  assert.equal(await findHistoricalSkillRevision(repository, path, [hash], { fetch: async url => url.hostname === 'api.github.com' ? response([{ sha }]) : new Response('different') }), undefined);
});

test('malformed responses, oversized bodies and HTTP failures are reported', async () => {
  for (const value of [{}, { items: Array(6).fill({ private: false, html_url: repository }) }, { items: [null] }]) await assert.rejects(searchRepositoryCandidates('skill', { fetch: async () => response(value) }), /Invalid|too many/);
  await assert.rejects(searchRepositoryCandidates('skill', { fetch: async () => new Response('{broken') }), /JSON/);
  await assert.rejects(searchRepositoryCandidates('skill', { fetch: async () => new Response('x'.repeat(1024 * 1024 + 1)) }), /exceeded/);
  for (const value of [{}, [{ sha: 'bad' }], Array(11).fill({ sha })]) await assert.rejects(findHistoricalSkillRevision(repository, path, [hash], { fetch: async () => response(value) }), /schema/);
  await assert.rejects(findHistoricalSkillRevision(repository, path, [hash], { fetch: async url => url.hostname === 'api.github.com' ? response([{ sha }]) : new Response('x'.repeat(256 * 1024 + 1)) }), /exceeded/);
  for (const status of [404, 503]) await assert.rejects(searchRepositoryCandidates('skill', { fetch: async () => response({}, status) }), new RegExp(`HTTP ${status}`));
  await assert.rejects(findHistoricalSkillRevision(repository, path, [hash], { fetch: async url => url.hostname === 'api.github.com' ? response([{ sha }]) : response({}, 404) }), /HTTP 404/);
  await assert.rejects(searchRepositoryCandidates('skill', { fetch: async () => { throw new Error('offline'); } }), /offline/);
});

test('one timeout bounds ignored aborts and slow streamed responses for the whole call', async () => {
  await assert.rejects(searchRepositoryCandidates('skill', { timeoutMs: 5, fetch: async () => new Promise<Response>(() => undefined) }), /timed out/);
  await assert.rejects(findHistoricalSkillRevision(repository, path, [hash], { timeoutMs: 5, fetch: async url => url.hostname === 'api.github.com' ? response([{ sha }]) : new Response(new ReadableStream({ start() { /* Deliberately stalled public response. */ } })) }), /timed out/);
  await assert.rejects(searchRepositoryCandidates('skill', { timeoutMs: 10_001 }), /timeout/);
});
