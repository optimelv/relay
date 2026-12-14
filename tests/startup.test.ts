import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { build } from 'esbuild';
import { createHub } from '../server/hub.js';

const modules: Record<string, string> = {
  electron: 'export const { app, BrowserWindow, clipboard, dialog, ipcMain, shell, globalShortcut, screen } = globalThis.fixture;',
  './hub.js': 'export const createHub = async options => { globalThis.fixture.derivedChanged = options.onLibraryChanged; return globalThis.fixture.hub; };',
  './native-watch.js': 'export const watchNativeSkills = (_options, changed) => { globalThis.fixture.nativeChanged = changed; return { setProjects() {}, close() {} }; };',
  './service.js': 'export const startService = async (_path, _run, changed) => { globalThis.fixture.serviceChanged = changed; return { stop() {}, dispose: async () => {} }; };',
  './description-agent.js': 'export const createDescriptionAgent = () => undefined;',
  './agent-setup.js': 'export const createAgentSetup = () => ({ dispose() {} });',
  './agent-updates.js': 'export const createAgentUpdater = () => undefined;',
  './native-plugins.js': 'export const createNativePluginInstaller = () => undefined;',
  './account-plugins.js': 'export const createAccountPluginService = () => undefined;',
  './agents.js': 'export const createAgentsAdapter = () => undefined;',
  './catalog.js': 'export const createSkillsCatalog = () => ({ searchSkills: async () => [] });',
  './github-discovery.js': 'export const searchRepositoryCandidates = () => []; export const findHistoricalSkillRevision = () => undefined; export const getRepositoryUpstream = () => undefined;',
  './github.js': 'export const findHistoricalSkillRevisionViaGit = () => undefined;',
};

async function fixture(source?: string, headless = false) {
  const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
  const events = new Map<string, (...args: any[]) => void>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const snapshot = { projects: [], selectedProjectId: null };
  const frame = { url: 'file:///relay/dist/index.html' };
  const webContents = { mainFrame: frame, session: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, webRequest: { onHeadersReceived() {} } }, setWindowOpenHandler() {}, on() {}, getURL: () => frame.url, send: () => { state.notifications++; } };
  const state = {
    openedAt: undefined as number | undefined, notifications: 0, scans: 0, reconciliations: 0, forceChecks: [] as Array<boolean | undefined>,
    derivedChanged: () => {}, nativeChanged: () => {}, serviceChanged: () => {}, periodicRefresh: () => {},
    hub: {
      scan: async (_id?: string | null, candidate?: unknown) => { if (candidate === snapshot) return snapshot; state.scans++; await new Promise(resolve => setTimeout(resolve, 40)); return snapshot; },
      refreshNative: async () => { state.reconciliations++; await new Promise(resolve => setTimeout(resolve, 120)); return snapshot; },
      checkAgentUpdates: async (force?: boolean) => { state.forceChecks.push(force); return snapshot; },
      dispose: async () => {},
    },
    app: { setName() {}, setPath() {}, getPath: () => '/private/tmp/relay-main-fixture', requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), on: (name: string, callback: (...args: any[]) => void) => { events.set(name, callback); }, dock: { show() {}, hide() {} }, quit() {} },
    BrowserWindow: class {
      webContents = webContents;
      constructor() { state.openedAt = performance.now(); }
      async loadFile() {} async loadURL() {} on() {} isMinimized() { return false; } show() {} focus() {} restore() {}
    },
    clipboard: {}, dialog: { showErrorBox: (_title: string, message: string) => { throw new Error(message); } }, shell: {},
    ipcMain: { handle: (name: string, handler: (...args: any[]) => Promise<unknown>) => { handlers.set(name, handler); } },
  };
  const result = await build({ stdin: { contents: source || await readFile(new URL('../server/main.ts', import.meta.url), 'utf8'), resolveDir: fileURLToPath(new URL('../server/', import.meta.url)), sourcefile: 'main.ts', loader: 'ts' }, write: false, bundle: true, platform: 'node', format: 'cjs', target: 'node24', plugins: [{ name: 'isolated-startup', setup(plugin) {
    plugin.onResolve({ filter: /^(electron|\.\/)/ }, args => modules[args.path] ? { path: args.path, namespace: 'startup-fixture' } : undefined);
    plugin.onLoad({ filter: /.*/, namespace: 'startup-fixture' }, args => ({ contents: modules[args.path], loader: 'js' }));
  } }] });
  const startedAt = performance.now();
  runInNewContext(result.outputFiles[0].text, {
    fixture: state, require: createRequire(import.meta.url), __dirname: '/relay/.electron', process: { argv: headless ? ['relay', '--relay-headless'] : ['relay'], env: { PATH: '' }, resourcesPath: '/relay/Resources', once() {} },
    setInterval: (callback: () => void) => { state.periodicRefresh = callback; return 1; }, clearInterval() {},
    setTimeout: (callback: () => void, ms: number) => { const timer = setTimeout(callback, ms); timers.add(timer); return timer; }, clearTimeout,
    console, URL, Buffer,
  });
  return { state, startedAt, activate: () => events.get('activate')?.(), scan: (projectId: string | null = null) => handlers.get('relay:scan')!({ sender: webContents, senderFrame: frame }, projectId), checkAgents: (force?: boolean) => handlers.get('relay:checkAgentUpdates')!({ sender: webContents, senderFrame: frame }, force), close: async () => { for (const timer of timers) clearTimeout(timer); events.get('before-quit')?.({ preventDefault() {} }); await new Promise(resolve => setImmediate(resolve)); } };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('GUI opens before native inventory and the renderer performs only its selected-context scan', async context => {
  const f = await fixture();
  try {
    await settle();
    assert.ok(f.state.openedAt, 'a slow native inventory must not hide the window');
    assert.equal(f.state.reconciliations, 0);
    await f.scan();
    assert.equal(f.state.scans, 1);
    assert.equal(f.state.reconciliations, 0, 'startup must not scan every saved project before the renderer scan');
    context.diagnostic(`isolated window ${(f.state.openedAt! - f.startedAt).toFixed(1)} ms; first usable selected snapshot ${(performance.now() - f.startedAt).toFixed(1)} ms (40 ms injected native scan)`);
  } finally { await f.close(); }
});

