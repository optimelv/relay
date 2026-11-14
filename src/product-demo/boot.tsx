import type { Root } from 'react-dom/client';
import { installVirtualClock } from './kit/clock';
import { createFrameDriver, createPlayback } from './playback';
import RelayDemo from './RelayDemo';

// Keep the virtual clock inside the preview iframe. Production pages using
// RelayDemo directly retain native clocks; film/jump tools own capture clocks.
export async function mountDemo(root: Root) {
  const params = new URLSearchParams(location.search);
  if (!params.has('scene')) {
    const { default: DemoPreview } = await import('./DemoPreview');
    root.render(<DemoPreview/>);
    return;
  }
  if (!params.has('embed')) { root.render(<RelayDemo still={params.get('still') === '1'}/>); return; }
  const nativeRaf = window.requestAnimationFrame.bind(window);
  const nativeCancel = window.cancelAnimationFrame.bind(window);
  const realNow = performance.now.bind(performance);
  let wakeLayout = () => {};
  const clock = installVirtualClock({ onLayout: () => wakeLayout() });
  let ready = false;
  let failed = false;
  let staticScene = false;
  let placing = false;
  let reported = 0;
  let syncScene = () => {};
  const send = (extra: object = {}) => parent.postMessage({ type: 'stageshow:status', staticScene, ...extra }, location.origin);
  const fail = (error: unknown) => { failed = true; playback.set({ playing: false }); driver.sync(); send({ error: error instanceof Error ? error.message : String(error) }); };
  const playback = createPlayback(clock, { now: realNow, hidden: () => document.hidden, onFrame: () => { if (realNow() - reported > 250) { reported = realNow(); send(); } }, onError: fail });
  const needsPlacement = () => placing || ((staticScene || !playback.isPlaying()) && clock.layoutPending);
  const driver = createFrameDriver({ running: () => ready && !failed && (needsPlacement() ? playback.isVisible() : !staticScene && playback.isPlaying()), request: nativeRaf, cancel: nativeCancel, tick: async timestamp => { if (needsPlacement()) { await playback.place(); syncScene(); } else await playback.tick(timestamp); } });
  wakeLayout = driver.sync;
  document.addEventListener('visibilitychange', () => { playback.set({}); driver.sync(); });
  window.addEventListener('error', event => fail(event.error ?? event.message));
  window.addEventListener('unhandledrejection', event => fail(event.reason));
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== parent || event.data?.type !== 'stageshow:control' || failed) return;
    playback.set({ playing: event.data.playing, visible: event.data.visible });
    driver.sync();
  });
  root.render(<RelayDemo/>);
  await clock.settle();
  const example = document.getElementById('root')!;
  let observed: Element | null = null;
  const resizeObserver = new ResizeObserver(() => { if (observed) send({ height: observed.getBoundingClientRect().height }); });
  syncScene = () => {
    const fit = example.querySelector('.ss-fit');
    if (fit && fit !== observed) { if (observed) resizeObserver.unobserve(observed); observed = fit; resizeObserver.observe(fit); }
    const stage = example.querySelector('.ss-stage');
    if (!stage) return;
    const next = stage.hasAttribute('data-still');
    placing = stage.hasAttribute('data-placing');
    if (next !== staticScene) { staticScene = next; playback.set({}); send(); }
    driver.sync();
  };
  new MutationObserver(syncScene).observe(example, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-still', 'data-placing'] });
  ready = true;
  syncScene();
  send({ ready: true });
}
