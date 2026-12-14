import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import type { AgentId, PackageRecord } from '../shared/types';
import { libraryTopics, organizationOf, packageName, skillFiles, skillInView, type TopicId } from '../shared/library-organization';
import { duplicateLibraryLabels } from '../lib/library-labels';
import { libraryColor } from '../lib/library-color';
import { ChevronIcon, FolderIcon } from './Icons';

type Scope = 'all' | AgentId;
interface AgentLibraryTreeProps {
  packages: PackageRecord[];
  active: boolean;
  agent: Scope;
  topic?: TopicId;
  libraryId: string | null;
  disabled: boolean;
  onSelect: (agent: Scope, topic?: TopicId, libraryId?: string) => void;
}

// Nested navigation keeps separate disclosure buttons; arrow keys follow the visible label rows.
export function navigateLibraryTree(event: KeyboardEvent<HTMLElement>) {
  if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
  if (!button) return;
  const root = event.currentTarget;
  const labels = [...root.querySelectorAll<HTMLButtonElement>('[data-tree-label]:not(:disabled)')];
  const row = button.closest<HTMLElement>('.agent-tree-row');
  const label = row?.querySelector<HTMLButtonElement>('[data-tree-label]') || button;
  const index = labels.indexOf(label);
  const disclosure = row?.querySelector<HTMLButtonElement>('.tree-disclosure');
  const expanded = disclosure?.getAttribute('aria-expanded') === 'true';
  event.preventDefault();
  if (event.key === 'Home') labels[0]?.focus();
  else if (event.key === 'End') labels.at(-1)?.focus();
  else if (event.key === 'ArrowDown') labels[Math.min(index + 1, labels.length - 1)]?.focus();
  else if (event.key === 'ArrowUp') labels[Math.max(index - 1, 0)]?.focus();
  else if (event.key === 'ArrowRight') {
    if (disclosure && !expanded) disclosure.click();
    else if (disclosure) labels[index + 1]?.focus();
  } else if (disclosure && expanded) disclosure.click();
  else row?.parentElement?.parentElement?.closest('li')?.querySelector<HTMLButtonElement>(':scope > .agent-tree-row [data-tree-label]')?.focus();
}

export function AgentLibraryTree({ packages, active, agent, topic, libraryId, disabled, onSelect }: AgentLibraryTreeProps) {
  const root = useRef<HTMLElement | null>(null);
  const revealed = useRef('');
  const libraries = packages.filter(pack => organizationOf(pack).kind === 'skills');
  const hints = duplicateLibraryLabels(libraries);
  const pathTopic = topic || (libraryId ? libraryTopics.find(entry => libraries.some(pack => pack.id === libraryId && skillFiles(pack).some(item => skillInView(item, entry.id, '', agent))))?.id : undefined);
  const [openTopics, setOpenTopics] = useState(() => new Set(active && pathTopic ? [`${agent}:${pathTopic}`] : []));
  useEffect(() => {
    if (!active) return;
    if (pathTopic) setOpenTopics(current => new Set(current).add(`${agent}:${pathTopic}`));
  }, [active, agent, pathTopic, libraryId]);
  useLayoutEffect(() => {
    const key = `${agent}:${pathTopic}:${libraryId}`;
    if (!active || !libraryId || revealed.current === key) return;
    const selected = root.current?.querySelector<HTMLElement>('[data-tree-library][aria-current="page"]');
    if (selected) { selected.scrollIntoView({ block: 'nearest' }); revealed.current = key; }
  }, [active, agent, pathTopic, libraryId, openTopics]);
  const toggle = (set: typeof setOpenTopics, key: string) => set(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const topics = (scope: Scope) => <ul className="agent-tree-topics" id={`agent-tree-${scope}`} aria-label={`${scope === 'all' ? 'All' : scope === 'codex' ? 'Codex' : 'Claude Code'} topics`}>
    {libraryTopics.map(entry => {
      const members = libraries.filter(pack => skillFiles(pack).some(item => skillInView(item, entry.id, '', scope)));
      if (!members.length) return null;
      const key = `${scope}:${entry.id}`, expanded = openTopics.has(key);
      const selected = active && agent === scope && pathTopic === entry.id;
      return <li key={key}>
        <div className="agent-tree-row">
          <button className="tree-disclosure" disabled={disabled} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${scope === 'all' ? '' : scope === 'codex' ? 'Codex ' : 'Claude Code '}${entry.name} libraries`} aria-expanded={expanded} aria-controls={`topic-tree-${key}`} onClick={() => toggle(setOpenTopics, key)}><ChevronIcon size={14}/></button>
          <button data-tree-label className={`tree-label${selected && !libraryId ? ' active' : ''}`} disabled={disabled} title={entry.name} aria-current={selected && !libraryId ? 'page' : undefined} onClick={() => onSelect(scope, entry.id)}><FolderIcon size={15} style={{ color: `var(--folder-dark-${entry.tone})` } as CSSProperties}/><span className="tree-label-text">{entry.name}</span><small>{members.length}</small></button>
        </div>
        {expanded && <ul id={`topic-tree-${key}`} className="agent-tree-libraries" aria-label={`${entry.name} libraries`}>{members.map(pack => <li key={pack.id}><div className="agent-tree-row"><button data-tree-label data-tree-library={pack.id} className={`tree-label${selected && libraryId === pack.id ? ' active' : ''}`} disabled={disabled} title={hints.has(pack.id) ? `${pack.name}, ${hints.get(pack.id)!.tree}` : pack.name} aria-label={`Open ${packageName(pack)}${hints.has(pack.id) ? `, ${hints.get(pack.id)!.tree}` : ''} for ${scope === 'all' ? 'all agents' : scope === 'codex' ? 'Codex' : 'Claude Code'} in ${entry.name}`} aria-current={selected && libraryId === pack.id ? 'page' : undefined} onClick={() => onSelect(scope, entry.id, pack.id)}><FolderIcon size={14} style={{ color: libraryColor(pack) }}/><span className="tree-label-text">{hints.has(pack.id) ? <><span>{packageName(pack)}</span><span className="tree-disambiguation">{hints.get(pack.id)!.tree}</span></> : packageName(pack)}</span><small>{new Set(skillFiles(pack).filter(item => skillInView(item, entry.id, '', scope)).map(item => item.name)).size}</small></button></div></li>)}</ul>}
      </li>;
    })}
  </ul>;
  const visible = libraries.filter(pack => skillFiles(pack).some(item => agent === 'all' || item.agent === agent));
  return <nav ref={root} className="agent-library-tree" aria-label="Skill topics" onKeyDown={navigateLibraryTree}>
    <div className="agent-tree-row"><button data-tree-label data-all-libraries className={`tree-label tree-all${active && !topic && !libraryId ? ' active' : ''}`} aria-current={active && !topic && !libraryId ? 'page' : undefined} disabled={disabled} onClick={() => onSelect(agent)}><FolderIcon size={16}/><span className="tree-label-text">All libraries</span><small>{visible.length}</small></button></div>
    <h2 className="tree-section-name">Topics</h2>
    {topics(agent)}
  </nav>;
}
