import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { accessSync, constants } from 'node:fs';
import { z } from 'zod';
import { createDescriptionAgent } from './description-agent.js';
import { createHub } from './hub.js';
import { createAgentUpdater } from './agent-updates.js';
import { createAgentSetup } from './agent-setup.js';
import { createNativePluginInstaller } from './native-plugins.js';
import { createAccountPluginService } from './account-plugins.js';
import { createAgentsAdapter } from './agents.js';
import { startService } from './service.js';
import { createSkillsCatalog } from './catalog.js';
import { searchRepositoryCandidates, findHistoricalSkillRevision, getRepositoryUpstream } from './github-discovery.js';
import { watchNativeSkills } from './native-watch.js';
import { findHistoricalSkillRevisionViaGit } from './github.js';
import { externalLink } from './external-link.js';
import { nativePath } from './native-path.js';
import { toolDefinitions } from './tools.js';
import { createSnapshotHandoff } from './snapshot-handoff.js';

import { createQuickSearch } from './quick-search.js';

let mainWindow: BrowserWindow | undefined;
let showRequested = !process.argv.includes('--relay-headless');
let openWindow: (() => Promise<void>) | undefined;
let closing = false;
let quitting = false;
// A distributed app must use its own renderer, even when launched from a development shell.
const devUrl = app.isPackaged ? undefined : process.env.RELAY_DEV_URL;
if (devUrl && devUrl !== 'http://127.0.0.1:5190') throw new Error('Invalid development origin.');
if (process.env.RELAY_DATA_DIR && !resolve(process.env.RELAY_DATA_DIR).startsWith('/private/tmp/')) throw new Error('RELAY_DATA_DIR is only supported under /private/tmp for tests.');
app.setName('Relay');
process.env.PATH = nativePath(homedir(), process.env.PATH);
if (process.env.RELAY_DATA_DIR) app.setPath('userData', resolve(process.env.RELAY_DATA_DIR));
process.once('SIGTERM', () => app.quit());
process.once('SIGINT', () => app.quit());
function agentCommand(name: 'codex' | 'claude') {
  for (const directory of (process.env.PATH || '').split(':').filter(Boolean)) {
    const path = join(directory, name);
    try { accessSync(path, constants.X_OK); return path; } catch {}
  }
  return name;
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_event, argv) => { if (!argv.includes('--relay-headless')) { showRequested = true; void openWindow?.(); } });
  app.on('activate', () => { showRequested = true; void openWindow?.(); });
  app.whenReady().then(async () => {
    const catalog = createSkillsCatalog();
    const dataDir = process.env.RELAY_DATA_DIR || app.getPath('userData');
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshing = false; let refreshAgain = false;
    const handoff = createSnapshotHandoff();
    const changed = () => { handoff.invalidate(); if (!closing) { if (refreshing) { refreshAgain = true; return; } if (refreshTimer) clearTimeout(refreshTimer); refreshTimer = setTimeout(() => { refreshTimer = undefined; void refresh().catch(() => mainWindow?.webContents.send('relay:changed')); }, 300); } };
    // Derived metadata changes do not invalidate every native project inventory.
    const libraryChanged = () => { handoff.invalidate(); if (!closing) mainWindow?.webContents.send('relay:changed'); };
    const hub = await createHub({ home: homedir(), dataDir, cacheStartup: true, describeSkills: createDescriptionAgent({ home: homedir(), codexCommand: agentCommand('codex'), claudeCommand: agentCommand('claude') }), catalogSearch: catalog.searchSkills, repositorySearch: searchRepositoryCandidates, historyLookup: (repository, path, hashes) => findHistoricalSkillRevision(repository, path, hashes).catch(() => findHistoricalSkillRevisionViaGit(repository, path, hashes, join(dataDir, 'identity-staging'))), repositoryUpstream: getRepositoryUpstream, onLibraryChanged: libraryChanged, nativePlugins: createNativePluginInstaller({ home: homedir(), dataDir, codexCommand: agentCommand('codex'), claudeCommand: agentCommand('claude') }), agentUpdater: createAgentUpdater({ home: homedir(), codexCommand: agentCommand('codex'), claudeCommand: agentCommand('claude') }), accountPlugins: createAccountPluginService({ codexCommand: agentCommand('codex'), cwd: homedir() }), agents: createAgentsAdapter({ home: homedir(), codexCommand: agentCommand('codex'), claudeCommand: agentCommand('claude') }) });
    const watcher = watchNativeSkills({ home: homedir(), codexHome: process.env.CODEX_HOME, claudeConfigDir: process.env.CLAUDE_CONFIG_DIR, stateHome: process.env.XDG_STATE_HOME }, changed);
    // Account-only installs have no filesystem event; reconcile the selected context.
    const accountRefresh = setInterval(() => {
      if (refreshing || refreshTimer) return;
      // A visible renderer already scans on notification; headless service refreshes directly.
      if (mainWindow) libraryChanged(); else void refresh(true).catch(libraryChanged);
    }, 60_000);
    async function refresh(selectedOnly = false) {
      if (closing) return;
      if (refreshing) { refreshAgain = true; return; }
      refreshing = true;
      const version = handoff.invalidate();
      try { const snapshot = selectedOnly ? await hub.scan() : await hub.refreshNative(); watcher.setProjects(snapshot.projects.map(project => project.path)); if (mainWindow) { handoff.publish(snapshot, version); mainWindow.webContents.send('relay:changed'); } }
      finally { refreshing = false; if (refreshAgain) { refreshAgain = false; changed(); } }
    }
    const service = await startService(process.env.RELAY_DATA_DIR || app.getPath('userData'), request => {
      const value = request as { tool: string; input: Parameters<typeof catalog.searchSkills>[0] };
      if (value.tool === 'status_ping') return Promise.resolve({ ready: !closing });
      handoff.invalidate();
      return value.tool === 'catalog_search' ? catalog.searchSkills(value.input) : hub.agentCall(request);
    }, libraryChanged);
    const id = z.string().min(1).max(128);
    const agent = z.enum(['codex', 'claude']);
    const agentSetup = createAgentSetup({
      home: homedir(),
      launcher: join(process.resourcesPath, 'relay-mcp'),
      bundledMcp: join(process.resourcesPath, 'app.asar.unpacked', '.electron', 'mcp.cjs'),
      command: id => agentCommand(id === 'codex' ? 'codex' : 'claude'),
    });
    const quick = process.platform === 'darwin' ? createQuickSearch({
      dataDir, devUrl,
      snapshot: () => hub.searchSnapshot(),
      openLibrary: async () => {
        if (closing) return;
        await openWindow?.();
        mainWindow?.webContents.send('relay:quick-target');
      },
    }) : undefined;
    const handlers: Record<string, { args: z.ZodType; run: (...values: any[]) => Promise<unknown> }> = {
      searchShortcut: { args: z.tuple([]), run: async () => quick?.shortcut.status() },
      setSearchShortcut: { args: z.tuple([z.enum(['Alt+R', 'Alt+Command+R', 'off'])]), run: async value => quick?.shortcut.configure(value) },
      takeSearchTarget: { args: z.tuple([]), run: async () => quick?.takeTarget() },
      initialSnapshot: { args: z.tuple([]), run: () => hub.initialSnapshot() },
      showRecovery: { args: z.tuple([z.uuid()]), run: async id => {
        const journal = hub.recoveryJournal(id);
        if (!journal) throw new Error('That recovery record is unavailable.');
        shell.showItemInFolder(journal);
      } },
      agentSetupStatus: { args: z.tuple([]), run: () => agentSetup.status() },
      applyAgentSetup: { args: z.tuple([agent, z.enum(['install', 'enable', 'sign-in', 'test'])]), run: async (id, action) => {
        const result = await agentSetup.apply(id, action);
        if (action === 'install' || action === 'sign-in') changed();
        return result;
      } },
      searchSkills: { args: z.tuple([toolDefinitions.catalog_search.schema]), run: input => catalog.searchSkills(input) },
      copyText: { args: z.tuple([z.string().max(256 * 1024)]), run: async text => { clipboard.writeText(text); } },
      scan: { args: z.tuple([id.nullable().optional(), z.uuid().optional()]), run: (value, requestId) => hub.scan(value, handoff.take(value), requestId ? phase => { if (mainWindow && !mainWindow.webContents.isDestroyed()) mainWindow.webContents.send('relay:scan-progress', { requestId, phase }); } : undefined) },
      chooseProject: { args: z.tuple([]), run: async () => { const choice = await dialog.showOpenDialog(mainWindow!, { title: 'Choose project', properties: ['openDirectory'] }); return choice.canceled ? hub.scan() : hub.addProject(choice.filePaths[0]); } },
      createCollection: { args: z.tuple([z.string().trim().min(1).max(60)]), run: name => hub.createCollection(name) },
      assignCollection: { args: z.tuple([id, id.nullable()]), run: (packageId, collectionId) => hub.assignCollection(packageId, collectionId) },
      previewInstall: { args: z.tuple([z.object({ url: z.string().min(1).max(2048), agent, scope: z.enum(['user', 'project']), projectId: id.optional() }).strict()]), run: input => hub.previewInstall(input) },
      previewNativePlugin: { args: z.tuple([z.object({ agent: z.enum(['codex', 'claude']).optional(), pluginId: id, marketplaceSource: z.string().min(1).max(2048).optional() }).strict()]), run: input => hub.previewNativePlugin(input) },
      previewAccountPlugin: { args: z.tuple([z.object({ pluginId: z.string().min(3).max(256) }).strict()]), run: input => hub.previewAccountPlugin(input) },
      previewAction: { args: z.tuple([z.object({ installationId: id, action: z.enum(['update', 'remove', 'mode', 'adopt']), mode: z.enum(['on', 'off', 'name-only', 'user-invocable-only']).optional(), settingScope: z.enum(['user', 'project-local']).optional(), projectId: id.optional(), sourceUrl: z.string().min(1).max(2048).optional() }).strict()]), run: input => hub.previewAction(input) },
      applyPlan: { args: z.tuple([id, z.array(id).max(2000).optional(), z.boolean().optional()]), run: (planId, items, background) => hub.applyPlan(planId, items, background) },
      discardPlan: { args: z.tuple([z.uuid()]), run: planId => hub.discardPlan(planId) },
      undo: { args: z.tuple([id]), run: operationId => hub.undo(operationId) },
      checkAgentUpdates: { args: z.tuple([z.boolean().optional()]), run: force => hub.checkAgentUpdates(force) },
      previewAgentUpdate: { args: z.tuple([agent]), run: value => hub.previewAgentUpdate(value) },
      checkUpdates: { args: z.tuple([]), run: () => hub.checkUpdates() },
      configureSourceLookup: { args: z.tuple([z.boolean()]), run: enabled => hub.configureSourceLookup(enabled) },
      configureDescriptions: { args: z.tuple([toolDefinitions.descriptions_configure.schema]), run: input => hub.configureDescriptions(input) },
      configureUpdates: { args: z.tuple([z.object({ mode: z.enum(['off', 'check', 'auto', 'inherit']), installationId: id.optional(), projectId: id.optional() }).strict()]), run: input => hub.configureUpdates(input) },
      runAutomaticUpdates: { args: z.tuple([]), run: () => hub.runAutomaticUpdates() },
    };
    for (const [method, handler] of Object.entries(handlers)) ipcMain.handle(`relay:${method}`, async (event, ...args) => {
      if (closing) throw new Error('Relay is closing.');
      if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('Unauthorized renderer.');
      const url = event.senderFrame.url;
      const expected = devUrl || pathToFileURL(join(__dirname, '..', 'dist', 'index.html')).href;
      if (url.split('#')[0] !== expected && url.split('#')[0] !== expected + '/') throw new Error('Unauthorized origin.');
      const values = handler.args.parse(args) as unknown[];
      if (!['scan', 'searchShortcut', 'setSearchShortcut', 'takeSearchTarget'].includes(method)) handoff.invalidate();
      const result = await handler.run(...values);
      if (result && typeof result === 'object' && 'projects' in result && Array.isArray(result.projects)) watcher.setProjects(result.projects.map((project: { path: string }) => project.path));
      return result;
    });
    openWindow = async () => {
      quick?.shortcut.start();
      app.dock?.show();
      if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); return; }
      mainWindow = new BrowserWindow({ title: 'Relay', width: 1380, height: 920, minWidth: 720, minHeight: 560, backgroundColor: '#000000', titleBarStyle: 'hiddenInset', webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    mainWindow.webContents.session.setPermissionCheckHandler(() => false);
    mainWindow.webContents.setWindowOpenHandler(({ url }) => { const link = externalLink(url); if (link) void shell.openExternal(link); return { action: 'deny' }; });
    mainWindow.webContents.on('will-navigate', (event, url) => { if (url !== mainWindow?.webContents.getURL()) event.preventDefault(); });
    mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [devUrl ? "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://127.0.0.1:5190; font-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'" : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; font-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'"] } }));
      mainWindow.on('closed', () => { handoff.invalidate(); mainWindow = undefined; });
    if (devUrl) await mainWindow.loadURL(devUrl); else await mainWindow.loadFile(join(__dirname, '..', 'dist', 'index.html'));
    };
    // The renderer requests its selected context; eager all-project scans would delay it.
    if (showRequested) await openWindow();
    else { app.dock?.hide(); void refresh().catch(libraryChanged); }
    app.on('before-quit', event => {
      if (quitting) return;
      event.preventDefault();
      if (closing) return;
      closing = true;
      if (refreshTimer) clearTimeout(refreshTimer);
      clearInterval(accountRefresh);
      watcher.close();
      quick?.dispose();
      agentSetup.dispose();
      service.stop();
      void hub.dispose().finally(async () => { await service.dispose(); quitting = true; app.quit(); });
    });

  }).catch(error => { dialog.showErrorBox('Relay could not start', error instanceof Error ? error.message : String(error)); app.quit(); });
  // Closing the window keeps the local agent service available; Quit drains pending changes.
  app.on('window-all-closed', () => undefined);
}
