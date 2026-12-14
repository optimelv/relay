import type { Installation } from './types.js';

export function projectScope(path?: string, label = 'Project') {
  const name = path?.split('/').filter(Boolean).at(-1);
  return name ? `${label} / ${name}` : label;
}

export function installationScope(item: Installation, activeProject?: string) {
  if (item.pluginOrigin === 'account') return 'Codex account';
  if (item.scope === 'managed') return 'Managed';
  if (item.scope === 'plugin') {
    if (item.pluginScope === 'user') return 'Personal plugin';
    if (!item.pluginScope) return 'Managed plugin';
    return projectScope(item.projectPath || activeProject, item.pluginScope === 'local' ? 'Local plugin' : 'Project plugin');
  }
  return item.scope === 'project' ? projectScope(item.projectPath || activeProject) : 'Personal';
}
