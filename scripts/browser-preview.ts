import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage } from 'node:http';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import { callRelay } from '../server/client.js';
import type { AgentUpdater } from '../server/agent-updates.js';
import { createHub } from '../server/hub.js';
import { parseToolRequest, toolDefinitions } from '../server/tools.js';
import type { CatalogSkill } from '../src/shared/types.js';
import type { AgentsAdapter } from '../server/agent-contract.js';
import type { Installation, OperationResult, SkillSource, Snapshot } from '../src/shared/types.js';

// Development transport for the built renderer; native discovery and all writes stay in Relay.
async function main() {
const selfCheck = process.argv.includes('--self-check');
const fixtureMode = selfCheck || process.argv.includes('--fixture');
// Optional latency is limited to disposable UI fixtures; the native preview stays immediate.
const fixtureDelay = fixtureMode && !selfCheck ? z.coerce.number().int().min(0).max(5000).parse(process.env.RELAY_QA_DELAY_MS ?? 0) : 0;
const fixtureCliDelay = fixtureMode && !selfCheck ? z.coerce.number().int().min(0).max(15000).parse(process.env.RELAY_QA_CLI_DELAY_MS ?? 0) : 0;
const port = selfCheck ? 5193 : fixtureMode ? 5192 : z.coerce.number().int().min(1024).max(65535).parse(process.env.RELAY_PREVIEW_PORT ?? 5191);
const origin = `http://127.0.0.1:${port}`;
const nonce = randomBytes(32).toString('hex');
const dist = await realpath(resolve('dist'));
const id = z.string().min(1).max(128);
const optionalProject = id.nullable().optional();
const methodSchemas = {
  searchSkills: z.tuple([toolDefinitions.catalog_search.schema]),
  scan: z.tuple([optionalProject]), chooseProject: z.tuple([]),
  createCollection: z.tuple([z.string().trim().min(1).max(60)]),
  assignCollection: z.tuple([id, id.nullable()]),
  previewInstall: z.tuple([z.object({ url: z.string().max(2048), agent: z.enum(['codex', 'claude']), scope: z.enum(['user', 'project']), projectId: id.optional() }).strict()]),
  previewNativePlugin: z.tuple([z.object({ agent: z.enum(['codex', 'claude']).optional(), pluginId: id, marketplaceSource: z.string().min(1).max(2048).optional() }).strict()]),
  previewAccountPlugin: z.tuple([z.object({ pluginId: z.string().min(3).max(256) }).strict()]),
  previewAction: z.tuple([z.object({ installationId: id, action: z.enum(['update', 'remove', 'mode', 'adopt']), mode: z.enum(['on', 'off', 'name-only', 'user-invocable-only']).optional(), settingScope: z.enum(['user', 'project-local']).optional(), projectId: id.optional(), sourceUrl: z.string().min(1).max(2048).optional() }).strict()]),
  applyPlan: z.tuple([id, z.array(id).max(2000).optional(), z.boolean().optional()]), undo: z.tuple([id]), checkUpdates: z.tuple([]),
  discardPlan: z.tuple([z.uuid()]),
  configureSourceLookup: z.tuple([z.boolean()]),
  configureDescriptions: z.tuple([toolDefinitions.descriptions_configure.schema]),
  configureUpdates: z.tuple([z.object({ mode: z.enum(['off', 'check', 'auto', 'inherit']), installationId: id.optional(), projectId: id.optional() }).strict()]),
  runAutomaticUpdates: z.tuple([]),
  checkAgentUpdates: z.tuple([z.boolean().optional()]), previewAgentUpdate: z.tuple([z.enum(['codex', 'claude'])]),
};
type Method = keyof typeof methodSchemas;
const requestSchema = z.object({ method: z.enum(Object.keys(methodSchemas) as [Method, ...Method[]]), args: z.array(z.unknown()).max(3) }).strict();

async function createFixture() {
  const base = await mkdtemp('/private/tmp/relay-browser-qa-');
  const home = join(base, 'home');
  const dataDir = join(base, 'data');
  const source = join(base, 'source');
  // The fixture process must not inherit custom native agent/state locations.
  process.env.CLAUDE_CONFIG_DIR = join(home, '.claude');
  process.env.XDG_STATE_HOME = join(home, '.local', 'state');
  const skill = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n\n${description}\n\nThis is an isolated Relay browser QA fixture.\n`;
  const seeds = [
    ['academic-writing', 'Plan clear arguments and review academic manuscripts.'],
    ['animation-review', 'Review timing, reduced motion and interface transitions.'],
    ['browser-testing', 'Exercise forms, navigation and interactive workflows.'],
    ['customer-interviews', 'Prepare startup interviews and summarize observed needs.'],
    ['data-analysis', 'Validate datasets and explain business metrics.'],
    ['design-systems', 'Maintain accessible components and consistent visual rules.'],
    ['document-editing', 'Edit documents with source faithful wording.'],
    ['frontend-performance', 'Inspect rendering and loading performance.'],
    ['github-workflows', 'Review pull requests and repository workflows.'],
    ['product-discovery', 'Turn user evidence into small product experiments.'],
    ['security-review', 'Check trust boundaries and local data handling.'],
    ['startup-research', 'Research competitors and practical market questions.'],
  ];
  for (const [index, [name, description]] of seeds.entries()) {
    for (const agent of index % 3 === 0 ? ['codex', 'claude'] : [index % 2 ? 'claude' : 'codex']) {
      const path = join(home, agent === 'codex' ? '.agents' : '.claude', 'skills', name);
      await mkdir(path, { recursive: true }); await writeFile(join(path, 'SKILL.md'), skill(name, description));
    }
  }
  for (const [name, description] of [['qa-accessibility', 'Review keyboard interaction and accessible names.'], ['qa-motion', 'Review short transform and opacity transitions.']]) {
    await mkdir(join(source, name), { recursive: true });
    await writeFile(join(source, name, 'SKILL.md'), skill(name, description));
  }
  await mkdir(join(home, '.codex'), { recursive: true });
  await mkdir(join(home, '.claude'), { recursive: true });
  await writeFile(join(home, '.codex', 'config.toml'), 'fixture_label = "preserve me"\n');
  await writeFile(join(home, '.claude', 'settings.json'), JSON.stringify({ fixtureLabel: 'preserve me' }));
  const cliVersions = { codex: '0.160.0', claude: '2.1.295' };
  const cliLatest = { codex: '0.162.1', claude: '2.1.296' };
  const updates: AgentUpdater = {
    status: () => ({ codex: { currentVersion: cliVersions.codex, latestVersion: cliLatest.codex, available: cliVersions.codex !== cliLatest.codex, method: 'npm', checkedAt: new Date().toISOString() }, claude: { currentVersion: cliVersions.claude, latestVersion: cliLatest.claude, available: cliVersions.claude !== cliLatest.claude, method: 'claude-native', checkedAt: new Date().toISOString() } }),
    check: async () => updates.status(),
    preview: async agent => ({
      pin: cliVersions[agent] !== cliLatest[agent] ? { runtime: { agent, command: join(base, 'fixture-bin', agent), resolvedPath: join(base, 'fixture-npm', agent + '.js'), currentVersion: cliVersions[agent], signature: 'fixture', method: agent === 'codex' ? 'npm' : 'claude-native', channel: 'latest' }, latestVersion: cliLatest[agent] } : undefined,
      view: { kind: 'agent-update', agent, title: `Update ${agent === 'codex' ? 'Codex' : 'Claude Code'}`, summary: 'Isolated QA fixture: simulate a native CLI upgrade.', scopeLabel: join(base, 'fixture-bin', agent), installer: agent === 'codex' ? 'npm (QA fixture)' : 'claude-native (QA fixture)', command: 'Fixture simulation only; no executable will run.', currentVersion: cliVersions[agent], latestVersion: cliLatest[agent], canApply: cliVersions[agent] !== cliLatest[agent], warnings: ['Native CLI updates cannot be undone by Relay.', 'Isolated fixture only: no personal CLI or agent files are upgraded.'] },
    }),
    apply: async pin => { if (fixtureCliDelay) await new Promise(resolve => setTimeout(resolve, fixtureCliDelay)); cliVersions[pin.runtime.agent] = cliLatest[pin.runtime.agent]; return `QA fixture: ${pin.runtime.agent} updated to ${pin.latestVersion}. No native binary was changed.`; },
  };
  const agents: AgentsAdapter = {
    inventory: async (projectPath) => {
      const installations: Installation[] = [];
      for (const agent of ['codex', 'claude'] as const) {
        for (const location of [{ path: home, scope: 'user' as const }, ...(projectPath ? [{ path: projectPath, scope: 'project' as const }] : [])]) {
          const root = join(location.path, agent === 'codex' ? '.agents' : '.claude', 'skills');
          const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
          for (const entry of entries.filter(item => item.isDirectory())) {
            const path = join(root, entry.name, 'SKILL.md');
            const contents = await readFile(path, 'utf8').catch(() => '');
            if (!contents) continue;
            const settings = agent === 'codex'
              ? parseToml(await readFile(join(home, '.codex', 'config.toml'), 'utf8')) as any
              : JSON.parse(await readFile(join(home, '.claude', 'settings.json'), 'utf8'));
            const localSettings = agent === 'claude' && projectPath ? JSON.parse(await readFile(join(projectPath, '.claude', 'settings.local.json'), 'utf8').catch(() => '{}')) : {};
            const mode = agent === 'codex' ? settings.skills?.config?.find((item: any) => item.path === path)?.enabled === false ? 'off' : 'on' : localSettings.skillOverrides?.[entry.name] || settings.skillOverrides?.[entry.name] || 'on';
            installations.push({ id: `${agent}:${location.scope}:${entry.name}`, agent, name: entry.name, description: /^description: (.+)$/m.exec(contents)?.[1] || entry.name, path, scope: location.scope, projectPath: location.scope === 'project' ? projectPath : undefined, enabled: mode !== 'off', mode });
          }
        }
      }
      return { agents: [{ id: 'codex', name: 'Codex', available: true, version: cliVersions.codex }, { id: 'claude', name: 'Claude Code', available: true, version: cliVersions.claude }], installations, warnings: ['Isolated QA fixture · temporary skills only. Install source: https://github.com/relay-qa/skills'] };
    },
    modeTarget: change => ({ path: change.installation.agent === 'codex' ? join(home, '.codex', 'config.toml') : change.settingScope === 'project-local' && change.projectPath ? join(change.projectPath, '.claude', 'settings.local.json') : join(home, '.claude', 'settings.json'), scopeLabel: 'Isolated QA fixture', warnings: [] }),
    setMode: async change => {
      const path = agents.modeTarget(change).path!;
      const contents = await readFile(path, 'utf8').catch(() => '');
      let output: string;
      if (change.installation.agent === 'codex') {
        assert.ok(change.settingScope === 'user' && ['on', 'off'].includes(change.mode));
        const settings = parseToml(contents) as any;
        settings.skills ||= {}; settings.skills.config ||= [];
        const entry = settings.skills.config.find((item: any) => item.path === change.installation.path);
        if (entry) entry.enabled = change.mode !== 'off';
        else settings.skills.config.push({ path: change.installation.path, enabled: change.mode !== 'off' });
        output = stringifyToml(settings);
      } else {
        const settings = JSON.parse(contents || '{}');
        settings.skillOverrides = { ...settings.skillOverrides, [change.installation.name]: change.mode };
        output = JSON.stringify(settings);
      }
      await mkdir(dirname(path), { recursive: true }); await writeFile(path, output);
    },
  };
  const sourceFetcher = async (input: string | SkillSource) => {
    const url = typeof input === 'string' ? input : input.repository;
    if (url !== 'https://github.com/relay-qa/skills') throw new Error('QA fixture accepts only https://github.com/relay-qa/skills.');
    const stage = await mkdtemp(join(base, 'stage-')); await cp(source, stage, { recursive: true });
    return { root: stage, repository: url, revision: 'a'.repeat(40), subpath: '', cleanup: () => rm(stage, { recursive: true, force: true }) };
  };
  const hub = await createHub({ home, dataDir, agents, sourceFetcher, agentUpdater: updates, describeSkills: async (_provider, items) => items.map(item => ({ id: item.id, text: 'Fixture description for testing only.', topics: ['research'], tags: ['Research'] })) });
  const project = join(base, 'Relay QA Project'); await mkdir(project);
  await hub.addProject(project);
  const snapshot = await hub.createCollection('Design & development');
  await hub.assignCollection(snapshot.packages.find(pack => pack.name === 'design-systems')!.id, snapshot.collections[0].id);
  await hub.createCollection('Research & writing');
  return { hub, base };
}

const fixture = fixtureMode ? await createFixture() : undefined;
const run = (tool: string, input: unknown) => {
  const request = parseToolRequest({ tool, input });
  if (fixture && request.tool === 'catalog_search') return Promise.resolve((request.input as { query: string }).query === 'nothing-found' ? [] : [{ id: 'relay-qa/skills/qa-accessibility', source: 'relay-qa/skills', skillId: 'qa-accessibility', name: 'qa-accessibility', repository: 'https://github.com/relay-qa/skills', url: 'https://skills.sh/relay-qa/skills/qa-accessibility' }] satisfies CatalogSkill[]);
  return fixture ? fixture.hub.agentCall(request) : callRelay(request);
};
let currentProject: string | null = null;
let projects: Snapshot['projects'] = [];
const remember = (snapshot: Snapshot) => { projects = snapshot.projects; return snapshot; };
async function context(projectId: string | null = currentProject) {
  if (!projectId) return {};
  if (!projects.length) remember(await run('library_list', {}) as Snapshot);
  const project = projects.find(item => item.id === projectId);
  if (!project) throw new Error('Project is no longer registered. Choose a registered project in Relay.');
  return { projectPath: project.path };
}
async function invoke(raw: unknown) {
  const request = requestSchema.parse(raw);
  const args = methodSchemas[request.method].parse(request.args);
  if (fixtureDelay) await new Promise(resolve => setTimeout(resolve, fixtureDelay));
  switch (request.method) {
    case 'searchSkills': return run('catalog_search', args[0]);
    case 'scan': {
      const projectId = args[0] as string | null | undefined;
      const next = remember(await run('library_list', await context(projectId ?? null)) as Snapshot);
      currentProject = projectId ?? null; return next;
    }
    case 'chooseProject': throw new Error('Choose a project in the Relay desktop app, then refresh this browser preview. The browser cannot open the native folder picker.');
    case 'createCollection':
      await run('collection_create', { name: args[0] });
      return remember(await run('library_list', await context()) as Snapshot);
    case 'assignCollection': return remember(await run('collection_assign', { ...await context(), packageId: args[0], collectionId: args[1] }) as Snapshot);
    case 'previewInstall': case 'previewAction': {
      const { projectId, ...input } = args[0] as Record<string, unknown>;
      const ctx = await context(projectId === undefined ? currentProject : projectId as string);
      return run(request.method === 'previewInstall' ? 'skill_install_preview' : 'skill_action_preview', { ...input, ...ctx });
    }
    case 'applyPlan': case 'undo': {
      const result = await (request.method === 'applyPlan'
        ? run('plan_apply', { planId: args[0], ...(args[1] ? { itemIds: args[1] } : {}), ...(args[2] !== undefined ? { background: args[2] } : {}) })
        : run('operation_undo', { ...await context(), operationId: args[0] })) as OperationResult;
      remember(result.snapshot); currentProject = result.snapshot.selectedProjectId;
      return result;
    }
    case 'checkAgentUpdates': return remember(await run('agent_updates_check', { force: args[0] }) as Snapshot);
    case 'discardPlan': await run('plan_discard', { planId: args[0] }); return;
    case 'previewAgentUpdate': return run('agent_update_preview', { agent: args[0] });
    case 'previewNativePlugin': return run('plugin_install_preview', args[0] as Record<string, unknown>);
    case 'previewAccountPlugin': return run('account_plugin_install_preview', args[0] as Record<string, unknown>);
    case 'checkUpdates': return remember(await run('updates_check', await context()) as Snapshot);
    case 'configureSourceLookup': { await run('sources_configure', { enabled: args[0] }); return remember(await run('library_list', await context()) as Snapshot); }
    case 'configureDescriptions': { await run('descriptions_configure', args[0] as Record<string, unknown>); return remember(await run('library_list', await context()) as Snapshot); }
    case 'configureUpdates': {
      const { projectId, ...input } = args[0] as Record<string, unknown>;
      return remember(await run('updates_configure', { ...input, ...await context(projectId === undefined ? currentProject : projectId as string) }) as Snapshot);
    }
    case 'runAutomaticUpdates': return remember(await run('updates_run', await context()) as Snapshot);
  }
}

async function jsonBody(request: IncomingMessage) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') throw new Error('Use application/json.');
  let body = Buffer.alloc(0);
  for await (const chunk of request) {
    body = Buffer.concat([body, chunk]);
    if (body.length > 64 * 1024) throw new Error('Request exceeds 64 KiB.');
  }
  return JSON.parse(body.toString('utf8'));
}
const bridge = `(() => {
  const call = async (method, ...args) => {
    while (args.length && args.at(-1) === undefined) args.pop();
    const response = await fetch('/api/relay', {method:'POST',headers:{'Content-Type':'application/json','X-Relay-Preview':${JSON.stringify(nonce)}},body:JSON.stringify({method,args})});
    const result = await response.json(); if (!response.ok || !result.ok) throw new Error(result.error || 'Relay preview request failed.'); return result.result;
  };
  window.relay = Object.freeze({onLibraryChanged: callback => { ${fixtureMode ? 'const timer = setInterval(callback, 1000); return () => clearInterval(timer);' : 'return () => {};'} }, ${Object.keys(methodSchemas).map(method => `${method}: (...args) => call('${method}', ...args)`).join(',')}});
})();`;
let queue: Promise<unknown> = Promise.resolve();
const server = createServer((request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  void (async () => {
    if (!['127.0.0.1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress || '') || request.headers.host !== `127.0.0.1:${port}` || (request.headers.origin && request.headers.origin !== origin) || (request.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(String(request.headers['sec-fetch-site'])))) {
      response.writeHead(403); response.end(JSON.stringify({ ok: false, error: 'Loopback same-origin requests only.' })); return;
    }
    const path = decodeURIComponent((request.url || '').split('?')[0]);
    if (path === '/api/relay') {
      response.setHeader('Content-Type', 'application/json');
      if (request.method !== 'POST' || request.headers.origin !== origin || request.headers['x-relay-preview'] !== nonce) {
        response.writeHead(403); response.end(JSON.stringify({ ok: false, error: 'Preview authorization failed.' })); return;
      }
      const body = await jsonBody(request);
      const task = queue.then(() => invoke(body)); queue = task.catch(() => undefined);
      response.end(JSON.stringify({ ok: true, result: await task })); return;
    }
    if (request.method !== 'GET' || !['/', '/relay-browser.js'].includes(path) && !path.startsWith('/assets/')) {
      response.writeHead(404); response.end('Not found'); return;
    }
    if (path === '/relay-browser.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bridge); return; }
    const file = await realpath(join(dist, path === '/' ? 'index.html' : path));
    const subpath = relative(dist, file);
    if (subpath === '..' || subpath.startsWith(`..${sep}`) || subpath.startsWith('/') || path.split('/').some(part => part === '..' || part === '.') || path.includes('\\')) throw new Error('Invalid asset path.');
    const types: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2' };
    response.setHeader('Content-Type', types[file.split('.').pop()!] || 'application/octet-stream');
    const contents = await readFile(file);
    response.end(path === '/' ? contents.toString().replace('<script type="module"', '<script src="/relay-browser.js"></script><script type="module"').replace('<title>Relay</title>', `<title>Relay · ${fixtureMode ? 'isolated QA fixture' : 'browser preview'}</title>`) : contents);
  })().catch(error => {
    if (response.headersSent) { response.end(); return; }
    response.writeHead(400, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  });
});
await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
const close = async () => { await new Promise<void>(resolve => server.close(() => resolve())); await fixture?.hub.dispose(); if (fixture) await rm(fixture.base, { recursive: true, force: true }); };
process.once('SIGINT', () => { void close().then(() => process.exit()); });
process.once('SIGTERM', () => { void close().then(() => process.exit()); });

if (selfCheck) {
  const headers = { Origin: origin, 'Content-Type': 'application/json', 'X-Relay-Preview': nonce };
  const api = async (method: string, ...args: unknown[]) => {
    const response = await fetch(`${origin}/api/relay`, { method: 'POST', headers, body: JSON.stringify({ method, args }) });
    const result = await response.json(); assert.equal(result.ok, true, result.error); return result.result;
  };
  try {
    assert.equal((await fetch(`${origin}/api/relay`, { method: 'POST', headers: { ...headers, Origin: 'https://example.com' }, body: '{}' })).status, 403);
    assert.equal((await fetch(`${origin}/api/relay`, { method: 'POST', headers: { ...headers, 'X-Relay-Preview': 'bad' }, body: '{}' })).status, 403);
    assert.equal((await fetch(`${origin}/assets/%2e%2e%2findex.html`)).status, 400);
    const snapshot = await api('scan', null); assert.equal(snapshot.packages.length, 16);
    assert.equal(snapshot.descriptions.provider, 'off');
    await api('configureDescriptions', { provider: 'codex' });
    let described = await api('scan', null);
    for (let attempt = 0; attempt < 20 && described.descriptions.pending; attempt++) described = await api('scan', null);
    assert.equal(described.descriptions.pending, 0);
    assert.ok(described.packages.flatMap((pack: any) => pack.installations).filter((item: any) => item.path.endsWith('/SKILL.md')).every((item: any) => item.shortDescription.text === 'Fixture description for testing only.'));
    assert.equal((await api('configureDescriptions', { provider: 'off' })).descriptions.provider, 'off');
    assert.equal((await api('searchSkills', { query: 'accessibility' }))[0].skillId, 'qa-accessibility');
    assert.deepEqual(await api('searchSkills', { query: 'nothing-found' }), []);
    const invalidSearch = await fetch(`${origin}/api/relay`, { method: 'POST', headers, body: JSON.stringify({ method: 'searchSkills', args: [{ query: 'x', unexpected: true }] }) });
    assert.equal(invalidSearch.status, 400);
    for (const agent of ['codex', 'claude']) {
      const installation = snapshot.packages.flatMap((pack: any) => pack.installations).find((item: any) => item.agent === agent);
      const settingsPath = join(fixture!.base, 'home', `.${agent}`, agent === 'codex' ? 'config.toml' : 'settings.json');
      const before = await readFile(settingsPath, 'utf8');
      const modePlan = await api('previewAction', { installationId: installation.id, action: 'mode', mode: 'off', settingScope: 'user' });
      const modeApply = await api('applyPlan', modePlan.id); assert.ok(modeApply.undoId);
      assert.equal(modeApply.snapshot.packages.flatMap((pack: any) => pack.installations).find((item: any) => item.id === installation.id).mode, 'off');
      assert.match(await readFile(settingsPath, 'utf8'), /preserve me/);
      const modeUndo = await api('undo', modeApply.undoId);
      assert.equal(modeUndo.snapshot.packages.flatMap((pack: any) => pack.installations).find((item: any) => item.id === installation.id).mode, 'on');
      assert.equal(await readFile(settingsPath, 'utf8'), before);
    }
    const collection = await api('createCollection', 'Core flow QA');
    const assigned = await api('assignCollection', snapshot.packages[0].id, collection.collections.at(-1).id);
    assert.ok(assigned.packages[0].collectionIds.includes(collection.collections.at(-1).id));
    const plan = await api('previewInstall', { url: 'https://github.com/relay-qa/skills', agent: 'codex', scope: 'user' });
    assert.equal(plan.items.length, 2);
    const canceled = await api('previewInstall', { url: 'https://github.com/relay-qa/skills', agent: 'codex', scope: 'user' });
    await api('discardPlan', canceled.id); await api('discardPlan', canceled.id);
    const applied = await api('applyPlan', plan.id, [plan.items[0].id]); assert.ok(applied.undoId);
    assert.equal(applied.snapshot.packages.length, 17);
    const undone = await api('undo', applied.undoId); assert.equal(undone.snapshot.packages.length, 16);
    const projectId = snapshot.projects[0].id;
    const projectPlan = await api('previewInstall', { url: 'https://github.com/relay-qa/skills', agent: 'codex', scope: 'project', projectId });
    const projectApply = await api('applyPlan', projectPlan.id, [projectPlan.items[0].id]);
    assert.equal(projectApply.snapshot.selectedProjectId, projectId);
    const projectAssign = await api('assignCollection', snapshot.packages[0].id, collection.collections.at(-1).id);
    assert.equal(projectAssign.selectedProjectId, projectId);
    assert.ok(projectAssign.packages.some((pack: Snapshot['packages'][number]) => pack.installations.some(item => item.scope === 'project')));
    const projectUndo = await api('undo', projectApply.undoId);
    assert.equal(projectUndo.snapshot.selectedProjectId, projectId);
    assert.equal(projectUndo.snapshot.packages.length, 16);
    assert.equal((await api('checkUpdates')).selectedProjectId, projectId);
    const cliChecked = await api('checkAgentUpdates'); assert.equal(cliChecked.agents.filter((agent: any) => agent.update?.available).length, 2);
    for (const agent of ['codex', 'claude']) { const nativePlan = await api('previewAgentUpdate', agent); assert.equal(nativePlan.kind, 'agent-update'); const nativeApplied = await api('applyPlan', nativePlan.id); assert.equal(nativeApplied.undoId, undefined); }
    const cliReloaded = await api('scan', projectId); assert.equal(cliReloaded.agents.filter((agent: any) => agent.update?.available).length, 0);
    console.log('Browser preview self-check passed: origin, nonce, traversal, fixture scan, native-shaped mode apply/undo, preserved unrelated settings, collection, selected install/undo, project install/undo and subsequent project context.');
  } finally { await close(); }
} else console.log(`Relay ${fixtureMode ? 'isolated QA fixture' : 'real library browser preview'}: ${origin}\nBuild the UI again and reload to show UI changes. External library changes require reload. Native project picking stays in the desktop app.`);
}
void main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