test('derived library changes notify the renderer without launching another all-project native scan', async () => {
  const f = await fixture();
  try {
    await settle();
    f.state.derivedChanged();
    assert.equal(f.state.notifications, 1);
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(f.state.reconciliations, 0);
    f.state.nativeChanged();
    await new Promise(resolve => setTimeout(resolve, 450));
    assert.equal(f.state.reconciliations, 1, 'real native file changes must still reconcile saved project contexts');
  } finally { await f.close(); }
});

test('headless startup reconciles native inventories without blocking later activation', async () => {
  const f = await fixture(undefined, true);
  try {
    await settle(); assert.equal(f.state.openedAt, undefined); assert.equal(f.state.reconciliations, 1);
    f.activate(); await settle();
    assert.ok(f.state.openedAt, 'opening a headless service must not wait for its in-flight inventory');
    assert.equal(f.state.reconciliations, 1);
  }
  finally { await f.close(); }
});


test('hub initializes saved project metadata without waiting for any native inventory', async context => {
  const root = await mkdtemp('/private/tmp/relay-startup-metadata-');
  const dataDir = join(root, 'relay'); const home = join(root, 'home');
  await Promise.all([mkdir(dataDir), mkdir(home)]);
  await writeFile(join(dataDir, 'library.json'), JSON.stringify({ projects: Array.from({ length: 25 }, (_, index) => ({ id: `project-${index}`, path: join(root, `project-${index}`), name: `Project ${index}` })), collections: [], records: {} }));
  let inventoryCalls = 0;
  const started = performance.now();
  const hub = await createHub({ home, dataDir, agents: {
    inventory: async () => { inventoryCalls++; throw new Error('No native startup inventory expected'); },
    modeTarget: () => ({ scopeLabel: 'fixture', warnings: [] }), setMode: async () => { throw new Error('No native mutation expected'); },
  } });
  try { assert.equal(inventoryCalls, 0); context.diagnostic(`real hub initialization with 25 saved fixture projects ${(performance.now() - started).toFixed(1)} ms; native inventory calls ${inventoryCalls}`); }
  finally { await hub.dispose(); await rm(root, { recursive: true, force: true }); }
});

test('periodic reconciliation notifies the visible renderer without a duplicate scan', async () => {
  const f = await fixture();
  try {
    await settle();
    f.state.serviceChanged();
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(f.state.reconciliations, 0);
    assert.equal(f.state.scans, 0);
    assert.equal(f.state.notifications, 1);
    f.state.periodicRefresh();
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(f.state.scans, 0);
    assert.equal(f.state.reconciliations, 0);
    assert.equal(f.state.notifications, 2);
  } finally { await f.close(); }
});

test('agent update IPC preserves an explicit forced retry', async () => {
  const f = await fixture();
  try {
    await settle();
    await f.checkAgents(); await f.checkAgents(true);
    assert.deepEqual(f.state.forceChecks, [undefined, true]);
  } finally { await f.close(); }
});

test('headless periodic reconciliation scans the selected context once', async () => {
  const f = await fixture(undefined, true);
  try {
    await settle();
    await new Promise(resolve => setTimeout(resolve, 150)); // Initial headless reconciliation has 120ms injected latency.
    const initial = f.state.reconciliations;
    assert.equal(initial, 1);
    f.state.periodicRefresh();
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(f.state.scans, 1); assert.equal(f.state.reconciliations, initial);
  } finally { await f.close(); }
});


test('native notification reuses its completed snapshot for one matching renderer read', async () => {
  const source = await readFile(new URL('../server/main.ts', import.meta.url), 'utf8');
  for (const reuse of [false, true]) {
    const f = await fixture(reuse ? source : source.replace('handoff.take(value)', 'undefined'));
    try {
      await settle(); f.state.nativeChanged();
      await new Promise(resolve => setTimeout(resolve, 450));
      await f.scan();
      assert.equal(f.state.reconciliations, 1);
      assert.equal(f.state.scans, reuse ? 0 : 1, 'matching notification must avoid repeating the selected inventory');
      await f.scan();
      assert.equal(f.state.scans, reuse ? 1 : 2, 'handoff is consumed once');
    } finally { await f.close(); }
  }
});

test('native snapshot handoff is discarded for another project or a newer request/change', async () => {
  for (const change of ['project', 'request', 'metadata', 'during-refresh'] as const) {
    const f = await fixture();
    try {
      await settle(); f.state.nativeChanged();
      if (change === 'during-refresh') {
        await new Promise(resolve => setTimeout(resolve, 330)); await f.checkAgents();
        await new Promise(resolve => setTimeout(resolve, 130));
      } else {
        await new Promise(resolve => setTimeout(resolve, 450));
        if (change === 'request') await f.checkAgents();
        if (change === 'metadata') f.state.derivedChanged();
      }
      await f.scan(change === 'project' ? 'different-project' : null);
      assert.equal(f.state.scans, 1, `${change} must read current Hub state`);
      await f.scan(); assert.equal(f.state.scans, 2, 'discarded snapshot cannot rewind a later read');
    } finally { await f.close(); }
  }
});
