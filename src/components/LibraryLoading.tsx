import type { CSSProperties } from 'react';
import { Progress } from '@base-ui/react/progress';
import type { ScanPhase } from '../shared/types';
import { FolderIcon } from './Icons';
import { ErrorDisclosure } from './ErrorDisclosure';
import { Button } from './ui/button';
import { ResizableSidebar } from './ResizableSidebar';

export const scanSteps: Array<{ phase: ScanPhase; label: string }> = [
  { phase: 'agents', label: 'Reading agents' },
  { phase: 'sources', label: 'Matching sources' },
  { phase: 'organizing', label: 'Building your library' },
];

export function LibraryLoading({ error, mark, phase, onRetry }: { error: string | null; mark: string; phase: ScanPhase | null; onRetry: () => void }) {
  if (error) return <main className="loading"><img src={mark} width="30" height="30" alt=""/><div role="alert"><b>Relay could not load the library</b><ErrorDisclosure error={error} title="Library needs attention." className="inline-error"/><Button variant="outline" onClick={onRetry}>Try again</Button></div></main>;
  return <main className="app-shell library-loading" aria-busy="true" aria-label="Loading Relay library">
    <ResizableSidebar><div className="sidebar-titlebar"/><div className="brand"><img src={mark} width="24" height="24" alt=""/><span>relay</span></div><div className="skeleton-nav" aria-hidden="true"><span/><span/><span/></div></ResizableSidebar>
    <section className="workspace-frame"><header className="topbar library-loading-header"><h1>Skills</h1><LibraryLoadFeedback phase={phase}/></header><div className="workspace">
      <div className="filters" aria-hidden="true"><span className="skeleton-search"/></div>
      <LibrarySkeleton/>
    </div></section>
  </main>;
}

export function LibrarySkeleton() {
  return <section className="library-loading-shelf" aria-hidden="true">{Array.from({ length: 10 }, (_, index) => <div className="library-loading-tile" key={index} style={{ '--skeleton-delay': `${index * 85}ms` } as CSSProperties}><span className="library-loading-folder"><span/><span/></span><span className="library-loading-name"/><span className="library-loading-meta"/></div>)}</section>;
}

export function LibraryLoadFeedback({ phase, compact = false }: { phase: ScanPhase | null; compact?: boolean }) {
  const step = scanSteps.findIndex(item => item.phase === phase);
  const label = step < 0 ? 'Connecting to Relay' : scanSteps[step].label;
  return <div className={compact ? "library-load-feedback compact" : "library-load-feedback"}><div className="library-load-status">{!compact && <span className="library-load-symbol" aria-hidden="true"><span className="library-load-sheet"/><span className="library-load-sheet"/><FolderIcon size={28}/></span>}<span role="status" aria-live="polite">{label}</span></div>
      <Progress.Root value={step < 0 ? null : step} min={0} max={3} aria-label="Library loading" aria-valuetext={step < 0 ? 'Connecting to Relay. Progress is not available yet.' : `${label}. Step ${step + 1} of 3. ${step} completed.`} className="library-load-progress">
        <div className="library-load-track" aria-hidden="true">{scanSteps.map((item, index) => <span key={item.phase} data-complete={step > index || undefined} data-active={step === index || undefined}/>)}</div>
        <span className="library-load-step" aria-hidden="true">{step < 0 ? 'Connecting' : `Step ${step + 1} of 3`}</span>
      </Progress.Root></div>;
}
