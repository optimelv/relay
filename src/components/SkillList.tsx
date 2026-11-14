import { Button } from "./ui/button";
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Installation, PackageRecord } from '../shared/types';
import { CopyValue } from './CopyValue';
import { ArrowUpRightIcon, ChevronIcon, SearchIcon } from './Icons';
import { librarySource } from '../lib/library-source';
import { groupSkillsByTask } from '../lib/skill-task-groups';
import { count } from '../lib/utils';
import { Input } from './ui/input';
import { textMatches, skillOrganization } from '../shared/library-organization';

export function skillGroups(pack: PackageRecord): Array<[string, Installation[]]> {
  const grouped = new Map<string, Installation[]>();
  for (const item of pack.installations.filter(item => item.path.endsWith('/SKILL.md') || item.path === 'SKILL.md')) {
    const entries = grouped.get(item.name) || [];
    entries.push(item);
    grouped.set(item.name, entries);
  }
  return [...grouped];
}

const availability = (item: Installation) => item.staleAt || item.enabled == null ? 'unknown' : item.enabled ? 'enabled' : 'disabled';
const agentName = (agent: Installation['agent']) => agent === 'codex' ? 'Codex' : 'Claude Code';
const scopeName = { user: 'Personal', project: 'Project', plugin: 'Plugin', managed: 'Built-in' };

function availabilitySummary(installs: Installation[]) {
  return (['codex', 'claude'] as const).flatMap(agent => {
    const rows = installs.filter(item => item.agent === agent);
    if (!rows.length) return [];
    if (rows.length === 1) return [`${agentName(agent)} ${availability(rows[0])}`];
    return [`${agentName(agent)}: ${(['enabled', 'disabled', 'unknown'] as const).flatMap(state => {
      const count = rows.filter(item => availability(item) === state).length;
      return count ? [`${count} ${state}`] : [];
    }).join(', ')}`];
  });
}

function SkillAgents({ installs }: { installs: Installation[] }) {
  const summaries = availabilitySummary(installs);
  return <span className="skill-availability agent-tags">{(['codex', 'claude'] as const).flatMap(agent => {
    const rows = installs.filter(item => item.agent === agent);
    if (!rows.length) return [];
    const states = new Set(rows.map(availability));
    const state = states.size > 1 ? 'Mixed' : states.has('unknown') ? 'Unknown' : states.has('disabled') ? 'Off' : '';
    const label = summaries.find(value => value.startsWith(agentName(agent)))!;
    return [<span key={agent} className={`agent-tag ${agent}${state ? ' has-exception' : ''}`} title={label} aria-label={label}>{agentName(agent)}{state && <span className="skill-agent-state">{state}</span>}</span>];
  })}</span>;
}

function TaskGroup({ task, total, reveal, children }: { task: string; total: number; reveal: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  useEffect(() => { if (reveal) setOpen(true); }, [reveal]);
  return <details className="skill-task-group" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="skill-task-heading"><h2>{task}</h2><span>{count(total, 'skill')}</span><ChevronIcon size={15}/></summary>{children}
  </details>;
}

export function SkillList({ skills, initialQuery = '', initialSkill, searchQuery, variant = 'inspector' }: { skills: Array<[string, Installation[]]>; initialQuery?: string; initialSkill?: string; searchQuery?: string; variant?: 'reader' | 'inspector' }) {
  const [localQuery, setQuery] = useState(initialQuery);
  const query = searchQuery ?? localQuery;
  const target = useRef<HTMLElement | null>(null);
  const filtered = skills.filter(([name, installs]) => installs.some(item => textMatches(`${name} ${item.description} ${item.shortDescription?.text || ''} ${item.classification?.tags.join(' ') || ''}`, query)));
  useEffect(() => {
    if (initialSkill && target.current) {
      target.current.focus({ preventScroll: true });
      target.current.scrollIntoView({ block: 'nearest' });
    }
  }, [initialSkill]);
  return <div className={`skill-list-view skill-list-${variant}`}>
    {(variant !== 'reader' && (skills.length > 5 || query)) && <label className="search skill-search"><SearchIcon/><span className="sr-only">Search skills in this package</span><Input value={query} onChange={event => setQuery(event.target.value)} placeholder={`Search ${new Intl.NumberFormat('en').format(skills.length)} skills…`}/>{query && <Button variant="ghost" className="skill-search-clear" onClick={() => setQuery('')}>Clear</Button>}</label>}
    {query.trim() && <p className="skill-match-count" role="status">{filtered.length} of {skills.length} skills</p>}
    {(variant === 'reader' ? groupSkillsByTask(filtered) : [{ task: '', skills: filtered }]).map(group => { const catalog = <ul className="skill-catalog">{group.skills.map(([name, installs]) => <li key={name} className={initialSkill === name ? 'is-target' : undefined}><details open={initialSkill === name || undefined}><summary aria-label={`${name}, ${availabilitySummary(installs).join(', ')}`} ref={initialSkill === name ? target : undefined}><span className="skill-identity"><b title={name}>{variant === 'reader' ? name.split(':').at(-1) : name}</b><span className="skill-description">{installs.find(item => item.shortDescription)?.shortDescription?.text || installs.find(item => item.description)?.description || 'No description provided.'}</span><SkillAgents installs={installs}/></span><ChevronIcon size={14}/></summary><div className="skill-content">{librarySource({ installations: installs }) && <a className="source-link skill-source" href={librarySource({ installations: installs })} target="_blank" rel="noreferrer">GitHub<ArrowUpRightIcon size={14}/></a>}{variant === 'reader' && name.includes(':') && <code className="skill-full-name">{name}</code>}{skillOrganization(installs.find(item => item.classification) || installs[0]).tags.length > 0 && <div className="task-tags" aria-label="Skill tags">{skillOrganization(installs.find(item => item.classification) || installs[0]).tags.map(tag => <span key={tag}>{tag}</span>)}</div>}{[...new Set(installs.map(item => item.description).filter(Boolean))].map(description => <p key={description}>{description}</p>)}<div className="skill-installations" aria-label="Installations">{installs.map(item => <div className="skill-installation" key={item.id}><span className={`agent-tag ${item.agent}`}>{agentName(item.agent)}</span><span title={item.projectPath}>{item.scope === 'project' && item.projectPath ? item.projectPath.split('/').filter(Boolean).at(-1) : scopeName[item.scope]}</span><span className={`installation-state ${availability(item)}`}>{availability(item) === 'unknown' ? 'Not confirmed' : availability(item) === 'disabled' ? 'Disabled' : 'Enabled'}</span><CopyValue value={item.path} label={`${name} ${item.agent} path`}/></div>)}</div></div></details></li>)}</ul>; return group.task ? <TaskGroup key={group.task} task={group.task} total={group.skills.length} reveal={query || (group.skills.some(([name]) => name === initialSkill) ? initialSkill! : '')}>{catalog}</TaskGroup> : <section key="skills">{catalog}</section>; })}
    {!filtered.length && <p className="field-help" role="status">No skills match “{query}”.</p>}
  </div>;
}
