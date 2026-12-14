import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, screen } from 'electron';
import { dirname, join } from 'node:path';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { quickSearchRows, type QuickSearchRow, type SearchShortcut, type SearchTarget } from '../src/shared/quick-search.js';
import type { Snapshot } from '../src/shared/types.js';
import { searchShortcut, shortcutPreference } from './search-shortcut.js';

// Carbon accepts non-exclusive registrations even if another app has exclusive
// delivery. Check the two supported keys before reporting a working shortcut.
function available(key: SearchShortcut) {
  const helper = join(app.isPackaged ? dirname(process.execPath) : __dirname, 'relay-key-check');
  return new Promise<boolean>(resolve => {
    execFile(helper, [key], { timeout: 1800 }, error => resolve(!error));
  });
}

export function createQuickSearch(options: {
  dataDir: string;
  devUrl?: string;
  snapshot: () => Promise<Snapshot>;
  openLibrary: () => Promise<void>;
}) {
  let panel: BrowserWindow | undefined;
  let opening = false;
  let disposed = false;
  let pending: SearchTarget | undefined;
  let project: string | null = null;
  let rows: QuickSearchRow[] = [];
  let generation = 0;
  let maxHeight = 442;
  let lastPress = 0;
  const url = options.devUrl || pathToFileURL(join(__dirname, '..', 'dist', 'index.html')).href;
  const binding = searchShortcut(globalShortcut, shortcutPreference(options.dataDir), () => {
    const now = Date.now();
    if (now - lastPress < 260) { lastPress = now; return; }
    lastPress = now;
    if (panel?.isVisible()) { panel.hide(); return; }
    void show().catch(() => { panel?.destroy(); if (!disposed) void options.openLibrary(); });
  });

  let starting: Promise<void> | undefined;
  let changing = false;
  const shortcut = {
    start() {
      // Only a UI launch can claim the shortcut. Never block first paint.
      starting ??= (async () => {
        const { preference } = binding.status();
        if (preference !== 'off' && await available(preference) && !disposed) binding.start();
      })();
    },
    async status() { await starting; return binding.status(); },
    async configure(key: SearchShortcut) {
      await starting;
      if (changing || disposed) throw new Error('Shortcut unavailable.');
      const current = binding.status();
      if (current.active && current.preference === key) return current;
      changing = true;
      try {
        if (key !== 'off' && !await available(key)) throw new Error('Shortcut unavailable.');
        if (disposed) throw new Error('Relay is closing.');
        return binding.configure(key);
      } finally { changing = false; }
    },
  };

  async function show() {
    if (opening || disposed) return;
    opening = true;
    try {
      if (!panel) {
        const win = new BrowserWindow({
          width: 648, height: 442, show: false, frame: false, title: 'Search skills',
          type: 'panel', alwaysOnTop: true, skipTaskbar: true, resizable: false,
          movable: false, fullscreenable: false, minimizable: false, backgroundColor: '#101012',
          webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true,
            nodeIntegration: false, additionalArguments: ['--relay-quick-search'] },
        });
        panel = win;
        win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
        win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        win.webContents.on('will-navigate', event => event.preventDefault());
        win.webContents.on('render-process-gone', () => { if (!win.isDestroyed()) win.destroy(); });
        win.on('blur', () => { if (!win.isDestroyed()) win.hide(); });
        win.on('hide', () => { rows = []; generation++; });
        win.on('closed', () => { rows = []; generation++; if (panel === win) panel = undefined; });
        await win.loadURL(url);
      }
      if (!panel || disposed) return;
      const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
      const width = Math.min(648, area.width - 24);
      maxHeight = Math.min(442, area.height - 24);
      const height = Math.min(panel.getBounds().height, maxHeight);
      panel.setBounds({ x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - maxHeight) * .34), width, height });
      panel.show();
      panel.focus();
      panel.webContents.send('relay:quick-show');
    } finally { opening = false; }
  }

  // This renderer has a separate, read-only view of installed skills. It cannot
  // invoke the main window's install, settings, clipboard or update handlers.
  const action = z.discriminatedUnion('action', [
    z.object({ action: z.literal('list') }).strict(),
    z.object({ action: z.literal('fit'), rows: z.number().int().min(0).max(6) }).strict(),
    z.object({ action: z.literal('dismiss') }).strict(),
    z.object({ action: z.literal('open'), id: z.string() }).strict(),
    z.object({ action: z.literal('copy'), id: z.string() }).strict(),
  ]);
  ipcMain.handle('relay:quick', async (event, raw) => {
    const win = panel;
    if (!win || !win.isVisible() || win.webContents !== event.sender || event.senderFrame !== win.webContents.mainFrame ||
        ![url, url + '/'].includes(win.webContents.getURL())) throw new Error('Inactive quick search.');
    const input = action.parse(raw);
    if (input.action === 'dismiss') { win.hide(); return; }
    if (input.action === 'fit') {
      // Keep the search field fixed as the result list contracts beneath it.
      const bounds = win.getBounds();
      const height = Math.min(maxHeight, 118 + (input.rows ? input.rows * 54 : 86));
      if (height !== bounds.height) win.setBounds({ ...bounds, height });
      return;
    }
    if (input.action === 'list') {
      const current = ++generation;
      const snapshot = await options.snapshot();
      if (current !== generation || panel !== win) return [];
      project = snapshot.selectedProjectId;
      rows = quickSearchRows(snapshot);
      return rows;
    }
    const selected = rows.find(row => row.id === input.id);
    if (!selected) throw new Error('Skill unavailable.');
    if (input.action === 'copy') { clipboard.writeText(selected.skill); win.hide(); return; }
    pending = { packageId: selected.packageId, skill: selected.skill, projectId: project };
    win.hide();
    await options.openLibrary();
  });

  return {
    shortcut,
    takeTarget() { const target = pending; pending = undefined; return target; },
    dispose() {
      disposed = true;
      binding.dispose();
      panel?.destroy();
      ipcMain.removeHandler('relay:quick');
    },
  };
}
