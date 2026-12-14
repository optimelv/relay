import type { ReactNode } from 'react';
import type { AgentStatus } from '../shared/types';

export function AgentStatusLine({ status, action }: { status: Pick<AgentStatus, 'name' | 'available' | 'error' | 'version'>; action?: ReactNode }) {
  const availability = `${status.name} ${status.available ? 'available' : 'unavailable'}`;
  const detail = status.error || status.version;
  return <div className="agent-status-line" title={detail ? `${availability}. ${detail}` : availability}><span className={`connection ${status.available ? 'online' : 'offline'}`} role="img" aria-label={availability}/><span>{status.name}</span>{status.version && <small title={status.version}>{status.version.match(/\b\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?/)?.[0] || status.version}</small>}{action}</div>;
}
