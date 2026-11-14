import type { AgentId, Snapshot } from '../shared/types';

export const agentPreferencesKey = 'relay-visible-agents';
const supported: AgentId[] = ['codex', 'claude'];

export function visibleAgents(value: unknown): AgentId[] {
  const ids = supported.filter(id => Array.isArray(value) && value.includes(id));
  return ids.length ? ids : [...supported];
}

export function agentView(snapshot: Snapshot | null, agents: AgentId[]): Snapshot | null {
  if (!snapshot) return null;
  return {
    ...snapshot,
    codexAccountInventory: agents.includes('codex') ? snapshot.codexAccountInventory : undefined,
    agents: snapshot.agents.filter(item => agents.includes(item.id)),
    marketplaces: snapshot.marketplaces?.filter(item => agents.includes(item.agent)),
    packages: snapshot.packages.flatMap(pack => {
      const installations = pack.installations.filter(item => agents.includes(item.agent));
      return installations.length ? [{ ...pack, installations }] : [];
    }),
  };
}
