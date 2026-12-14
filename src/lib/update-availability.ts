import type { AgentId, Installation, PackageRecord } from '../shared/types';
import { agentAvailability } from './availability';

export function updateUnavailableReason(item: Installation): string | null {
  if (item.staleAt) return 'Refresh the library before reviewing updates.';
  if (item.pluginOrigin === 'account') return 'Updates managed by your Codex account.';
  if (item.pluginId || item.scope === 'plugin' || item.scope === 'managed') return `Updates managed by ${item.agent === 'codex' ? 'Codex' : 'Claude Code'}.`;
  if (item.readOnlyReason) return item.readOnlyReason;
  if (!item.source?.repository && !item.adoptableSource?.repository) return 'A recorded installation source is required.';
  return null;
}

export function needsUpdateSource(item: Installation): boolean {
  return !item.source && !item.adoptableSource && !item.staleAt && !item.pluginId &&
    !item.readOnlyReason && (item.scope === 'user' || item.scope === 'project');
}

export function updateInstallations(pack: PackageRecord, agent: AgentId | 'all' = 'all', state?: 'available' | 'modified'): Installation[] {
  return agentAvailability(pack.installations.filter(item => agent === 'all' || item.agent === agent)).owners
    .filter(item => !state || (item.updateState ?? pack.updateState) === state);
}
