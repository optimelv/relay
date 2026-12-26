import { useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, FileText, FolderOpen, Search, Terminal, Undo2 } from 'lucide-react';
import { Button } from '../../src/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '../../src/components/ui/dialog';
import { CopyText } from './Actions';
import { ChoiceGroup } from './Motion';
import { GitHub } from './Brand';
import { guide, writingRepo } from './product';
import { matches, topics } from './examples';
import { SampleResults } from './Library';

const shortcuts = topics.flatMap(t => t.skills);
function QuickSearch() {
  const [query, search] = useState('cover letters');
  const list = useRef<HTMLDivElement>(null);
  const results = shortcuts.filter(s=>matches(s, query));
  return <Dialog onOpenChange={open=>{if(open) search('cover letters');}}>
    <section className="story-row shortcut" aria-labelledby="shortcut">
      <div className="words">
        <h2 id="shortcut">Remember the task.<br/>Forget the name.</h2>
        <p>Press <span className="keytext"><span aria-hidden="true">⌥R</span><span className="sr-only">Option R</span></span> while Relay is running. Type “cover letters” to find the right skill without leaving your editor.</p>
        <DialogTrigger render={<Button variant="link" className="text-link">Try quick search <Search size={16}/></Button>}/>
      </div>
      <DialogTrigger aria-label="Try the Option R shortcut" className="key-surface" data-enter="" data-chord="">
        <span className="key-pair" aria-hidden="true">
          <span className="physical-key option"><span><svg width="86" height="66" viewBox="0 0 86 66" fill="none" stroke="currentColor" strokeWidth="8" strokeLinejoin="round"><path d="M5 10H26L60 56H81M53 10H81"/></svg></span></span>
          <span className="physical-key letter"><span>R</span></span>
        </span>
      </DialogTrigger>
    </section>
    <DialogContent className="popup quick-popup">
      <DialogTitle>Quick search</DialogTitle>
      <DialogDescription>Try a task in the sample library.</DialogDescription>
      <label className="quick-field"><Search size={19}/><input autoFocus aria-label="Search by task" placeholder="Search skills…" value={query} onFocus={e=>e.currentTarget.select()} onChange={e=>{ search(e.target.value); list.current?.scrollTo(0,0); }}/></label>
      <span className="sr-only" role="status">{results.length} {results.length === 1 ? 'result' : 'results'}</span>
      <div className="quick-results" ref={list}><SampleResults skills={results}/></div>
    </DialogContent>
  </Dialog>;
}

const agents = ['Codex', 'Claude Code'] as const;

function Source() {
  const [agent, setAgent] = useState<typeof agents[number]>('Codex');
  const [project, setProject] = useState('Atlas');
  const path = (project === 'Atlas' ? 'Atlas/' : '~/') + (agent === 'Codex' ? '.agents' : '.claude') + '/skills/';
  return <section id="sources" className="feature-slot" aria-labelledby="source-title">
    <div className="words">
      <h2 id="source-title">Start with a GitHub link.</h2>
      <p>Paste a repo, pick the skills, and choose where they belong. Keep them in one project or use them everywhere.</p>
    </div>
    <div className="specimen source-art" data-enter="">
      <div className="feature-panel source-panel">
        <a className="repo-name" href={writingRepo} target="_blank" rel="noreferrer"><GitHub size={20}/><span>optimelv/<strong>contextual-writing-skill</strong></span><ArrowUpRight size={16}/></a>
        <div className="scope-line"><span>Agent</span>
          <ChoiceGroup className="tiny-switch" label="Example agent" values={agents} selected={agent} onSelect={setAgent}/>
        </div>
        <div className="scope-line"><label htmlFor="project">Install for</label>
          <div className="select-box"><select id="project" value={project} onChange={e=>setProject(e.target.value)}>
            <option value="Atlas">Atlas project</option><option value="Personal">All projects</option>
          </select><ChevronDown size={16}/></div>
        </div>
        <div className="destination" aria-live="polite"><FolderOpen size={17}/><code key={path}>{path}</code></div>
      </div>
    </div>
  </section>;
}

function Updates() {
  const [applied, change] = useState(false);
  return <section className="feature-slot" id="updates" aria-labelledby="updates-title">
    <div className="words">
      <h2 id="updates-title">Review every change.</h2>
      <p>See which lines will change before you update. Restore the previous version from Recent changes.</p>
    </div>
    <div className="specimen diff-art" data-enter="">
      <div className="feature-panel diff-panel">
        <div className="file-name"><FileText size={20}/><span>keyboard-audit/<strong>SKILL.md</strong></span></div>
        <div className="diff" data-applied={applied}>
          <div>## Keyboard checks</div>
          <del aria-hidden={applied}>− Test Tab navigation.</del>
          <ins><span aria-hidden="true">+ </span>Test Tab and Shift+Tab.</ins>
          <ins><span aria-hidden="true">+ </span>Check for focus traps.</ins>
        </div>
        <div className="diff-actions"><span role="status">{applied ? <><Check size={16}/>Update applied</> : 'Example update'}</span>
          <Button className="tiny-action" onClick={()=>change(!applied)}><span key={String(applied)}>{applied ? <><Undo2 size={15}/>Undo</> : 'Try update'}</span></Button>
        </div>
      </div>
    </div>
  </section>;
}

const prompts = {
  'Find skills': 'Show me every writing skill I can use in this project.',
  'Check updates': 'Check for skill updates. Show me the changes before applying any.',
  Compare: 'Find duplicate skills across Codex and Claude Code.',
};
const tasks = Object.keys(prompts) as (keyof typeof prompts)[];

function Agent() {
  const [pick, choose] = useState<keyof typeof prompts>('Find skills');
  return <section className="story-row agent-story" aria-labelledby="agent-title">
    <div className="words">
      <h2 id="agent-title">Ask your agent.</h2>
      <p>Connect Relay in Settings. Codex and Claude Code can then search your skills and prepare changes, even with the Relay window closed.</p>
      <a className="text-link" href={guide+'#agent-setup'} target="_blank" rel="noreferrer">Connect your agent <ArrowUpRight size={17}/></a>
    </div>
    <div className="prompt-sample" data-copy-group="">
      <ChoiceGroup className="prompt-switch" label="Example agent prompts" values={tasks} selected={pick} onSelect={choose}/>
      <div className="prompt-line">
        <Terminal aria-hidden="true" size={23}/>
        <div className="prompt-text" aria-live="polite">
          {tasks.map(task => <p key={task} data-copy-text="" inert={task !== pick}>{prompts[task]}</p>)}
        </div>
      </div>
      <div className="prompt-tools"><span>Example prompt</span><CopyText key={pick} value={prompts[pick]} label="Copy prompt"/></div>
    </div>
  </section>;
}

export function Workflow() {
  return <div className="workflow wrap">
    <QuickSearch/>
    <div className="feature-pair"><Source/><Updates/></div>
    <Agent/>
  </div>;
}
