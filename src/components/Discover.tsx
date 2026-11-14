import { useRef, useState, type FormEvent, type MouseEvent } from 'react';
import type { CatalogSkill, PackageRecord } from '../shared/types';
import { count } from '../lib/utils';
import { installedCatalogPackage } from '../lib/catalog-selection';
import { ArrowIcon, PlusIcon, SearchIcon } from './Icons';
import { BusyIndicator } from './BusyIndicator';
import { ErrorDisclosure } from './ErrorDisclosure';
import { Button } from './ui/button';
import { Input } from './ui/input';

const topics = ['Frontend design', 'Accessibility', 'Code review', 'Testing', 'Research'];

export function Discover({ packages, disabled, onInstall, onInspect }: { packages: PackageRecord[]; disabled: boolean; onInstall: (skill: CatalogSkill, event: MouseEvent<HTMLButtonElement>) => void; onInspect: (pack: PackageRecord, event: MouseEvent<HTMLButtonElement>) => void }) {
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState('');
  const [results, setResults] = useState<CatalogSkill[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const search = async (value: string) => {
    const keyword = value.trim();
    if (keyword.length < 2 || keyword.length > 200) return;
    const current = ++generation.current;
    setQuery(value); setSearched(keyword); setBusy(true); setError(null); setResults(null);
    try { const found = await window.relay.searchSkills({ query: keyword, limit: 20 }); if (current === generation.current) setResults(found); }
    catch (reason) { if (current === generation.current) setError(reason instanceof Error ? reason.message : 'Search is unavailable. Try again.'); }
    finally { if (current === generation.current) setBusy(false); }
  };
  return <div className="discover">
    <form className="discover-search" role="search" onSubmit={(event: FormEvent) => { event.preventDefault(); void search(query); }}>
      <label className="search"><SearchIcon/><span className="sr-only">Search public skills</span><Input autoFocus value={query} maxLength={200} onChange={event => setQuery(event.target.value)} placeholder="Search skills…"/></label>
      <Button type="submit" disabled={busy || query.trim().length < 2}>{busy ? <BusyIndicator/> : <ArrowIcon/>}{busy ? 'Searching…' : 'Search'}</Button>
    </form>
    <p className="search-privacy">This search sends your keyword to skills.sh.</p>
    <div className="discover-topics" aria-label="Search ideas">{topics.map(topic => <Button key={topic} variant="ghost" disabled={busy} onClick={() => void search(topic)}>{topic}<ArrowIcon size={13}/></Button>)}</div>
    {error && <div className="catalog-error"><ErrorDisclosure error={error} title="Skills search is unavailable." className="inline-error"/><Button variant="outline" onClick={() => void search(searched)}>Try again</Button></div>}
    <section className="catalog" aria-label="Skill search results" aria-busy={busy}>
      {(busy || results) && <div className="catalog-heading" role="status"><h2>{busy ? `Searching for “${searched}”` : results ? `Results for “${searched}”` : 'A skill for the job'}</h2>{results && <span>{results.length === 20 ? 'Up to 20 results' : count(results.length, 'result')}</span>}</div>}
      {busy ? <div className="catalog-loading" aria-hidden="true">{Array.from({ length: 4 }, (_, index) => <div key={index}><span/><span/></div>)}</div> : results?.length ? <ul className="catalog-results">{results.map(skill => {
        const installed = installedCatalogPackage(packages, skill);
        return <li key={skill.id}><div className="catalog-identity"><h3 title={skill.name}>{skill.name}</h3><a href={skill.repository} target="_blank" rel="noreferrer">{skill.source}<ArrowIcon size={12}/></a>{skill.installs !== undefined && <span className="catalog-install-count">{new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(skill.installs)} installs on skills.sh</span>}</div><div className="catalog-actions">{installed ? <Button variant="ghost" className="catalog-installed" onClick={event => onInspect(installed, event)} disabled={disabled}>In library</Button> : <a href={skill.url} target="_blank" rel="noreferrer" aria-label={`Read about ${skill.name} on skills.sh`}>Details<ArrowIcon size={13}/></a>}<Button variant="outline" disabled={disabled} onClick={event => onInstall(skill, event)}>Review skill<PlusIcon/></Button></div></li>;
      })}</ul> : <div className="catalog-empty"><SearchIcon size={24}/><h3>{results ? 'No skills found.' : 'Search by task or skill name.'}</h3>{results && <p>Try a shorter name or another task.</p>}</div>}
    </section>
    {Boolean(results?.length) && <p className="catalog-footnote">Community results from skills.sh. Review the source before installing.</p>}
  </div>;
}
