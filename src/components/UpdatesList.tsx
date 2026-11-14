import { useId, useState, type MouseEvent } from 'react';
import type { AgentId, Installation, PackageRecord } from '../shared/types';
import { packageName } from '../shared/library-organization';
import { count } from '../lib/utils';
import { updateInstallations, updateUnavailableReason } from '../lib/update-availability';
import { BusyIndicator } from './BusyIndicator';
import { AgentTags } from './AgentTags';
import { ChevronIcon } from './Icons';
import { Button } from './ui/button';

interface UpdatesListProps {
  packages: PackageRecord[];
  agent?: AgentId | 'all';
  disabled: boolean;
  actionBusy: string | null;
  onUpdate: (installation: Installation) => void;
  onInspect: (pack: PackageRecord, event: MouseEvent<HTMLButtonElement>) => void;
}

function scopeLabel(item: Installation) {
  if (item.pluginOrigin === 'account') return 'Codex account';
  if (item.scope === 'plugin') return `Plugin · ${item.pluginScope || 'managed'}`;
  if (item.scope === 'managed') return 'Managed';
  return item.scope === 'project' ? 'Project' : 'User';
}

function UpdateLibrary({ pack, state, agent, disabled, actionBusy, onUpdate, onInspect }: Omit<UpdatesListProps, 'packages'> & { pack: PackageRecord; state: 'available' | 'modified' }) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const owners = updateInstallations(pack, agent, state);
  const eligible = owners.filter(item => !updateUnavailableReason(item));
  const single = eligible.length === 1 ? eligible[0] : null;
  const busy = disabled || Boolean(actionBusy);
  const pending = owners.some(item => item.id === actionBusy);

  return <article className="update-library" aria-busy={pending}>
    <header className="update-library-header">
      <div className="update-library-identity"><h3>{packageName(pack)}</h3><p><AgentTags agents={owners.map(item => item.agent)}/>{owners.length > 1 && <span>{count(owners.length, 'installation')}</span>}{!eligible.length && <span>Update unavailable</span>}</p></div>
      <div className="update-library-actions">
        {single ? <Button variant="outline" disabled={busy} onClick={() => onUpdate(single)} aria-label={`Review update for ${single.name} in ${single.agent === 'codex' ? 'Codex' : 'Claude Code'} · ${scopeLabel(single)}`}>{pending && <BusyIndicator/>}{pending ? 'Preparing…' : 'Review update'}</Button> : eligible.length ? <Button variant="outline" disabled={busy} aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(!expanded)}>Show installations</Button> : <Button variant="outline" disabled={busy} onClick={event => onInspect(pack, event)}>Manage library</Button>}
        <Button className="plain-icon update-details-toggle" variant="ghost" aria-label={`${expanded ? 'Hide' : 'Show'} installation details for ${packageName(pack)}`} aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(!expanded)}><ChevronIcon size={16}/></Button>
      </div>
    </header>
    <div className="update-library-details" id={detailsId} hidden={!expanded}>
      {state === 'modified' && <p className="update-installation-status">Local edits or a missing baseline block replacement. Local edits are preserved.</p>}
      {owners.length ? <ul className="update-installations">{owners.map(item => {
        const reason = updateUnavailableReason(item);
        const itemPending = actionBusy === item.id;
        return <li className="update-installation" key={item.id} aria-busy={itemPending}>
          <div className="update-installation-copy">
            <p className="update-installation-meta"><b>{item.agent === 'codex' ? 'Codex' : 'Claude Code'}</b><span>{scopeLabel(item)}</span>{item.version && <span>v{item.version}</span>}</p>
            {owners.length > 1 && <p className="update-installation-name">{item.name}</p>}

            {reason && <p className="update-installation-status">{reason}</p>}
          </div>
          {!reason && !single && <Button variant="outline" disabled={busy} onClick={() => onUpdate(item)} aria-label={`Review update for ${item.name} in ${item.agent === 'codex' ? 'Codex' : 'Claude Code'} · ${scopeLabel(item)}`}>{itemPending && <BusyIndicator/>}{itemPending ? 'Preparing review…' : 'Review update'}</Button>}
        </li>;
      })}</ul> : <p className="field-help">Installation record unavailable. Manage this library to inspect its bundled skills.</p>}
      {eligible.length > 0 && <Button variant="outline" disabled={busy} onClick={event => onInspect(pack, event)}>Manage library</Button>}
    </div>
  </article>;
}

export function UpdatesList({ packages, agent = 'all', ...actions }: UpdatesListProps) {
  const available = packages.filter(pack => updateInstallations(pack, agent, 'available').length > 0);
  const modified = packages.filter(pack => updateInstallations(pack, agent, 'modified').length > 0);
  return <section className="updates-list" aria-label="Library updates" aria-busy={actions.disabled || Boolean(actions.actionBusy)}>
    <section className="updates-group available" aria-label="Updates available">
      <h2>Updates available <span>{available.length.toLocaleString()}</span></h2>
      {available.length ? available.map(pack => <UpdateLibrary key={pack.id} pack={pack} state="available" agent={agent} {...actions}/>) : <p className="field-help">No available updates in this view.</p>}
    </section>
    {modified.length > 0 && <details className="updates-group modified"><summary><h2>Local changes <span>{modified.length.toLocaleString()}</span></h2><span>Review required</span><ChevronIcon size={16}/></summary>
      {modified.map(pack => <UpdateLibrary key={pack.id} pack={pack} state="modified" agent={agent} {...actions}/>)}
    </details>}
  </section>;
}
