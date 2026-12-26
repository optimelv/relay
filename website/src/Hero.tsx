import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import { Brand, GitHub } from './Brand';
import { Film, GetRelay } from './Actions';
import { guide, repo, release } from './product';

function Navigation() {
  const [open, toggle] = useState(false);
  const control = useRef<HTMLButtonElement>(null);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    function close(e: Event) { if (!nav.current?.contains(e.target as Node)) toggle(false); }
    function key(e: KeyboardEvent) { if (e.key === 'Escape') { toggle(false); control.current?.focus(); } }
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, [open]);
  return <header className="wrap">
    <nav ref={nav} className="navigation" aria-label="Main navigation">
      <a href="#home" className="logo" aria-label="Relay home" onClick={()=>toggle(false)}><Brand/></a>
      <button ref={control} className="menu-toggle" aria-label={open ? 'Close menu' : 'Open menu'}
        aria-expanded={open} aria-controls="links" onClick={()=>toggle(!open)}>{open ? <X size={21}/> : <Menu size={21}/>}</button>
      <div id="links" className="nav-links" data-open={open} onClick={()=>toggle(false)}>
        <a href="#features">Features</a>
        <a href="#install">Install</a>
        <a href="#faq">FAQ</a>
        <a href={guide} target="_blank" rel="noreferrer">Docs <ArrowUpRight size={15}/></a>
      </div>
      <a href={repo} target="_blank" rel="noreferrer" className="github-link" aria-label="Relay on GitHub"><GitHub size={18}/>GitHub <ArrowUpRight size={15}/></a>
    </nav>
  </header>;
}

// A fan of fine lines connects the floating folder and the library below.
function Current() {
  return <svg className="current" aria-hidden="true" viewBox="0 0 1600 850" fill="none" preserveAspectRatio="none">
    <defs>
      <linearGradient id="tide" x1="0" x2="1" y1=".5" y2=".5">
        <stop stopColor="#28408c" stopOpacity=".1"/>
        <stop offset=".26" stopColor="#446bbf" stopOpacity=".25"/>
        <stop offset=".54" stopColor="#426fef" stopOpacity=".9"/>
        <stop offset=".8" stopColor="#86acff"/>
        <stop offset="1" stopColor="#395fd3" stopOpacity=".62"/>
      </linearGradient>
    </defs>
    {Array.from({ length: 60 }, (_,i) => {
      const t = i / 59;
      return <path key={i} d={`M-50 ${592+190*t} C 290 ${508+410*t} 628 ${942-235*t} 992 ${672-40*t} S 1435 ${274+330*t} 1680 ${218+190*t}`}
        stroke="url(#tide)" strokeWidth=".8" opacity={0.09+0.29*(1-t) ** 2}/>;
    })}
  </svg>;
}

export function Hero() {
  return <div className="opening" id="home">
    <div className="sky" aria-hidden="true"><Current/></div>
    <Navigation/>
    <section className="hero wrap" aria-labelledby="headline">
      <div className="pitch">
        <h1 id="headline">Agent skills.<br/><span>One place.</span></h1>
        <p>Find, install, and update skills for Codex and Claude Code in one free, open-source Mac app.</p>
        <div className="hero-actions"><GetRelay/><Film/></div>
        <div className="hero-actions static-actions">
          <a className="main-action" href={release}>Get Relay for Mac</a>
          <a className="film-action" href={repo + '#one-place'}>Watch film</a>
        </div>
      </div>
      <div className="object">
        <img src="./relay-folder.webp" fetchPriority="high" width="1254" height="1254" alt="A blue Relay folder holding terminal, OpenAI and Claude icons"/>
        <span className="reflection" aria-hidden="true"/>
      </div>
    </section>
  </div>;
}
