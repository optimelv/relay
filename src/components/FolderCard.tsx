import { libraryColor } from '../lib/library-color';
import type { PackageRecord } from '../shared/types';
import type { CSSProperties, MouseEvent } from 'react';
import { count, sourceLabel } from '../lib/utils';
import { CheckIcon, WarningIcon } from './Icons';
import { ArrowIcon } from './Icons';
import { matchingSkills, organizationOf, packageName, topicTags, type TopicId } from '../shared/library-organization';

export function FolderCard({ pack, topicId, query = '', selected, disabled = false, onSelect }: { pack: PackageRecord; topicId?: TopicId; query?: string; selected: boolean; disabled?: boolean; onSelect: (event: MouseEvent<HTMLButtonElement>) => void }) {
  const agents = new Set(pack.installations.map(item => item.agent));
  const update = pack.updateState === 'available';
  const modified = pack.updateState === 'modified';
  const pluginParts = pack.grouping === 'plugin' ? pack.name.split('@') : [];
  const accountPlugin = pack.installations.some(item => item.pluginOrigin === 'account');
  const stale = accountPlugin && pack.installations.some(item => item.staleAt);
  const emptyPlugin = pack.skillCount === 0 && pack.grouping === 'plugin';
  const displayName = packageName(pack);
  const organization = organizationOf(pack);
  const tint = libraryColor(pack);
  const tags = topicId ? topicTags(topicId, [pack]) : organization.tags;
  const matches = matchingSkills(pack, query);
  const displaySource = accountPlugin ? 'Codex account' : pluginParts.length > 1 ? pluginParts.slice(1).join('@') : pack.source ? sourceLabel(pack.source) : pack.sourceCandidates?.length ? count(pack.sourceCandidates.length, 'matching source') : pack.grouping === 'managed' ? 'Included with Codex' : pack.grouping === 'plugin' ? 'Plugin' : pack.grouping === 'local' ? 'Local group' : 'Source not identified';
  return <article className="folder-entry"><button className={`folder-card ${selected ? 'is-selected' : ''}`} disabled={disabled} onClick={onSelect} aria-pressed={selected} aria-haspopup="dialog" aria-label={`Inspect ${pack.name}, ${emptyPlugin ? accountPlugin ? 'account plugin' : 'plugin, no bundled skills' : count(pack.skillCount, 'skill')}${pack.grouping === 'plugin' ? accountPlugin ? ', Codex account' : ', local plugin' : ''}${stale ? ', stale account inventory, current availability unknown' : ''}${update ? ', update available' : modified ? ', local changes' : ''}`}>
    <span className="folder-stage" aria-hidden="true">
      <FolderObject tint={tint} count={pack.skillCount}/>
      {selected && <span className="folder-selection"><CheckIcon size={14}/></span>}
      {(stale || update || modified) && <span className="folder-state"><WarningIcon size={14}/>{stale ? 'Stale' : update ? 'Update' : 'Local changes'}</span>}
    </span>
    <span className="folder-copy">
      <span className="folder-name" title={pack.name}>{displayName}</span>
      <span className="folder-description">{organization.summary}</span>
      {tags.length > 0 && <span className="task-tags">{tags.slice(0, 2).map(tag => <span key={tag}>{tag}</span>)}</span>}
      {matches.length > 0 && <span className="folder-matches"><span>{count(matches.length, 'matching skill')}</span>{matches.slice(0, 2).map(item => <code key={item.name} title={item.name}>{item.name.split(':').at(-1)}</code>)}</span>}
      <span className="folder-meta"><span>{emptyPlugin ? 'Plugin' : count(pack.skillCount, 'skill')}</span><span className="folder-agents">{[agents.has('codex') && 'Codex', agents.has('claude') && 'Claude Code'].filter(Boolean).join(', ')}</span></span>
    </span>
  </button><div className="folder-origin">{pack.source?.startsWith('https://github.com/') ? <a href={pack.source} target="_blank" rel="noreferrer" aria-label={`Open source for ${displayName}`} title={pack.source}>{sourceLabel(pack.source)}<ArrowIcon size={12}/></a> : <span title={pack.name}>{displaySource}</span>}</div></article>;
}

export function FolderObject({ tone = 6, tint, count }: { tone?: number; tint?: string; count?: number }) {
  return <span className="folder-object" data-source-color={tint ? '' : undefined} style={{ '--folder-tint-dark': tint || `var(--folder-dark-${tone})` } as CSSProperties}>
    <span className="folder-back"/><span className="folder-tab"/><span className="folder-paper folder-paper-back"/><span className="folder-paper folder-paper-middle"/><span className="folder-paper"/><span className="folder-face"><span className="folder-lines"/>{Boolean(count) && <span className="folder-count">{new Intl.NumberFormat().format(count!)}</span>}</span>
  </span>;
}
