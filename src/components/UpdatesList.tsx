import { useId, useState, type MouseEvent } from 'react';
import type { AgentId, Installation, PackageRecord, Snapshot } from '../shared/types';
import { installationScope } from '../shared/installation-scope';
import { packageName } from '../shared/library-organization';
import { count } from '../lib/utils';
import { needsUpdateSource, updateInstallations, updateUnavailableReason } from '../lib/update-availability';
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
  check?: Snapshot['skillUpdateCheck'];
  checking?: boolean;
  projectName?: string;
  recent?: Snapshot['recentChanges'];
  onUndo?: (id: string) => void;
}

const changeLabel = { install: 'Installed', update: 'Updated', remove: 'Removed', adopt: 'Source linked' };

function UpdateLibrary({ pack, state, agent, projectName, disabled, actionBusy, onUpdate, onInspect }: Omit<UpdatesListProps, 'packages'> & { pack: PackageRecord; state: 'available' | 'modified' }) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const scopeLabel = (item: Installation) => installationScope(item, projectName);
  const owners = updateInstallations(pack, agent, state);
  const eligible = owners.filter(item => !updateUnavailableReason(item));
  const single = eligible.length === 1 ? eligible[0] : null;
  const busy = disabled || Boolean(actionBusy);
  const pending = owners.some(item => item.id === actionBusy);

  return <article className="update-library" aria-busy={pending}>
    <header className="update-library-header">
      <div className="update-library-identity"><h3>{packageName(pack)}</h3><p><AgentTags agents={(single ? [single] : owners).map(item => item.agent)}/>{single && <span className="installation-scope">{scopeLabel(single)}</span>}{owners.length > 1 && <span>{count(owners.length, 'installation')}</span>}{!eligible.length && <span>Update unavailable</span>}</p></div>
      <div className="update-library-actions">
        {single ? <Button variant="outline" disabled={busy} onClick={() => onUpdate(single)} aria-label={`Review update for ${single.name} in ${single.agent === 'codex' ? 'Codex' : 'Claude Code'}, ${scopeLabel(single)}`}>{pending && <BusyIndicator/>}{pending ? 'Preparing…' : 'Review update'}</Button> : eligible.length ? <Button variant="outline" className="update-details-toggle multi-install" disabled={busy} aria-expanded={expanded} aria-controls={detailsId} aria-label={`${expanded ? 'Hide' : 'Show'} installations for ${packageName(pack)}`} onClick={() => setExpanded(!expanded)}>{expanded ? 'Hide installations' : 'Show installations'}<ChevronIcon size={15}/></Button> : <Button variant="outline" disabled={busy} onClick={event => onInspect(pack, event)}>Manage library</Button>}
        {(single || !eligible.length) && <Button className="plain-icon update-details-toggle" variant="ghost" aria-label={`${expanded ? 'Hide' : 'Show'} installation details for ${packageName(pack)}`} aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpanded(!expanded)}><ChevronIcon size={16}/></Button>}
      </div>
    </header>
    <div className="update-library-details" id={detailsId} hidden={!expanded}>
      {state === 'modified' && <p className="update-installation-status">Local edits or a missing baseline block replacement. Local edits are preserved.</p>}
      {owners.length ? <ul className="update-installations">{owners.map(item => {
        const reason = updateUnavailableReason(item);
        const itemPending = actionBusy === item.id;
        const scopeInHeader = single && owners.length === 1;
        return <li className="update-installation" key={item.id} aria-busy={itemPending}>
          <div className="update-installation-copy">
            <p className="update-installation-meta">
              {scopeInHeader ? <b>{item.name}</b> : <><b>{item.agent === 'codex' ? 'Codex' : 'Claude Code'}</b><span className="installation-scope">{scopeLabel(item)}</span></>}
              {item.version && <span>v{item.version}</span>}
            </p>
            {owners.length > 1 && <p className="update-installation-name">{item.name}</p>}

            {reason && <p className="update-installation-status">{reason}</p>}
          </div>
          {!reason && !single && <Button variant="outline" disabled={busy} onClick={() => onUpdate(item)} aria-label={`Review update for ${item.name} in ${item.agent === 'codex' ? 'Codex' : 'Claude Code'}, ${scopeLabel(item)}`}>{itemPending && <BusyIndicator/>}{itemPending ? 'Preparing review…' : 'Review update'}</Button>}
        </li>;
      })}</ul> : <p className="field-help">Installation record unavailable. Manage this library to inspect its bundled skills.</p>}
      {eligible.length > 0 && <Button variant="outline" disabled={busy} onClick={event => onInspect(pack, event)}>Manage library</Button>}
    </div>
  </article>;
}

