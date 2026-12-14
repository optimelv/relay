import type { AgentId, Snapshot } from './types.js';
import { cleanDescription, packageName, skillFiles, textMatches } from './library-organization.js';
import { installationScope } from './installation-scope.js';
import { libraryColor } from '../lib/library-color.js';

export const shortcutLabels = { 'Alt+R': '⌥R', 'Alt+Command+R': '⌥⌘R', off: 'Off' } as const;
export type SearchShortcut = keyof typeof shortcutLabels;
export type ShortcutStatus = { preference: SearchShortcut; active: boolean };
export type SearchTarget = { packageId: string; skill: string; projectId: string | null };
export type QuickSearchRow = {
  id: string;
  skill: string;
  library: string;
  tint: string;
  description: string;
  terms: string;
  agent: AgentId;
  scope: string;
  packageId: string;
};

export interface QuickSearchApi {
  onShow(callback: () => void): () => void;
  list(): Promise<QuickSearchRow[]>;
  fit(rows: number): void;
  dismiss(): void;
  select(action: 'open' | 'copy', id: string): Promise<void>;
}

// Send the palette only the text it can display/search. No filesystem paths,
// update plans, credentials, or privileged agent methods cross this bridge.
export function quickSearchRows(snapshot: Snapshot): QuickSearchRow[] {
  const project = snapshot.projects.find(p => p.id === snapshot.selectedProjectId)?.name;
  return snapshot.packages.flatMap(pack => {
    const library = packageName(pack);
    const tint = libraryColor(pack);
    return skillFiles(pack).map(item => {
      const description = item.shortDescription?.text || cleanDescription(item.description);
      return {
        id: item.id, packageId: pack.id, skill: item.name, library, tint, agent: item.agent,
        description, scope: installationScope(item, project),
        terms: [item.name, library, item.description.slice(0, 4000), description, ...(item.classification?.tags || [])].join(' '),
      };
    });
  });
}

export function quickMatches(items: QuickSearchRow[], agents: AgentId[], query: string) {
  const q = query.trim().toLowerCase();
  const matches = new Map<string, { row: QuickSearchRow; agents: AgentId[]; rank: number }>();
  for (const row of items) {
    if (!agents.includes(row.agent)) continue;
    const key = JSON.stringify([row.packageId, row.scope, row.skill]);
    const rank = !q ? 0 : row.skill.toLowerCase() === q ? 0 : textMatches(row.skill, q) ? 1 :
      textMatches(row.library, q) ? 2 : textMatches(row.terms, q) ? 3 : 4;
    const found = matches.get(key);
    if (!found) matches.set(key, { row, rank, agents: [row.agent] });
    else {
      if (rank < found.rank) { found.rank = rank; found.row = row; }
      if (!found.agents.includes(row.agent)) found.agents.push(row.agent);
    }
  }
  return [...matches.values()].filter(item => item.rank < 4)
    .sort((a, b) => a.rank - b.rank || a.row.skill.localeCompare(b.row.skill) || a.row.library.localeCompare(b.row.library));
}
