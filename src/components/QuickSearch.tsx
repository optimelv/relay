import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { agentPreferencesKey, visibleAgents } from '../lib/agent-preferences';
import { quickMatches, type QuickSearchApi, type QuickSearchRow } from '../shared/quick-search';
import { AgentTags } from './AgentTags';
import { FolderIcon, SearchIcon } from './Icons';
import { Button } from './ui/button';
import { Input } from './ui/input';

function currentAgents() {
  try { return visibleAgents(JSON.parse(localStorage.getItem(agentPreferencesKey) || 'null')); }
  catch { return visibleAgents(null); }
}

export function QuickSearch({ api }: { api: QuickSearchApi }) {
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const [rows, setRows] = useState<QuickSearchRow[]>();
  const [agents, setAgents] = useState(currentAgents);
  const [query, setQuery] = useState('');
  const [failed, setFailed] = useState(false);
  const [index, setIndex] = useState(0);
  const [limit, setLimit] = useState(50);
  const matches = useMemo(() => quickMatches(rows || [], agents, query), [rows, agents, query]);
  const selected = matches[index];
  const visibleCount = Math.min(6, matches.length);
  useLayoutEffect(() => {
    if (rows || failed) api.fit(visibleCount);
  }, [api, visibleCount, rows, failed]);

  function reset(value: string) {
    setQuery(value);
    setIndex(0);
    setLimit(50);
    if (list.current) list.current.scrollTop = 0;
  }
  function load() {
    const current = ++generation.current;
    setAgents(currentAgents());
    setFailed(false);
    setRows(undefined);
    input.current?.focus();
    void api.list().then(items => {
      if (current === generation.current) setRows(items);
    }, () => { if (current === generation.current) setFailed(true); });
  }
  useLayoutEffect(() => {
    const show = () => { reset(''); load(); };
    const stop = api.onShow(show);
    // The first native show can precede React mounting. Never read a hidden window.
    const first = requestAnimationFrame(() => { if (!generation.current && document.hasFocus()) show(); });
    const hide = () => {
      if (document.hidden) { generation.current++; reset(''); setRows(undefined); }
    };
    document.addEventListener('visibilitychange', hide);
    return () => { cancelAnimationFrame(first); generation.current++; stop(); document.removeEventListener('visibilitychange', hide); };
  }, [api]);

  function choose(action: 'copy' | 'open', item = selected) {
    if (!item) return;
    const current = generation.current;
    void api.select(action, item.row.id).catch(() => {
      if (current === generation.current) { setFailed(true); setRows(undefined); }
    });
  }
  function keys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.shiftKey || event.altKey || event.ctrlKey) return;
    if (event.metaKey) {
      if (event.key.toLowerCase() !== 'c' || !selected || event.currentTarget.selectionStart !== event.currentTarget.selectionEnd) return;
      event.preventDefault();
      choose('copy');
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (failed) load(); else choose('open');
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && matches.length) {
      event.preventDefault();
      const next = Math.max(0, Math.min(matches.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
      setIndex(next);
      if (next >= limit) setLimit(limit + 50);
      requestAnimationFrame(() => list.current?.children[next]?.scrollIntoView({ block: 'nearest' }));
    }
  }

  return <main className="quick-search" onKeyDown={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) api.dismiss(); }}>
    <header>
      <SearchIcon size={20}/>
      <Input ref={input} role="combobox" aria-label="Search installed skills" aria-expanded="true" aria-controls="skills-list"
        aria-activedescendant={selected ? 'result-' + index : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false}
        value={query} onChange={event => reset(event.target.value)} onKeyDown={keys} placeholder="Search skills…"/>
      <Button variant="outline" size="sm" onClick={api.dismiss} aria-label="Close quick search">Esc</Button>
    </header>
    <div ref={list} id="skills-list" role="listbox" aria-label="Installed skills" aria-busy={!rows && !failed}
      onScroll={e => { const el = e.currentTarget; if (limit < matches.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 80) setLimit(limit + 50); }}>
      {matches.slice(0, limit).map((match, i) => {
        const { row } = match;
        const detail = row.library === row.skill && row.description ? row.description : row.library;
        return <div key={row.id} role="option" aria-selected={index === i} id={'result-' + i}
          onMouseMove={e => { if (e.movementX || e.movementY) setIndex(i); }}
          onMouseDown={e => e.preventDefault()} onClick={() => choose('open', match)}>
          <FolderIcon size={21} style={{ color: row.tint }} fill="currentColor" strokeWidth={1}/>
          <div><strong>{row.skill}</strong><span>{detail}</span></div>
          {row.scope !== 'Personal' && <span className="quick-scope" title={row.scope}>{row.scope}</span>}
          <AgentTags agents={match.agents}/>
        </div>;
      })}
    </div>
    {!matches.length && <div role="status" className="quick-empty">{failed ? <>Couldn’t load skills.<Button variant="outline" size="sm" onClick={load}>Try again</Button></> :
      !rows ? 'Reading skills…' : query.trim() ? 'No matching skills' : 'No skills installed'}</div>}
    <footer>
      <span>{rows && matches.length + (matches.length === 1 ? ' skill' : ' skills')}</span>
      {selected && <><Button size="sm" variant="ghost" className="button" onClick={() => choose('copy')}>Copy name <kbd>⌘C</kbd></Button>
        <Button size="sm" variant="ghost" className="button" onClick={() => choose('open')}>Open in Relay <kbd>↵</kbd></Button></>}
    </footer>
  </main>;
}
