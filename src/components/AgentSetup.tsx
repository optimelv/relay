import { useEffect, useRef, useState } from 'react';
import type { AgentId, AgentSetupAction, AgentSetupStatus } from '../shared/types';
import { AgentTags } from './AgentTags';
import { BusyIndicator } from './BusyIndicator';
import { Button } from './ui/button';

const names = { codex: 'Codex', claude: 'Claude Code' };
const pendingLabels: Record<AgentSetupAction, string> = {
  install: 'Installing…', enable: 'Enabling…', 'sign-in': 'Waiting for sign-in…', test: 'Testing…',
};

export function AgentSetup({ disabled = false }: { disabled?: boolean }) {
  const [agents, setAgents] = useState<AgentSetupStatus[] | null>(null);
  const [error, setError] = useState<{ id?: AgentId; text: string } | null>(null);
  const [pending, setPending] = useState<{ id: AgentId; action: AgentSetupAction } | null>(null);
  const [tested, setTested] = useState<AgentId[]>([]);
  const running = useRef(false);

  useEffect(() => {
    let active = true;
    void window.relay.agentSetupStatus!().then(value => { if (active) setAgents(value); }, () => {
      if (active) setError({ text: 'Could not check installed agents. Reopen setup to try again.' });
    });
    return () => { active = false; };
  }, []);

  async function apply(id: AgentId, action: AgentSetupAction) {
    if (running.current || disabled) return;
    running.current = true;
    setError(null);
    setPending({ id, action });
    try {
      const next = await window.relay.applyAgentSetup!(id, action);
      setAgents(current => current?.map(item => item.id === id ? next : item) ?? [next]);
      if (action === 'enable' || action === 'test') setTested(current => [...new Set([...current, id])]);
    } catch (reason) {
      const text = reason instanceof Error ? reason.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : 'Setup could not finish.';
      setError({ id, text });
    } finally {
      running.current = false;
      setPending(null);
    }
  }

  if (!agents) return error ? <p role="alert">{error.text}</p> : <p className="agent-setup-state" role="status"><BusyIndicator/>Checking agents…</p>;
  return <div className="agent-setup-list">
    {agents.map(item => {
      const primary = !item.installed ? 'install' : item.tools === 'missing' ? 'enable' : item.tools === 'enabled' ? 'test' : null;
      const label = primary === 'install' ? `Install ${names[item.id]}` : primary === 'enable' ? 'Enable Relay tools' : 'Test connection';
      const pendingAction = pending?.id === item.id ? pending.action : null;
      const status = !item.installed ? 'CLI not installed' : item.tools === 'conflict' ? 'Existing MCP configuration' : item.tools === 'unavailable' ? 'MCP status unavailable' : tested.includes(item.id) ? 'Connection verified' : item.tools === 'enabled' ? 'Tools enabled' : 'CLI installed';
      const actionButton = (action: AgentSetupAction, text: string) => (
        <Button size="sm" variant="outline" disabled={disabled || Boolean(pending)} aria-label={action === 'install' ? text : `${text} for ${names[item.id]}`} onClick={() => void apply(item.id, action)}>
          {pendingAction === action ? <><BusyIndicator/>{pendingLabels[action]}</> : text}
        </Button>
      );
      return <div className="agent-setup-row" key={item.id}>
        <div className="agent-setup-summary">
          <AgentTags agents={[item.id]}/>
          <span className="agent-setup-state" role="status">{status}{item.installed && item.auth === 'signed-in' ? <span>Signed in</span> : null}</span>
        </div>
        <div className="agent-setup-actions">
          {item.installed && item.auth === 'signed-out' && actionButton('sign-in', 'Sign in')}
          {primary && actionButton(primary, label)}
        </div>
        {error?.id === item.id && <p className="agent-setup-error" role="alert">{error.text}</p>}
      </div>;
    })}
  </div>;
}
