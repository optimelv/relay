import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type { PackageRecord } from '../shared/types';
import { matchingSkills, packageName, skillInView, type TopicId } from '../shared/library-organization';
import { count } from '../lib/utils';
import { updateInstallations } from '../lib/update-availability';
import { duplicateLibraryLabels } from '../lib/library-labels';
import { libraryColor } from '../lib/library-color';
import { FolderObject } from './FolderCard';
import { AgentTags } from './AgentTags';
import { ArrowIcon, RefreshIcon, WarningIcon } from './Icons';
import { SkillList, skillGroups } from './SkillList';

interface LibraryBrowserProps {
  packages: PackageRecord[];
  selectedId: string | null;
  initialSkill?: string;
  query: string;
  readerQuery?: string;
  topic?: TopicId;
  tag?: string;
  agent?: 'all' | 'codex' | 'claude';
  disabled: boolean;
  onSelect: (id: string) => void;
  onManage: (pack: PackageRecord, event: MouseEvent<HTMLButtonElement>) => void;
}

export function LibraryBrowser({ packages, selectedId, initialSkill, query, readerQuery = '', topic, tag = '', agent = 'all', disabled, onSelect, onManage }: LibraryBrowserProps) {
  const active = packages.find(pack => pack.id === selectedId);
  const [target, setTarget] = useState<{ packageId: string; name: string; query: string } | null>(
    initialSkill && active ? { packageId: active.id, name: initialSkill, query } : null,
  );
  const reader = useRef<HTMLElement | null>(null);
  const selection = useRef<HTMLElement | null>(null);
  const selectionPosition = useRef<{ scope: string; top: number } | null>(null);
  const scope = JSON.stringify([query, topic, tag, agent]);
  const open = (id: string) => {
    if (selection.current) selectionPosition.current = { scope, top: selection.current.scrollTop };
    onSelect(id);
  };
  useLayoutEffect(() => {
    reader.current?.scrollTo({ top: 0 });
    if (!active && selection.current) {
      selection.current.scrollTop = selectionPosition.current?.scope === scope ? selectionPosition.current.top : 0;
    }
  }, [active?.id, query, topic, tag, agent, scope]);

  const scopedSkills = (pack: PackageRecord) => skillGroups(pack).map(([name, items]) => [name, items.filter(item => skillInView(item, topic, tag, agent))] as [string, typeof items]).filter(([, items]) => items.length);
  const memberMatches = (pack: PackageRecord) => {
    const names = new Set(matchingSkills({ ...pack, installations: scopedSkills(pack).flatMap(([, items]) => items) }, query).map(item => item.name));
    return scopedSkills(pack).filter(([name]) => names.has(name));
  };

  const scopeHints = duplicateLibraryLabels(packages);
  if (!active) return <section ref={selection} className="library-browser library-selection" aria-label="Skill libraries" aria-busy={disabled}>
    <div className="library-selection-grid">{packages.map(pack => {
      const name = packageName(pack);
      const hint = scopeHints.get(pack.id)?.scope;
      const tint = libraryColor(pack);
      const matches = memberMatches(pack);
      const skills = scopedSkills(pack);
      const installations = skills.flatMap(([, items]) => items);
      const stale = installations.some(item => item.staleAt);
      const state = stale ? '' : updateInstallations(pack, agent, 'modified').length ? 'Local changes' : updateInstallations(pack, agent, 'available').length ? 'Update' : '';
      const agents = [...new Set(installations.map(item => item.agent === 'codex' ? 'Codex' : 'Claude Code'))].join(', ');
      return <article className="library-tile" key={pack.id}>
        <button data-library-id={pack.id} className="library-tile-button" title={`${pack.name}\n${agents}${hint ? `, ${hint}` : ''}${stale ? '\nLast confirmed, availability unknown' : state ? `\n${state}` : ''}`} disabled={disabled} onClick={() => { setTarget(null); open(pack.id); }} aria-label={`Open ${name}, ${count(skills.length, 'skill')}, ${agents}${hint ? `, ${hint}` : ''}${stale ? ', last confirmed, availability unknown' : state ? `, ${state}` : ''}`}>
          <span className="library-tile-object" aria-hidden="true"><FolderObject tint={tint}/>{(stale || state) && <span className="library-state" title={stale ? 'Last confirmed, availability unknown' : state}>{!stale && state === 'Update' ? <RefreshIcon size={14}/> : <WarningIcon size={14}/>}</span>}</span>
          <span className="library-tile-copy"><b>{name}</b><span className="library-tile-meta">{count(skills.length, 'skill')}{hint && <span className="installation-scope">{hint}</span>}</span>{agent === 'all' && <AgentTags agents={installations.map(item => item.agent)}/>}</span>
        </button>
        {matches.length > 0 && <ul className="library-member-matches" aria-label={`Matching skills in ${pack.name}`}>{matches.map(([skill]) => <li key={skill}><button disabled={disabled} onClick={() => { setTarget({ packageId: pack.id, name: skill, query }); open(pack.id); }} aria-label={`Read ${skill} in ${pack.name}`} title={skill}>{skill.split(':').at(-1)}<ArrowIcon size={12}/></button></li>)}</ul>}
      </article>;
    })}</div>
  </section>;

  const skills = scopedSkills(active);
  const visibleSkills = skills;
  const chosenSkill = target?.packageId === active.id && target.query === query && visibleSkills.some(([name]) => name === target.name) ? target.name : undefined;
  return <div className="library-browser library-reading" aria-busy={disabled}>
    <section ref={reader} className="library-reader" aria-label={`${count(visibleSkills.length, 'skill')} in ${packageName(active)}`} aria-labelledby="workspace-title">
      {skills.length ? <SkillList key={`${active.id}:${query}:${topic || ''}:${tag}:${agent}:${chosenSkill || ''}`} skills={visibleSkills} initialSkill={chosenSkill} searchQuery={readerQuery} variant="reader"/> : <p className="field-help">No individual skill descriptions are available locally.</p>}
    </section>
  </div>;
}
