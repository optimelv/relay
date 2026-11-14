import { useState } from 'react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectItem } from '../components/ui/select';
import { Checkbox } from '../components/ui/checkbox';
import { Dialog, DialogTrigger, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../components/ui/dialog';
import { AgentTags } from '../components/AgentTags';
import { FolderObject } from '../components/FolderCard';
import { BusyIndicator } from '../components/BusyIndicator';
import { ArrowUpRightIcon, PlusIcon, RefreshIcon, SettingsIcon } from '../components/Icons';
import './preview.css';

const colors = [
  ['Canvas', '--canvas'], ['Surface', '--surface'], ['Raised', '--raised'],
  ['Control border', '--line'], ['Divider', '--line-subtle'], ['Focus', '--focus'],
  ['Text', '--text'], ['Secondary text', '--secondary'], ['Muted text', '--muted'],
  ['Success', '--success'], ['Warning', '--warning'], ['Danger', '--danger'],
];

export default function DesignSystem() {
  const [busy, setBusy] = useState(false);
  return <main className="system-preview">
    <header><h1>Relay design system</h1><p>Local component preview. No agent connections or file changes.</p></header>
    <nav aria-label="Design system sections"><a href="#spacing">Spacing</a><a href="#radius">Corner radius</a><a href="#buttons">Buttons</a><a href="#type">Typography</a><a href="#colors">Colors</a><a href="#controls">Controls</a><a href="#folders">Folders & agents</a></nav>
    <section id="spacing"><h2>Spacing</h2><p>24px from the page divider to controls. 12px between controls and after the toolbar. Content uses its own inset; do not add another toolbar margin.</p>
      <div className="system-space-scale">{[4, 8, 12, 16, 20, 24, 28, 32].map((size, index) => <div key={size}><span style={{ width: `var(--space-${index + 1})` }}/><code>{size}px</code></div>)}</div>
      <div className="system-toolbar-example"><div className="system-toolbar-title">Skill libraries</div><div className="filters"><label className="task-filter"><Select defaultValue="all" items={[{ value: 'all', label: 'All tasks' }, { value: 'design', label: 'Design' }, { value: 'testing', label: 'Testing' }]}><SelectTrigger aria-label="Example task filter"><SelectValue/></SelectTrigger><SelectContent alignItemWithTrigger={false}><SelectGroup><SelectItem value="all">All tasks</SelectItem><SelectItem value="design">Design</SelectItem><SelectItem value="testing">Testing</SelectItem></SelectGroup></SelectContent></Select></label><Button variant="outline">Organize</Button></div><div className="system-toolbar-content"><div className="system-folder"><FolderObject tone={0}/></div><div className="system-folder"><FolderObject tone={2}/></div><div className="system-folder"><FolderObject tone={3}/></div></div></div>
      <p><code>--toolbar-space-before</code> 24px; <code>--toolbar-control-gap</code> 12px; <code>--toolbar-space-after</code> 12px. Shared page inset: 28px, compact 20px.</p>
    </section>
    <section id="radius"><h2>Corner radius</h2><p>Same components, size and border. Only the corner radius changes.</p><div className="system-radius-comparison">{[8, 6, 4].map(radius => <article key={radius}><h3>{radius}px{radius === 8 ? ' / Surfaces' : radius === 6 ? ' / Buttons' : ' / Compact'}</h3><div className="system-examples"><Button variant="outline" style={{ borderRadius: radius }}><RefreshIcon/>Check updates</Button><Button style={{ borderRadius: radius }}><PlusIcon/>Add source</Button></div><label>Repository URL<Input placeholder="https://github.com/owner/skills" style={{ borderRadius: radius }}/></label></article>)}</div></section>
    <section id="buttons"><h2>Buttons</h2><p>Outlined actions, one filled primary action, quiet icon controls.</p>
      <div className="system-examples"><Button variant="outline"><RefreshIcon/>Check updates</Button><Button><PlusIcon/>Add source</Button><Button variant="outline"><ArrowUpRightIcon/>GitHub</Button><Button className="plain-icon" variant="ghost" size="icon" aria-label="Settings"><SettingsIcon/></Button></div>
      <h3>States</h3><div className="system-examples"><Button variant="outline">Default</Button><Button variant="outline" disabled>Disabled</Button><Button variant="outline" aria-busy={busy} aria-disabled={busy || undefined} onClick={() => { if (!busy) setBusy(true); }}><span className="system-button-icon">{busy ? <BusyIndicator/> : <RefreshIcon/>}</span>Check updates</Button><Button variant="outline" onClick={() => setBusy(false)}>Reset preview</Button><Button variant="destructive">Remove</Button></div><p>Use Tab for focus, Space or Enter to activate. Loading keeps its label and blocks repeat activation.</p>
      <h3>Long labels</h3><div className="system-examples"><Button variant="outline">Review installation for the selected project</Button></div>
    </section>
    <section id="type"><h2>Typography</h2><div className="system-type"><span className="system-page-title">Your skills, organized</span><span className="system-library-name">emilkowalski skills</span><span>Body text uses Geist at 14px, without negative tracking.</span><span className="system-meta">Metadata stays readable at 13px.</span><code>0.164.0 /Users/…/.agents/skills</code></div></section>
    <section id="colors"><h2>Colors</h2><div className="system-swatches">{colors.map(([label, token]) => <div key={token}><span className="system-swatch" style={{ background: `var(${token})` }}/><div><b>{label}</b><code>{token}</code></div></div>)}</div></section>
    <section id="controls"><h2>Controls</h2><div className="system-fields"><label>Repository URL<Input placeholder="https://github.com/owner/skills"/></label><label>Unavailable<Input disabled defaultValue="No project selected"/></label><label>Invalid repository<Input aria-invalid="true" aria-describedby="system-input-error" defaultValue="github"/><span id="system-input-error" className="system-error">Enter a complete repository URL.</span></label></div><div className="system-examples"><label className="system-check"><Checkbox defaultChecked/>Codex</label><label className="system-check"><Checkbox/>Claude Code</label><label className="system-check"><Checkbox disabled/>Unavailable</label><Dialog><DialogContent className="small-dialog" showCloseButton={false}><DialogHeader><DialogTitle>Review changes</DialogTitle></DialogHeader><DialogDescription>This is a local preview. No installation will run.</DialogDescription><DialogClose render={<Button variant="outline"/>}>Close preview</DialogClose></DialogContent><DialogTrigger render={<Button variant="outline"/>}>Open dialog</DialogTrigger></Dialog></div></section>
    <section id="folders"><h2>Folders & agents</h2><div className="system-folders">{[0, 1, 2, 3].map(tone => <div key={tone}><div className="system-folder"><FolderObject tone={tone}/></div><b>Skill library</b><span className="system-meta">6 skills</span><AgentTags agents={tone % 2 ? ['codex'] : ['codex', 'claude']}/></div>)}</div><p>Topics use semantic colors. Library colors follow source identity, never position or update status.</p></section>
    <footer>Source of truth: src/styles.css and src/components/ui. This is the foundation preview, not a full production-state audit.</footer>
  </main>;
}
