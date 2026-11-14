import { Stage } from './kit/stage';
import { Window } from './kit/window';
import { Row } from './kit/parts/Row';
import { Field } from './kit/controls/Field';
import type { Act } from './kit/act';
import { Button } from '../components/ui/button';
import { FolderObject } from '../components/FolderCard';
import { AgentTags } from '../components/AgentTags';
import { ArrowIcon, CheckIcon, ChevronDownIcon, CloseIcon, FolderIcon, PlugIcon, PlusIcon, RefreshIcon, SearchIcon, SettingsIcon } from '../components/Icons';
import mark from '../../assets/brand/relay-mark-dark.svg';
import './relay-demo.css';

type Scene = { page: 'library' | 'discover'; query: string; searched: boolean; focused: boolean; modal: 'closed' | 'source' | 'review'; installed: boolean };
const initial: Scene = { page: 'library', query: '', searched: false, focused: false, modal: 'closed', installed: false };
const poster: Scene = { ...initial, page: 'discover', query: 'animation', searched: true, installed: true };

// A single illustrated transaction. No service bridge, fetch, filesystem or account calls.
// The source form and final review match Discover → InstallDrawer → ReviewDialog.
async function script(a: Act<Scene>) {
  a.mark('library');
  await a.wait(450);
  await a.move('discover', { duration: 550 });
  await a.click();
  await a.set({ page: 'discover' });
  a.mark('search');
  await a.wait(200);
  await a.move('query', { duration: 400 });
  await a.click();
  await a.set({ focused: true });
  await a.type('query', 'animation', { interval: 60 });
  await a.move('search', { duration: 400 });
  await a.click();
  await a.set({ searched: true, focused: false });
  a.mark('results');
  await a.wait(1000);
  await a.move('review-skill', { duration: 480 });
  await a.click();
  await a.set({ modal: 'source' });
  a.mark('details');
  await a.wait(1000);
  await a.move('prepare', { duration: 480 });
  await a.click();
  await a.set({ modal: 'review' });
  a.mark('review');
  await a.wait(1250);
  await a.move('install', { duration: 550 });
  await a.click();
  await a.set({ installed: true, modal: 'closed' });
  a.mark('installed');
  await a.move('rest', { duration: 350 });
  await a.wait(2050);
  // Return through the real Skills navigation. Reset only the now-hidden
  // Discover scene; the window, sidebar and a complete product remain visible.
  a.mark('loop');
  await a.move('skills', { duration: 450 });
  await a.click();
  await a.set({ page: 'library' });
  await a.wait(240);
  await a.snap(initial, 'discover-content');
  await a.move('rest', { duration: 350 });
  await a.wait(150);
}

const skills = [
  { name: 'animation-performance', description: 'Keep web animations within the frame budget.' },
  { name: 'animate', description: 'Design and build interface animations.' },
  { name: 'animation-vocabulary', description: 'Find the name for an animation effect.' },
];

