import { contextBridge, ipcRenderer } from 'electron';
import type { QuickSearchApi } from '../src/shared/quick-search.js';
import type { RelayApi } from '../src/shared/types.js';
const invoke = (method: string, ...args: unknown[]) => ipcRenderer.invoke(`relay:${method}`, ...args);
const api: RelayApi = {
  searchShortcut: () => invoke('searchShortcut'),
  setSearchShortcut: value => invoke('setSearchShortcut', value),
  takeSearchTarget: () => invoke('takeSearchTarget'),
  onSearchTarget: callback => { const listener = () => callback(); ipcRenderer.on('relay:quick-target', listener); return () => { ipcRenderer.removeListener('relay:quick-target', listener); }; },
  initialSnapshot: () => invoke('initialSnapshot'),
  showRecovery: id => invoke('showRecovery', id),
  agentSetupStatus: () => invoke('agentSetupStatus'),
  applyAgentSetup: (id, action) => invoke('applyAgentSetup', id, action),
  searchSkills: input => invoke('searchSkills', input),
  copyText: text => invoke('copyText', text),
  onLibraryChanged: callback => { const listener = () => callback(); ipcRenderer.on('relay:changed', listener); return () => { ipcRenderer.removeListener('relay:changed', listener); }; },
  onScanProgress: callback => { const listener = (_event: unknown, value: unknown) => { const progress = value as { requestId?: unknown; phase?: unknown }; if (progress && typeof progress.requestId === 'string' && ['agents', 'sources', 'organizing'].includes(String(progress.phase))) callback(progress as import('../src/shared/types.js').ScanProgress); }; ipcRenderer.on('relay:scan-progress', listener); return () => ipcRenderer.removeListener('relay:scan-progress', listener); },
  scan: (id, requestId) => invoke('scan', id, requestId), chooseProject: () => invoke('chooseProject'),
  createCollection: name => invoke('createCollection', name),
  assignCollection: (id, collection) => invoke('assignCollection', id, collection),
  previewInstall: input => invoke('previewInstall', input), previewAction: input => invoke('previewAction', input),
  previewNativePlugin: input => invoke('previewNativePlugin', input),
  previewAccountPlugin: input => invoke('previewAccountPlugin', input),
  applyPlan: (id, items, background) => invoke('applyPlan', id, items, background), undo: id => invoke('undo', id),
  discardPlan: id => invoke('discardPlan', id),
  checkUpdates: () => invoke('checkUpdates'),
  checkAgentUpdates: force => invoke('checkAgentUpdates', force),
  previewAgentUpdate: agent => invoke('previewAgentUpdate', agent),
  configureSourceLookup: enabled => invoke('configureSourceLookup', enabled),
  configureDescriptions: input => invoke('configureDescriptions', input),
  configureUpdates: input => invoke('configureUpdates', input),
  runAutomaticUpdates: () => invoke('runAutomaticUpdates'),
};
if (process.argv.includes('--relay-quick-search')) {
  const panel: QuickSearchApi = {
    onShow: callback => {
      const listener = () => callback();
      ipcRenderer.on('relay:quick-show', listener);
      return () => { ipcRenderer.removeListener('relay:quick-show', listener); };
    },
    list: () => invoke('quick', { action: 'list' }),
    fit: rows => { void invoke('quick', { action: 'fit', rows }).catch(() => {}); },
    dismiss: () => { void invoke('quick', { action: 'dismiss' }).catch(() => {}); },
    select: (action, id) => invoke('quick', { action, id }),
  };
  contextBridge.exposeInMainWorld('quickSearch', Object.freeze(panel));
} else {
  contextBridge.exposeInMainWorld('relay', Object.freeze(api));
}
