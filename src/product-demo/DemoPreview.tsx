import { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { Button } from '../components/ui/button';
import mark from '../../assets/brand/relay-mark-dark.svg';
import './preview.css';

export default function DemoPreview() {
  const frame = useRef<HTMLIFrameElement>(null);
  const [revision, replay] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [ready, setReady] = useState(false);
  const [still, setStill] = useState(false);
  const [height, setHeight] = useState<number>();
  const [error, setError] = useState('');
  const state = useRef({ playing, visible: true });
  state.current.playing = playing;
  const send = (data: object) => frame.current?.contentWindow?.postMessage({ type: 'stageshow:control', ...data }, location.origin);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow || event.data?.type !== 'stageshow:status') return;
      if (typeof event.data.staticScene === 'boolean') setStill(event.data.staticScene);
      if (typeof event.data.height === 'number' && event.data.height > 0 && event.data.height < 1000) setHeight(event.data.height);
      if (event.data.error) { setError(String(event.data.error)); setReady(false); }
      if (event.data.ready) { setReady(true); send(state.current); }
    };
    const visibility = () => send({ visible: state.current.visible && !document.hidden });
    const observer = new IntersectionObserver(([entry]) => { state.current.visible = entry.isIntersecting; visibility(); });
    if (frame.current) observer.observe(frame.current);
    window.addEventListener('message', receive);
    document.addEventListener('visibilitychange', visibility);
    return () => { observer.disconnect(); window.removeEventListener('message', receive); document.removeEventListener('visibilitychange', visibility); };
  }, []);
  return <main className="relay-demo-page">
    <div className="relay-demo-heading"><img src={mark} alt=""/><h1>Relay demo</h1></div>
    <iframe key={revision} ref={frame} title="Illustrated Relay skill installation" tabIndex={-1} className="relay-demo-frame" style={height ? { height } : undefined} src="?view=relay-demo&scene=1&embed=1"/>
    <div className="relay-demo-transport"><p>{still ? 'Reduced motion. Showing the completed installation.' : 'Illustrated preview. No skills are installed.'}</p><div className="relay-demo-controls"><Button variant="outline" disabled={!ready || still} aria-label={playing ? 'Pause demo' : 'Play demo'} onClick={() => { send({ playing: !playing }); setPlaying(!playing); }}>{playing ? <Pause data-icon="inline-start"/> : <Play data-icon="inline-start"/>}{playing ? 'Pause' : 'Play'}</Button><Button variant="outline" disabled={still} onClick={() => { setReady(false); setError(''); setPlaying(true); replay(n => n + 1); }}><RotateCcw data-icon="inline-start"/>Replay</Button></div></div>
    {error && <p role="alert" className="relay-demo-error">{error}</p>}
  </main>;
}