export default function RelayDemo({ still = false }: { still?: boolean } = {}) {
  return <div className="relay-product-demo" role="img" aria-label="Illustrated Relay walkthrough: search for animation, review animation-performance, choose Codex for all projects, review the file changes and install the selected skill. No real installation occurs.">
    <Stage width={1000} height={508} compact={{ below: 620, width: 358, height: 358 }} theme="dark" fidelity="standard" initial={initial} poster={poster} script={still ? undefined : script} cursor={{ at: 'rest', style: 'real', idle: false }} className="rd">
      {(s, _rect, layout) => <div aria-hidden="true" className="rd-frame">
        <Window title={layout === 'wide' ? 'Personal' : undefined} lead={layout === 'compact' ? <span className="rd-compact-brand">relay</span> : undefined} sidebar={layout === 'wide' ? <Sidebar page={s.page}/> : undefined} sidebarWidth={172} lightsSize="large" className="rd-window">
          <div className="rd-body">
            {layout === 'compact' && <div className="rd-compact-nav"><span data-target="skills" data-cursor="hand"><FolderIcon/>Skills</span><span data-target="discover" data-cursor="hand"><SearchIcon/>Discover</span><span className="agent-tag codex">Codex</span></div>}
            <div className="rd-scenes">
              <section className="rd-page rd-library" data-on={s.page === 'library' || undefined}>
                <div className="rd-page-title">All libraries</div>
                <div className="rd-folders">{[{ name: 'emilkowalski skills', tint: 'var(--library-color-5)' }, { name: 'design.how', tint: 'var(--library-color-11)' }, { name: 'shadcn skills', tint: 'var(--library-color-5)' }].map(folder => <div className="rd-folder" key={folder.name}><span className="rd-folder-art"><FolderObject tint={folder.tint}/></span><b>{folder.name}</b><AgentTags agents={['codex', 'claude']}/></div>)}</div>
              </section>
              <section data-target="discover-content" className="rd-page rd-discover" data-on={s.page === 'discover' || undefined}>
                <div className="rd-page-title">Discover</div>
                <div className="rd-search"><Field value={s.query} placeholder="Search skills…" focused={s.focused} leading={<SearchIcon/>} box={{ 'data-target': 'query', 'data-cursor': 'text' }}/><Button tabIndex={-1} data-target="search" data-cursor="hand"><ArrowIcon/>Search</Button></div>
                <span className="rd-privacy">Searches skills.sh</span>
                <div className="rd-search-content rd-empty" data-on={!s.searched || undefined}><SearchIcon size={24}/><span>Search by task or skill name.</span></div>
                <div className="rd-search-content rd-results" data-on={s.searched || undefined}>
                  <div className="rd-results-label">Results for “animation”</div>
                  {skills.map((skill, i) => <SkillResult key={skill.name} name={skill.name} index={i} installed={s.installed} compact={layout === 'compact'}/>)}
                </div>
              </section>
            </div>
            <div className="rd-overlay" data-on={s.modal !== 'closed' || undefined}>
              <div className="rd-panel rd-source-panel" data-on={s.modal === 'source' || undefined}>
                <div className="rd-panel-heading"><span>animation-performance</span><CloseIcon/></div>
                <div className="rd-panel-content"><div className="rd-purpose">{skills[0].description}</div><div className="rd-field"><span>Repository URL</span><div className="rd-source-value">github.com/emilkowalski/skills</div></div><div className="rd-form-grid"><div className="rd-field"><span>Agent</span><div className="rd-choice"><span>Codex</span><ChevronDownIcon/></div></div><div className="rd-field"><span>Install for</span><div className="rd-choice"><span>All projects</span><ChevronDownIcon/></div></div></div></div>
                <div className="rd-panel-footer"><Button tabIndex={-1} variant="outline">Cancel</Button><Button tabIndex={-1} data-target="prepare" data-cursor="hand">Review installation</Button></div>
              </div>
              <div className="rd-panel rd-review-panel" data-on={s.modal === 'review' || undefined}>
                <div className="rd-panel-heading"><span>Install skills</span><CloseIcon/></div>
                <div className="rd-panel-content"><div className="rd-review-agent"><span>Agent</span><AgentTags agents={['codex']}/><span className="rd-compact-scope">All projects</span></div><div className="rd-review-destination"><span>Destination</span><code>~/.agents/skills</code></div><div className="rd-review-label">Skills to install</div><div className="rd-selected-skill"><span className="rd-checkbox"><CheckIcon/></span><span>animation-performance</span></div><div className="rd-file-section"><div className="rd-file-change"><span className="rd-added">added</span><span>SKILL.md</span><ChevronDownIcon/></div><pre className="rd-file-preview"><code><span><i>1</i>+ ---</span><span><i>2</i>+ name: animation-performance</span></code></pre></div></div>
                <div className="rd-panel-footer"><Button tabIndex={-1} variant="outline">Cancel</Button><Button tabIndex={-1} data-target="install" data-cursor="hand">Install selected skills</Button></div>
              </div>
            </div>
          </div>
        </Window>
        <span className="rd-rest" data-target="rest"/>
      </div>}
    </Stage>
  </div>;
}

function Sidebar({ page }: { page: Scene['page'] }) {
  return <div className="rd-sidebar"><div className="rd-brand"><img src={mark} alt=""/>relay</div><div className="rd-nav"><span data-target="skills" data-cursor="hand" data-active={page === 'library' || undefined}><FolderIcon/>Skills</span><span><PlugIcon/>Integrations</span><span data-active={page === 'discover' || undefined} data-target="discover" data-cursor="hand"><SearchIcon/>Discover</span><span><RefreshIcon/>Updates</span></div><div className="rd-side-footer"><span className="rd-agent"><span className="connection online"/>Codex</span><span className="rd-agent"><span className="connection online"/>Claude Code</span><span className="rd-settings"><SettingsIcon/>Settings</span></div></div>;
}

function SkillResult({ name, index, installed, compact }: { name: string; index: number; installed: boolean; compact: boolean }) {
  const action = <div className="rd-result-action" data-installed={index === 0 && installed || undefined}><span className="rd-action-choice rd-review-choice"><Button tabIndex={-1} variant="outline" data-target={index === 0 ? 'review-skill' : undefined} data-cursor="hand">Review skill<PlusIcon/></Button></span><span className="rd-action-choice rd-installed"><CheckIcon/>In library<AgentTags agents={['codex']}/></span></div>;
  return <Row className="rd-result" title={<span className="rd-result-name">{name}</span>} subtitle={<span className="rd-result-source">emilkowalski/skills</span>} preview={compact ? action : undefined}>{compact ? undefined : action}</Row>;
}
