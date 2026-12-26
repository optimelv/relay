import { Fragment, useEffect, useRef, useState, type MouseEvent } from 'react';
import { ArrowUpRight, Check, Copy, Download, Play } from 'lucide-react';
import { Button } from '../../src/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '../../src/components/ui/dialog';
import { ChoiceGroup } from './Motion';
import { Apple } from './Brand';
import { dmg, installers, release, repo, version, type Method } from './product';

export function CopyText({ value, label = 'Copy command' }: { value: string; label?: string }) {
  const [state, set] = useState<'idle'|'copied'|'selected'|'manual'>('idle');
  const request = useRef(0);
  const timeout = useRef<number | undefined>(undefined);
  useEffect(() => {
    set('idle');
    return () => {
      request.current++;
      window.clearTimeout(timeout.current);
    };
  }, [value]);

  async function copy(event: MouseEvent<HTMLButtonElement>) {
    const source = event.currentTarget.closest('[data-copy-group]')?.querySelector('[data-copy-text]:not([inert])');
    const id = ++request.current;
    window.clearTimeout(timeout.current);
    try {
      await navigator.clipboard.writeText(value);
      if (id !== request.current) return;
      set('copied');
      timeout.current = window.setTimeout(() => set('idle'), 2200);
    } catch {
      if (id !== request.current) return;
      const selection = window.getSelection();
      if (source && selection && source.textContent === value) {
        selection.selectAllChildren(source);
        if (selection.toString() === value) {
          set('selected');
          timeout.current = window.setTimeout(() => set('idle'), 2700);
          return;
        }
      }
      set('manual');
    }
  }
  return <button type="button" className="copy-action" title={label} aria-label={label} data-state={state} onClick={copy}>
    <Copy size={16}/><Check size={17}/>
    <span role="status">{state === 'copied' ? 'Copied' : state === 'selected' ? 'Text selected. Copy manually.' : state === 'manual' ? 'Select and copy the text' : ''}</span>
  </button>;
}

const methods = Object.keys(installers) as Method[];

export function InstallOptions() {
  const [method, select] = useState<Method>('Homebrew');
  return <div className="installer">
    <ChoiceGroup className="chooser" label="Installation method" values={methods} selected={method} onSelect={select}/>
    {/* Size the dialog to the longest method at the current width so the tabs stay still. */}
    <div className="method-options">
      {methods.map(name => {
        const { text, command } = installers[name];
        const link = name === 'DMG' ? repo + '#run-on-your-mac' : repo + '/blob/main/INSTALL.md#' + name.toLowerCase();
        return <div key={name} className="method-details" inert={name !== method}>
          <p>{text}</p>
          {command ? <div className="command" data-copy-group="">
            <code data-copy-text="">{command.includes(' && ')
              ? command.split(' && ').map((part, i) =>
                <Fragment key={part}>{i > 0 && ' && '}<span className="wrap-clause">{part}</span></Fragment>)
              : command.split(/(\/+)/).map((part, i) =>
                <Fragment key={i}>{part}{part === '/' && <wbr/>}</Fragment>)}</code>
            <CopyText key={String(name === method)} value={command}/>
          </div> :
            <a href={dmg} className="download-file"><Download size={18}/>Download Relay {version}<span>.dmg</span></a>}
          <a className="text-link" href={link} target="_blank" rel="noreferrer">
            {name === 'DMG' ? 'First-open guide' : 'Installation guide'}<ArrowUpRight size={16}/>
          </a>
        </div>;
      })}
    </div>
  </div>;
}

export function GetRelay() {
  return <Dialog>
    <DialogTrigger render={<Button className="main-action ts-button"><Apple/>Get Relay for Mac</Button>}/>
    <DialogContent className="popup install-popup">
      <DialogTitle>Get Relay for Mac</DialogTitle>
      <DialogDescription>Apple silicon, macOS 13 or later. <a href={release} target="_blank" rel="noreferrer">Version {version}</a></DialogDescription>
      <InstallOptions/>
    </DialogContent>
  </Dialog>;
}

export function Film() {
  const [unavailable, setUnavailable] = useState(false);
  return <Dialog onOpenChange={open=>{ if (open) setUnavailable(false); }}>
    <DialogTrigger render={<Button variant="ghost" className="film-action">
      <span className="play"><Play size={12} strokeWidth={1.8} fill="currentColor"/></span>Watch film<span className="duration">0:37</span>
    </Button>}/>
    <DialogContent className="popup film-popup">
      <DialogTitle className="sr-only">Relay — One Place</DialogTitle>
      <DialogDescription className="sr-only">In 37 seconds, see how to search from any app with Option R, sort agent skills into folders, and review a GitHub installation in Relay. Music only.</DialogDescription>
      {unavailable ? <p className="film-fallback" role="alert">
        The film couldn’t load.
        <a className="text-link" href={repo + '#one-place'} target="_blank" rel="noreferrer">Watch on GitHub<ArrowUpRight size={16}/></a>
      </p> : <video onError={()=>setUnavailable(true)} aria-label="One Place, the Relay launch film" controls autoPlay playsInline preload="none"
        src={new URL('../../docs/media/relay-one-place.mp4', import.meta.url).href}>
        <a href={repo + '#one-place'}>Watch One Place on GitHub</a>
      </video>}
    </DialogContent>
  </Dialog>;
}