export function UpdatesList({ packages, agent = 'all', check, checking, recent, onUndo, ...actions }: UpdatesListProps) {
  const changes = recent?.filter(item => agent === 'all' || agent === item.agent) || [];
  const available = packages.filter(pack => updateInstallations(pack, agent, 'available').length > 0);
  const modified = packages.filter(pack => updateInstallations(pack, agent, 'modified').length > 0);
  const unlinked = packages.flatMap(pack => {
    const owners = updateInstallations(pack, agent).filter(needsUpdateSource);
    return owners.length ? [{ pack, owners }] : [];
  });
  const empty = checking ? 'Checking GitHub sources…' : !check ? 'Run a check to look for skill updates.'
    : !check.checked ? 'No sources verified in the last check.'
    : 'No updates from checked sources in this view.';
  return <section className="updates-list" aria-label="Library updates" aria-busy={actions.disabled || Boolean(actions.actionBusy)}>
    <section className="updates-group available" aria-label="Updates available">
      <h2>Updates available <span>{available.length.toLocaleString()}</span></h2>
      {available.length ? available.map(pack => <UpdateLibrary key={pack.id} pack={pack} state="available" agent={agent} {...actions}/>) : <p role="status" className="field-help">{empty}</p>}
    </section>
    {!checking && Boolean(check?.failures.length) && <details className="updates-group modified">
      <summary><h2>Checks failed <span>{check!.failures.length.toLocaleString()}</span></h2><ChevronIcon size={16}/></summary>
      <ul className="check-failures">{check!.failures.map((failure, index) => <li key={index}>{failure}</li>)}</ul>
    </details>}
    {modified.length > 0 && <details className="updates-group modified"><summary><h2>Local changes <span>{modified.length.toLocaleString()}</span></h2><span>Review required</span><ChevronIcon size={16}/></summary>
      {modified.map(pack => <UpdateLibrary key={pack.id} pack={pack} state="modified" agent={agent} {...actions}/>)}
    </details>}
    {changes.length > 0 && onUndo && <details className="recent-changes updates-group modified" onToggle={event => {
      if (event.currentTarget.open) event.currentTarget.querySelector('li')?.scrollIntoView({ block: 'nearest' });
    }}>
      <summary><h2>Recent changes</h2><ChevronIcon size={16}/></summary>
      <ul className="update-installations">{changes.map(change => {
        const owner = change.agent === 'codex' ? 'Codex' : 'Claude Code';
        return <li className="update-installation" key={change.undoId}>
          <div className="update-installation-copy">
            <p className="update-installation-meta"><b>{change.name}</b><span>{changeLabel[change.kind]}</span></p>
            <p className="change-context">{owner}<span className="installation-scope">{change.scope}</span>
              <time dateTime={change.at}>{new Date(change.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time>
            </p>
          </div>
          <Button variant="outline" disabled={actions.disabled} aria-label={`Undo ${change.kind} of ${change.name} in ${owner}, ${change.scope}`} onClick={() => onUndo(change.undoId)}>Undo</Button>
        </li>;
      })}</ul>
    </details>}
    {unlinked.length > 0 && <details className="updates-group modified">
      <summary><h2>Source needed <span>{unlinked.length.toLocaleString()}</span></h2><ChevronIcon size={16}/></summary>
      {unlinked.map(({ pack, owners }) => <article className="update-library" key={pack.id}>
        <header className="update-library-header">
          <div className="update-library-identity"><h3>{packageName(pack)}</h3><p><AgentTags agents={owners.map(item => item.agent)}/><span className="installation-scope">{[...new Set(owners.map(item => installationScope(item, actions.projectName)))].join(', ')}</span></p></div>
          <Button variant="outline" aria-label={`Link source for ${packageName(pack)}, ${[...new Set(owners.map(item => installationScope(item, actions.projectName)))].join(', ')}`} disabled={actions.disabled} onClick={event => actions.onInspect(pack, event)}>Link source</Button>
        </header>
      </article>)}
    </details>}
  </section>;
}
