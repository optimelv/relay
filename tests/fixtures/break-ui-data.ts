import type { Installation, PackageRecord, ReviewPlan, Snapshot } from '../../src/shared/types';

export const fixtureStates = ['demo', 'worst', 'empty', 'one', '1000', 'account', 'updates'] as const;
export type FixtureState = typeof fixtureStates[number];
export const longRepository = 'https://github.com/northwind-industries-platform-engineers/customer-feedback-enterprise-onboarding-workflows-and-multilingual-accessibility-automation';
export const fixturePath = '/Users/Aleksandra Wiśniewska-Kowalczyk/Documents/Gründung & Produktentwicklung/Q3 Board Deck — FINAL (revised) v12 [approved by legal]/.agents/skills';
export const longError = `Unable to inspect the installation at ${fixturePath}/customer-feedback-enterprise-onboarding-workflows/SKILL.md: the reviewed revision no longer matches the installation. Local edits have been preserved. Restore the source connection or select a different destination before retrying. Reference: https://example.com/workspaces/northwind-industries-platform-engineers/projects/customer-feedback-enterprise-onboarding-workflows?tab=permissions&filter=unresolved`;
const description = ('Review multilingual accessibility, enterprise customer feedback and onboarding workflows for teams in Berlin, Montréal and 東京. Preserve customer-provided Markdown such as **bold**, &amp; and <b>literal labels</b>. ').repeat(10);
const names = ['customer_feedback_enterprise_onboarding_workflows_and_multilingual_accessibility_automation', 'J', '👩🏽‍💻 Produktentwicklung', '王秀英・文書レビュー', 'Đặng Thị Ngọc Hân', 'Aleksandra Wiśniewska-Kowalczyk', 'Identical package', 'Identical package'];
function installation(name: string, index: number, agent: Installation['agent'] = 'codex'): Installation {
  return { id: `fixture-install-${index}-${agent}`, updateState: ['unknown', 'current', 'available', 'modified'][index % 4] as PackageRecord['updateState'], agent, name, description: index % 2 ? '' : description, path: `${fixturePath}/${name}/SKILL.md`, scope: 'user', enabled: index % 3 === 0 ? null : index % 3 === 1, mode: index % 3 === 0 ? undefined : index % 3 === 2 ? 'off' : 'on', source: index % 4 === 1 ? undefined : { repository: longRepository, subpath: name, revision: 'c4e58a7b9'.repeat(4) + '1234' }, version: index % 2 ? undefined : '1.24.0-rc.3+enterprise.20261013', readOnlyReason: index % 4 === 0 ? 'Ownership cannot be established because the original installation receipt was not recorded. Choose the owning agent before changing these files.' : undefined };
}
function pack(name: string, index: number, demo = false): PackageRecord {
  const installs = [installation(demo ? name : names[index % names.length], index), installation(demo ? name : names[index % names.length], index + 100, 'claude')];
  return { id: `fixture-package-${index}`, name, description: demo ? 'Review accessible components and product workflows.' : description, source: index % 4 === 1 ? undefined : demo ? 'https://github.com/relay-qa/skills' : longRepository, sourceCandidates: index % 4 === 1 ? ['https://github.com/northwind-industries-platform-engineers/customer-feedback-enterprise-onboarding', 'https://github.com/multilingual-accessibility-maintainers/customer-feedback-enterprise-onboarding'] : undefined, identityEvidence: index % 4 === 1 ? 'ambiguous' : 'manifest', grouping: 'repository', installations: installs, skillCount: 1, collectionIds: index === 0 ? ['fixture-collection'] : [], updateState: ['unknown', 'current', 'available', 'modified'][index % 4] as PackageRecord['updateState'] };
}
export function makeSnapshot(state: FixtureState, projectId: string | null = null): Snapshot {
  if (state === 'updates') return makeUpdatesSnapshot(projectId);
  if (state === 'account') return makeAccountSnapshot('fresh', projectId);
  const demo = state === 'demo';
  let packages = state === 'empty' ? [] : state === '1000' ? Array.from({ length: 1000 }, (_, i) => pack(`Enterprise workflow package ${String(i + 1).padStart(4, '0')}`, i)) : state === 'one' ? [pack('J', 1)] : Array.from({ length: demo ? 12 : 8 }, (_, i) => pack(demo ? ['academic-writing', 'animation-review', 'browser-testing', 'customer-interviews', 'data-analysis', 'design-systems', 'document-editing', 'frontend-performance', 'github-workflows', 'product-discovery', 'security-review', 'startup-research'][i] : names[i], i, demo));
  if (state === 'worst') {
    packages[0].installations = names.slice(0, 6).flatMap((name, i) => [installation(name, i), installation(name, i + 100, 'claude')]); packages[0].skillCount = 6;
    packages[5].installations = Array.from({ length: 1284 }, (_, i) => installation(`enterprise-workflow-${i + 1}`, i + 200)); packages[5].skillCount = 1284;
    packages[4] = { ...pack('customer-feedback-enterprise-onboarding@northwind-industries-platform-engineers-marketplace', 4), grouping: 'plugin', skillCount: 0, installations: [{ ...installation('customer-feedback-enterprise-onboarding@northwind-industries-platform-engineers-marketplace', 4), scope: 'plugin', pluginId: 'customer-feedback-enterprise-onboarding@northwind-industries-platform-engineers-marketplace', path: `${fixturePath}/plugins/customer-feedback-enterprise-onboarding`, source: undefined }] };
  }
  return { agents: [{ id: 'codex', name: 'Codex', available: true, version: '0.160.0', update: { currentVersion: '0.160.0', latestVersion: '0.162.1', available: true, method: 'npm' } }, { id: 'claude', name: 'Claude Code', available: true, version: '2.1.295' }], packages, selectedProjectId: projectId, projects: [{ id: 'fixture-project', name: demo ? 'Relay QA project' : 'Gründung & Produktentwicklung — Aleksandra Wiśniewska-Kowalczyk', path: fixturePath }], collections: [{ id: 'fixture-collection', name: demo ? 'Design & development' : 'Customer feedback, multilingual accessibility & onboarding', packageIds: packages.length ? [packages[0].id] : [] }], marketplaces: [{ id: 'fixture-marketplace', agent: 'codex', name: demo ? 'Relay QA marketplace' : 'northwind-industries-platform-engineers-and-multilingual-accessibility-marketplace', installedPluginCount: demo ? 1 : 1284, root: fixturePath, source: longRepository }, { id: 'fixture-unavailable', agent: 'claude', name: 'Unavailable source', installedPluginCount: null }], automaticUpdates: { mode: 'off', overrides: {}, lastRun: demo ? undefined : { at: '2026-10-13T08:15:00Z', results: ['blocked', 'error', 'current', 'available', 'updated'].map((status, i) => ({ installationId: `fixture-install-${i}-codex`, name: names[i], status: status as 'blocked', message: i < 2 ? longError : undefined })) } }, warnings: demo ? ['Isolated QA fixture · no personal files or accounts are accessed.'] : [`Isolated QA fixture · ${longError}`], scannedAt: '2026-10-13T08:00:00Z', sourceDiscovery: 'idle' };
}
// Fictional installations for a fully isolated preview/apply/undo update workflow.
export function makeUpdatesSnapshot(projectId: string | null = null): Snapshot {
  const snapshot = makeSnapshot('demo', projectId);
  const repository = 'https://github.com/relay-fixture-lab/workflow-skills';
  const install = (name: string, agent: Installation['agent'], source = true): Installation => ({
    id: `fixture-update-${name}-${agent}`, agent, name, description: 'Fictional update workflow fixture.',
    path: `/fixture/relay/${agent}/skills/${name}/SKILL.md`, scope: 'user', enabled: true, mode: 'on',
    ...(source ? { source: { repository, subpath: `skills/${name}`, revision: '1'.repeat(40) } } : {}),
  });
  const available = [install('workflow-review', 'codex'), install('workflow-review', 'claude')];
  const modified = install('local-notes', 'codex');
  const matched = { ...install('source-match', 'claude', false), adoptableSource: { repository, subpath: 'skills/source-match', revision: '1'.repeat(40) } }; // Isolated verified-receipt fixture; package matches alone are never adoptable.
  const pluginId = 'fixture-design-tools@relay-fixture-lab';
  const owner: Installation = { ...install(pluginId, 'claude', false), scope: 'plugin', pluginScope: 'user', pluginId, path: '/fixture/relay/claude/plugins/fixture-design-tools', version: '1.0.0' };
  const bundled = ['layout-review', 'motion-review'].map(name => ({ ...install(name, 'claude', false), scope: 'plugin' as const, pluginScope: 'user' as const, pluginId, path: `${owner.path}/skills/${name}/SKILL.md` }));
  const stale: Installation = { ...install('fixture-account-tools@relay-fixture-lab', 'codex', false), scope: 'plugin', pluginOrigin: 'account', pluginId: 'fixture-account-tools@relay-fixture-lab', remotePluginId: 'fixture-account-remote', localAvailable: false, path: 'codex-account://fixture-account-remote', enabled: null, mode: undefined, staleAt: '2026-10-23T08:00:00Z', readOnlyReason: 'Fixture account inventory is stale. Refresh before changing this installation.' };
  const record = (id: string, name: string, installations: Installation[], updateState: PackageRecord['updateState']): PackageRecord => ({ id, name, description: 'Fictional update workflow fixture.', installations: installations.map(item => ({ ...item, updateState: item.updateState ?? updateState })), updateState, grouping: 'repository', skillCount: 1, collectionIds: [] });
  snapshot.packages = [
    { ...record('fixture-update-available', 'workflow-review', available, 'available'), source: repository, identityEvidence: 'manifest' },
    { ...record('fixture-update-modified', 'local-notes', [modified, { ...install('local-notes', 'claude'), updateState: 'available' }], 'modified'), source: repository, identityEvidence: 'manifest' },
    { ...record('fixture-update-matched', 'source-match', [matched], 'available'), source: repository, identityEvidence: 'payload-match' },
    { ...record('fixture-update-native', pluginId, [owner, ...bundled], 'unknown'), grouping: 'plugin', skillCount: bundled.length },
    { ...record('fixture-update-account', stale.name, [stale], 'unknown'), grouping: 'plugin', skillCount: 0 },
  ];
  snapshot.collections = [];
  snapshot.marketplaces = [{ id: 'fixture-update-marketplace', agent: 'claude', name: 'Relay fixture lab', installedPluginCount: 1, root: '/fixture/relay/claude/plugins' }, { id: 'fixture-update-account-marketplace', agent: 'codex', name: 'Fixture account inventory', origin: 'account', installedPluginCount: 1, staleAt: stale.staleAt }];
  snapshot.codexAccountInventory = { status: 'stale', confirmedAt: stale.staleAt };
  snapshot.automaticUpdates = { mode: 'off', overrides: {} };
  snapshot.warnings = ['Isolated update fixtures · fictional paths and sources. No native writes, account access or network updates.'];
  return snapshot;
}
export const accountFixtureStages = ['fresh', 'stale', 'recovered', 'removed'] as const;
export function makeAccountSnapshot(stage: typeof accountFixtureStages[number], projectId: string | null = null): Snapshot {
  const snapshot = makeSnapshot('demo', projectId);
  const stale = stage === 'stale';
  const confirmedAt = stage === 'fresh' || stale ? '2026-10-13T08:00:00Z' : '2026-10-14T09:30:00Z';
  const accountInstallation: Installation = { id: 'fixture-account-install', agent: 'codex', name: 'qa-account-tools@relay-qa', description: 'Isolated account inventory fixture.', path: 'codex-account://fixture-account-tools', scope: 'plugin', pluginOrigin: 'account', pluginId: 'qa-account-tools@relay-qa', remotePluginId: 'fixture-remote-account-tools', localAvailable: false, enabled: stale ? null : stage === 'fresh', mode: stale ? undefined : stage === 'fresh' ? 'on' : 'off', staleAt: stale ? confirmedAt : undefined, readOnlyReason: stale ? 'Account inventory could not be confirmed. Refresh before changing this installation.' : undefined };
  snapshot.packages = [pack('qa-local-tools', 2, true), ...(stage === 'removed' ? [] : [{ id: 'fixture-account-package', name: accountInstallation.name, description: accountInstallation.description, grouping: 'plugin' as const, installations: [accountInstallation], skillCount: 0, collectionIds: [], updateState: 'unknown' as const }])];
  snapshot.marketplaces = [{ id: 'fixture-account-marketplace', agent: 'codex', name: 'Relay QA account marketplace', origin: 'account', installedPluginCount: stage === 'removed' ? 0 : 1, staleAt: stale ? confirmedAt : undefined }];
  snapshot.codexAccountInventory = { status: stale ? 'stale' : 'fresh', confirmedAt };
  snapshot.scannedAt = '2026-10-14T10:00:00Z';
  snapshot.warnings = [`Isolated QA fixture · account stage: ${stage}. Refresh library advances fresh → stale → recovered → removed. No native files or accounts are accessed.`];
  return snapshot;
}
export function makePlan(state: FixtureState, kind: ReviewPlan['kind'] = 'install'): ReviewPlan {
  const demo = state === 'demo';
  const size = state === 'empty' ? 0 : state === '1000' ? 1000 : state === 'one' ? 1 : demo ? 2 : 8;
  return { id: '0e1a7823-e818-4de1-b149-cd5ca2fccd28', kind, agent: 'codex', title: demo ? 'Install QA skills' : `Install customer-feedback-enterprise-onboarding-workflows-and-multilingual-accessibility-automation`, summary: demo ? 'Isolated fixture plan. Review two skills.' : `Review the public package maintained by Aleksandra Wiśniewska-Kowalczyk before installing it. ${longError}`, scopeLabel: demo ? 'Personal · Codex' : fixturePath, revision: 'e'.repeat(40), canApply: state !== 'empty', warnings: demo ? [] : [longError, 'Existing skill names conflict with this source. Conflicting items remain unavailable; choosing another scope preserves the installed files.'], items: Array.from({ length: size }, (_, i) => ({ id: `fixture-item-${i}`, name: demo ? ['qa-accessibility', 'qa-motion'][i] : names[i % names.length] + (i >= 8 ? `-${i + 1}` : ''), description: i % 2 ? '' : demo ? 'Verify the isolated workflow.' : description, destination: `${fixturePath}/${names[i % names.length]}/SKILL.md`, conflict: !demo && state !== 'one' && i % 3 === 0 })), changes: [{ path: `${fixturePath}/customer-feedback-enterprise-onboarding-workflows-and-multilingual-accessibility-automation/SKILL.md`, status: 'added', after: '# Multilingual accessibility\n\n**bold** &amp; <b>literal labels</b>\n' }, { path: `${fixturePath}/Q3 Board Deck — FINAL (revised) v12 [approved by legal].png`, status: 'modified', binary: true }] };
}
