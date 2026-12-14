import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { UpdatesList } from '../src/components/UpdatesList.js';
import { updateInstallations, updateUnavailableReason } from '../src/lib/update-availability.js';
import type { Installation, PackageRecord } from '../src/shared/types.js';

const installation = (id: string, overrides: Partial<Installation> = {}): Installation => ({ id, name: id, description: '', agent: 'codex', enabled: true, scope: 'user', path: `/native/${id}/SKILL.md`, source: { repository: 'https://github.com/example/skills', subpath: id, revision: '1234567890' }, ...overrides });
const library = (...installations: Installation[]): PackageRecord => ({ id: 'library', name: 'example/skills', description: '', source: 'https://github.com/example/skills', installations, skillCount: installations.length, collectionIds: [], updateState: 'available' });
const show = (pack: PackageRecord, overrides: Partial<Parameters<typeof UpdatesList>[0]> = {}) => renderToStaticMarkup(createElement(UpdatesList, { packages: [pack], disabled: false, actionBusy: null, onUpdate() {}, onInspect() {}, ...overrides }));

const reviewButtons = (html: string) => html.match(/<button[^>]*aria-label="Review update[^>]*>/g) || [];

test('recent undo actions identify the affected agent and scope even for identical names', () => {
  const pack = library(installation('one'));
  const recent = (['Personal', 'Project / Atlas'] as const).map(scope => ({
    name: 'same-name', agent: 'codex' as const, scope, kind: 'remove' as const, undoId: scope, at: '2026-01-01T00:00:00Z',
  }));
  const html = show(pack, { recent, onUndo() {} });
  assert.match(html, /aria-label="Undo remove of same-name in Codex, Personal"/);
  assert.match(html, /aria-label="Undo remove of same-name in Codex, Project \/ Atlas"/);
  assert.doesNotMatch(show(pack, { recent, agent: 'claude', onUndo() {} }), /Recent changes/);
});

test('available libraries expose review for each recorded installation with its real agent and scope; native paths stay in the inspector', () => {
  const user = installation('one');
  const project = installation('two', { agent: 'claude', scope: 'project', projectPath: '/work/project' });
  const pack = library(user, project);
  const html = show(pack);
  assert.match(html, /Updates available/);
  assert.match(html, /Review update for one in Codex, Personal/);
  assert.match(html, /Review update for two in Claude Code, Project \/ project/);
  assert.doesNotMatch(html, /\/native\/one\/SKILL.md/);
  assert.doesNotMatch(html, /\/native\/two\/SKILL.md/);
  assert.equal(reviewButtons(html).length, 2);
  assert.ok(reviewButtons(html).every(button => !button.includes('disabled=""')));
  assert.deepEqual(updateInstallations(pack, 'claude'), [project]);
  const filtered = show(pack, { agent: 'claude' });
  assert.equal(reviewButtons(filtered).length, 1);
  assert.doesNotMatch(filtered, /Review update for one/);
});

test('local changes have a separate state and keep replacement protection explicit', () => {
  const html = show({ ...library(installation('edited')), updateState: 'modified' });
  assert.match(html, /Local changes/);
  assert.match(html, /block replacement/);
  assert.match(html, /Local edits are preserved/);
  assert.match(html, /Run a check to look for skill updates/);
  assert.doesNotMatch(html, /Ready for review/);
  assert.match(html, /<details class="updates-group modified">/);
  assert.equal(reviewButtons(html).length, 1, 'Inspection still uses the backend review, which blocks overwriting local changes');
});

test('stale, read-only and missing installation provenance never expose mutable update actions', () => {
  const stale = installation('stale', { staleAt: '2026-10-23T12:00:00Z' });
  const missing = installation('missing', { source: undefined });
  const immutable = installation('protected', { readOnlyReason: 'This installation is a symlink.' });
  const html = show(library(stale, missing, immutable));
  assert.equal(reviewButtons(html).length, 0);
  assert.match(html, /Refresh the library/);
  assert.match(html, /recorded installation source is required/);
  assert.match(html, /This installation is a symlink/);
  assert.ok(updateUnavailableReason(missing), 'Package-level repository metadata is not installation provenance');
});

test('native and account plugin owners appear once, with clear native update ownership', () => {
  const codex = installation('codex-plugin', { scope: 'plugin', pluginId: 'example@market', path: '/plugins/codex/example' });
  const child = installation('bundled', { scope: 'plugin', pluginId: codex.pluginId, path: '/plugins/codex/example/bundled/SKILL.md' });
  const claude = installation('claude-plugin', { agent: 'claude', scope: 'plugin', pluginScope: 'project', pluginId: 'example@market', path: '/plugins/claude/example' });
  const account = installation('account', { scope: 'plugin', pluginId: 'account', pluginOrigin: 'account', remotePluginId: 'remote', localAvailable: false });
  // Account roots use their native installation identifier, rather than a bundled SKILL.md path.
  account.path = 'account:remote';
  const pack = library(codex, child, claude, account);
  assert.deepEqual(updateInstallations(pack), [codex, claude, account]);
  const html = show(pack);
  assert.equal(reviewButtons(html).length, 0);
  assert.doesNotMatch(html, /<b>bundled<\/b>/);
  assert.match(html, /Updates managed by Codex/);
  assert.match(html, /Updates managed by Claude Code/);
  assert.match(html, /Updates managed by your Codex account/);
  assert.match(html, /Codex account/);
  assert.match(html, /Project plugin/);
  assert.match(show(pack, { projectName: 'Atlas' }), /Project plugin \/ Atlas/);
  assert.match(show(library({ ...claude, pluginScope: 'local' }), { projectName: 'Atlas' }), /Local plugin \/ Atlas/);
  assert.doesNotMatch(show(library(child)), /Review update for bundled/);
  assert.ok(updateUnavailableReason(installation('managed', { scope: 'managed' })));
  assert.ok(updateUnavailableReason(installation('plugin-owned', { pluginId: 'example@market' })), 'Plugin ownership blocks replacement even when scope is inconsistent');
});

test('busy or disabled lists keep every review action disabled', () => {
  const pack = library(installation('one'), installation('two'));
  for (const state of [{ disabled: true }, { actionBusy: 'one' }]) {
    const html = show(pack, state);
    assert.ok(reviewButtons(html).every(button => button.includes('disabled=""')));
  }
  assert.match(show(pack, { actionBusy: 'one' }), /Preparing review…/);
  assert.equal(show({ ...pack, updateState: 'current' }).includes('Review update'), false);
});


test('package summaries stay compact while installation actions remain in collapsed details', () => {
  const html = show(library(...Array.from({ length: 30 }, (_, index) => installation(`skill-${index}`))));
  const header = html.match(/<header class="update-library-header">(.*?)<\/header>/s)?.[1] || '';
  assert.equal((html.match(/class="update-library"/g) || []).length, 1);
  assert.match(header, /30 installations/);
  assert.match(header, /Show installations/);
  assert.doesNotMatch(header, /SKILL.md|skill-0|Manage library/);
  assert.match(html, /class="update-library-details"[^>]*hidden=""/);
  assert.match(html, /aria-label="Show installations for/);
  assert.match(html, /aria-expanded="false"/);
  assert.doesNotMatch(html, /\/native\/skill-29\/SKILL.md/);
  assert.equal(reviewButtons(html).length, 30, 'Each explicit review remains available after expansion');
});

test('a lone update identifies its scope in the header and names the actual skill in details', () => {
  const html = show(library(installation('only-one', { scope: 'project', projectPath: '/work/Atlas' })));
  assert.equal((html.match(/class="installation-scope">Project \/ Atlas</g) || []).length, 1);
  assert.match(html, /<b>only-one<\/b>/);
});

test('a single eligible owner has one direct review action even beside blocked owners', () => {
  const html = show(library(installation('reviewable'), installation('read-only', { readOnlyReason: 'Protected by native ownership.' })));
  assert.equal(reviewButtons(html).length, 1);
  assert.match(html.match(/<header class="update-library-header">(.*?)<\/header>/s)?.[1] || '', /Review update for reviewable/);
  assert.match(html, /Protected by native ownership/);
});


test('mixed owner states appear in both groups with only their own installations', () => {
  const outdated = installation('outdated', { updateState: 'available' });
  const edited = installation('edited', { agent: 'claude', updateState: 'modified' });
  const current = installation('current', { updateState: 'current' });
  const unknown = installation('unchecked', { updateState: 'unknown' });
  const pack = { ...library(outdated, edited, current, unknown), updateState: 'modified' as const };
  assert.deepEqual(updateInstallations(pack, 'all', 'available'), [outdated]);
  assert.deepEqual(updateInstallations(pack, 'all', 'modified'), [edited]);
  const html = show(pack);
  const [available, modified] = html.split('<details class="updates-group modified">');
  assert.match(available, /Review update for outdated in Codex/);
  assert.doesNotMatch(available, /Review update for edited|Review update for current|Review update for unchecked/);
  assert.match(modified, /Review update for edited in Claude Code/);
  assert.doesNotMatch(modified, /Review update for outdated|Review update for current|Review update for unchecked/);
  assert.equal((html.match(/class="update-library"/g) || []).length, 2);
  assert.equal(reviewButtons(html).length, 2);
});

test('agent filters never borrow another agent update state', () => {
  const pack = library(installation('codex-outdated', { updateState: 'available' }), installation('claude-current', { agent: 'claude', updateState: 'current' }));
  const html = show(pack, { agent: 'claude' });
  assert.match(html, /Run a check to look for skill updates/);
  assert.equal(reviewButtons(html).length, 0);
  assert.equal(updateInstallations(pack, 'claude', 'available').length, 0);
  assert.equal(updateInstallations(pack, 'codex', 'available').length, 1);
  const edited = show({ ...pack, installations: [pack.installations[0], { ...pack.installations[1], updateState: 'modified' }] }, { agent: 'claude' });
  assert.match(edited, /Run a check to look for skill updates/);
  assert.match(edited, /Local changes/);
  assert.doesNotMatch(edited, /Review update for codex-outdated/);
});

test('legacy package state applies only when an owner state is absent', () => {
  const legacy = installation('legacy');
  const current = installation('confirmed-current', { updateState: 'current' });
  const unknown = installation('unchecked', { updateState: 'unknown' });
  const pack = library(legacy, current, unknown);
  assert.deepEqual(updateInstallations(pack, 'all', 'available'), [legacy]);
  assert.equal(reviewButtons(show(pack)).length, 1);
  assert.deepEqual(updateInstallations({ ...pack, updateState: 'modified' }, 'all', 'modified'), [legacy]);
});

test('zero successful checks distinguish failed requests from unlinked standalone skills', () => {
  const sourceNeeded = installation('unlinked', { source: undefined, updateState: 'unknown' });
  const html = show(library(sourceNeeded), { check: { checked: 0, unverified: 1, failures: ['upstream unavailable'] } });
  assert.match(html, /No sources verified in the last check/);
  assert.match(html, /Checks failed/);
  assert.match(html, /upstream unavailable/);
  assert.match(html, /Source needed/);
  assert.match(html, /Link source/);
  assert.doesNotMatch(html, /No updates from checked sources/);
});
