import type { AgentId } from '../shared/types';

export function AgentTags({ agents }: { agents: AgentId[] }) {
  return <span className="agent-tags">{[...new Set(agents)].map(id => <span key={id} className={`agent-tag ${id}`}>{id === 'codex' ? 'Codex' : 'Claude Code'}</span>)}</span>;
}
