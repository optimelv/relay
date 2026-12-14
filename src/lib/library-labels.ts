import type { PackageRecord } from '../shared/types';
import { packageName, skillFiles } from '../shared/library-organization';
import { installationScope } from '../shared/installation-scope';

// Only spend a second label on a name that points at more than one library.
export function duplicateLibraryLabels(packages: PackageRecord[]) {
  const groups = new Map<string, PackageRecord[]>();
  const hints = new Map<string, { tree: string; scope?: string }>();
  for (const pack of packages) {
    const name = packageName(pack).toLowerCase();
    const group = groups.get(name);
    if (group) group.push(pack);
    else groups.set(name, [pack]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const entries = group.map(pack => {
      const rows = skillFiles(pack);
      const agents = [...new Set(rows.map(item => item.agent === 'codex' ? 'Codex' : 'Claude Code'))].join(', ');
      const scope = [...new Set(rows.map(item => installationScope(item)))].join(', ');
      return { pack, agents, scope };
    });
    const distinctScope = new Set(entries.map(row => row.scope)).size > 1;
    for (const { pack, agents, scope } of entries) {
      hints.set(pack.id, { tree: distinctScope ? scope : agents, scope: distinctScope ? scope : undefined });
    }
  }
  return hints;
}
