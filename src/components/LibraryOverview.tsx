import type { MouseEvent } from 'react';
import type { PackageRecord } from '../shared/types';
import { libraryTopics, organizationOf, packageName, skillFiles, skillInView, type TopicId } from '../shared/library-organization';
import { count } from '../lib/utils';
import { FolderObject } from './FolderCard';
import { ArrowIcon, ChevronIcon } from './Icons';

export function TopicFolders({ packages, selectedId, disabled, onOpen, agent = 'all' }: { agent?: 'all' | 'codex' | 'claude'; packages: PackageRecord[]; selectedId?: TopicId; disabled: boolean; onOpen: (id: TopicId) => void }) {
  return <nav className="topic-shelf" aria-label="Skill topics" aria-busy={disabled}>
    {libraryTopics.map(topic => {
      const members = packages.filter(pack => skillFiles(pack).some(item => skillInView(item, topic.id, '', agent)));
      if (!members.length) return null;
      return <button key={topic.id} data-topic-id={topic.id} className="topic-folder" aria-pressed={selectedId === topic.id} disabled={disabled} onClick={() => onOpen(topic.id)} title={topic.description} aria-label={`Open ${topic.name}, ${count(members.length, 'library', 'libraries')}`}>
        <span className="topic-object" aria-hidden="true"><FolderObject tone={topic.tone}/></span>
        <span className="topic-copy"><span className="topic-name">{topic.name}</span><span className="topic-count">{count(members.length, 'library', 'libraries')}</span></span>
      </button>;
    })}
  </nav>;
}

export function IntegrationList({ packages, disabled, onInspect }: { packages: PackageRecord[]; disabled: boolean; onInspect: (pack: PackageRecord, event: MouseEvent<HTMLButtonElement>) => void }) {
  return <div className="integration-list">{(['integration', 'uninspected'] as const).map(kind => {
    const items = packages.filter(pack => organizationOf(pack).kind === kind);
    if (!items.length) return null;
    return <section key={kind} aria-label={kind === 'uninspected' ? 'Uninspected account packages' : 'Apps and tools'}><header><h2>{kind === 'uninspected' ? 'Account apps' : 'Apps & tools'}</h2></header>{items.map(pack => {
      const summary = organizationOf(pack).summary;
      const description = ['Agent tools without bundled skills.', 'Package contents are not available locally.', 'Codex plugin', 'Claude Code plugin'].includes(summary) ? '' : summary;
      const agents = [...new Set(pack.installations.map(item => item.agent === 'codex' ? 'Codex' : 'Claude Code'))].join(', ');
      return <div className="integration-row" key={pack.id}>
      <button disabled={disabled} onClick={event => onInspect(pack, event)} aria-label={`Inspect ${pack.name}`} aria-haspopup="dialog"><span className="integration-mark" aria-hidden="true">{packageName(pack).slice(0, 1).toUpperCase()}</span><span className="integration-copy"><b>{packageName(pack)}</b>{description && <span>{description}</span>}</span><span className="integration-type">{kind === 'uninspected' ? 'Contents unknown' : agents}</span><ChevronIcon size={16}/></button>

    </div>; })}</section>;
  })}</div>;
}
