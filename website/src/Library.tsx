import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Plus, Folder, FolderOpen, Search, X, LayoutGrid } from 'lucide-react';
import { FolderObject } from '../../src/components/FolderCard';
import { AgentTags } from '../../src/components/AgentTags';
import type { AgentId } from '../../src/shared/types';
import { ChoiceGroup } from './Motion';
import { Brand } from './Brand';
import { CopyText } from './Actions';
import { topics, matches, type Example } from './examples';

type Filter = 'all' | AgentId;
const filtersById = ['all', 'codex', 'claude'] as const;
const labels = {all:'All', codex:'Codex', claude:'Claude'};
export function SampleResults({skills, filter = 'all'}:{skills:Example[]; filter?:Filter}) {
  return <div className="matches">
    {skills.length ? skills.map(item =>
      <div className="match" data-copy-group="" key={item.name}>
        <div><strong data-copy-text="">{item.name}</strong><p>{item.description}</p></div>
        <AgentTags agents={item.agents.filter(agent => filter==='all' || agent===filter)}/>
        <CopyText value={item.name} label={'Copy ' + item.name}/>
      </div>
    ) : <p className="no-hits">No matching skills. Try another keyword.</p>}
  </div>;
}

export default function Library() {
  const [agent, setAgent] = useState<Filter>('all');
  const [query, setSearch] = useState('');
  const [returning, setReturning] = useState(false);
  const [active, setActive] = useState('');
  const selectedFolder = useRef<{button: HTMLButtonElement; topic: string} | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const groups = topics.map(t=>({...t, skills:t.skills.filter(s=>agent==='all' || s.agents.includes(agent))}));
  const all = groups.flatMap(t=>t.skills);
  const folder = groups.find(g=>g.title===active);
  const trimmed = query.trim();
  const results = (folder?.skills ?? all).filter(s=>matches(s,trimmed));

  // Move focus as the new view commits. Waiting a frame drops a quick Escape in Safari.
  useLayoutEffect(() => {
    const source = selectedFolder.current;
    if (!source) return;
    if (active) {
      const heading = titleRef.current;
      heading?.focus({preventScroll:true});
      if (heading && heading.getBoundingClientRect().top < 24) {
        heading.closest('.app-toolbar')?.scrollIntoView({block:'start', behavior:'instant'});
      }
      return;
    }
    selectedFolder.current = null;
    // A resize may have hidden the sidebar since the folder opened.
    const back = source.button.getClientRects().length ? source.button :
      Array.from(body.current?.querySelectorAll<HTMLButtonElement>('.tile') ?? []).find(btn=>btn.dataset.topic===source.topic);
    back?.focus({preventScroll:true});
    back?.scrollIntoView({block:'nearest', behavior:'instant'});
  }, [active]);

  function chooseTopic(topic: string, from?: HTMLButtonElement) {
    if (from) selectedFolder.current = {button:from, topic};
    setReturning(!topic && Boolean(active) && !matchMedia('(prefers-reduced-motion: reduce)').matches);
    setActive(topic); setSearch('');
  }
  function filterBy(value: Filter) {
    setAgent(value);
    body.current?.querySelector('.library-results')?.scrollTo(0, 0);
    if (value !== 'all' && folder && !topics.find(t=>t.title===active)?.skills.some(s=>s.agents.includes(value))) {
      selectedFolder.current = null; // Keep focus on the filter when it removes the current folder.
      setActive('');
    }
  }
  const filters = <ChoiceGroup className="agent-filter" label="Filter by agent" values={filtersById}
    labels={labels} selected={agent} onSelect={filterBy}/>;
  const inResults = Boolean(folder || trimmed);
  return <section aria-label="Interactive sample library" id="features" className="demo-area wrap">
    <div className="window-rim">
      <div className="mac-window" onKeyDown={e=>{
        if(e.key==='Escape'){
          if (query) { setSearch(''); field.current?.focus(); }
          else if(active) chooseTopic('');
        }
      }}>
        <div className="app-rail">
          <div className="window-knobs" aria-hidden="true"><i/><i/><i/></div>
          <Brand/>
          <button className="rail-main" aria-pressed={!folder && !query} onClick={()=>chooseTopic('')}><LayoutGrid size={16}/>All skills <span>{all.length}</span></button>
          <p className="rail-label">Agents</p>{filters}
          <p className="rail-label">Topics</p>
          <div className="rail-list" role="group" aria-label="Browse topics">{groups.map(t=><button key={t.title} inert={!t.skills.length} aria-pressed={t.title===active} onClick={e=>chooseTopic(t.title,e.currentTarget)}>
            {t.title === active ? <FolderOpen color={t.color} size={16}/> : <Folder color={t.color} size={16}/>}{t.title}
          </button>)}</div>
        </div>
        <div className="library-main">
          <div className="app-toolbar">
            <div className="library-heading">
              {folder && <button className="back" onClick={()=>chooseTopic('')} aria-label="Back to folders"><ArrowLeft size={18}/></button>}
              <h2 tabIndex={-1} ref={titleRef}>{folder?.title || 'Skills'}</h2>
            </div>
            <div className="find"><Search size={16}/><input ref={field} aria-label="Search sample skills" placeholder="Search skills…" value={query} onChange={event=>{ setSearch(event.target.value); body.current?.querySelector('.library-results')?.scrollTo(0, 0); }}/>
              {query && <button aria-label="Clear search" onClick={()=>{setSearch('');field.current?.focus();}}><X size={15}/></button>}
            </div>
            <a className="add-source" href="#sources"><Plus size={16}/>Add source</a>
          </div>
          <div className="mobile-filters">{filters}</div>
          <div ref={body} className="library-body" data-returning={returning} onAnimationEnd={e=>{ if (e.animationName === 'back-to-grid') setReturning(false); }}>
            {/* Keep the grid's intrinsic height and return focus to the same tile. */}
            <div className="sample-grid" inert={inResults} data-enter="">
              {groups.map(t=><button key={t.title} className="tile" inert={!t.skills.length} data-topic={t.title} onClick={e=>chooseTopic(t.title,e.currentTarget)}>
                <span className="tile-content">
                  <span className="folder-slot" aria-hidden="true"><FolderObject tint={t.color}/></span>
                  <span className="tile-title">{t.title}</span>
                  <span className="tile-count">{t.skills.length} {t.skills.length === 1 ? 'skill' : 'skills'}</span>
                </span>
              </button>)}
            </div>
            {inResults && <div className="library-results" key={folder?.title || 'search'} data-folder={Boolean(folder)}>
              <SampleResults skills={results} filter={agent}/>
            </div>}
          </div>
          <div className="app-foot"><span>Sample library</span><span role="status">{results.length} {results.length === 1 ? 'skill' : 'skills'}</span></div>
        </div>
      </div>
    </div>
  </section>;
}
