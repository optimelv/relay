import { useEffect, useRef, useState, type ReactNode } from 'react';
import { sidebarDefault, sidebarMaximum, sidebarWidth, sidebarWidthKey } from '../lib/sidebar-width';

export function ResizableSidebar({ children }: { children: ReactNode }) {
  const [preferred, setPreferred] = useState(() => {
    try { const value = localStorage.getItem(sidebarWidthKey); return value === null ? sidebarDefault : sidebarWidth(Number(value)); }
    catch { return sidebarDefault; }
  });
  const [viewport, setViewport] = useState(() => typeof window === 'undefined' ? 1440 : window.innerWidth);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; width: number } | null>(null);
  const current = useRef(preferred);
  const width = sidebarWidth(preferred, viewport);
  const update = (value: number, save = false) => {
    const next = sidebarWidth(value, viewport);
    current.current = next; setPreferred(next);
    if (save) try { localStorage.setItem(sidebarWidthKey, String(next)); } catch { /* Keep resizing usable when storage is unavailable. */ }
  };
  useEffect(() => { const resize = () => setViewport(window.innerWidth); window.addEventListener('resize', resize); return () => window.removeEventListener('resize', resize); }, []);
  return <aside id="relay-sidebar" className={`sidebar${dragging ? ' is-resizing' : ''}`} aria-label="Relay navigation" style={{ width, flexBasis: width }}>
    {children}
    <div className="sidebar-resizer" role="separator" tabIndex={0} aria-label="Sidebar width" aria-controls="relay-sidebar" aria-orientation="vertical" aria-valuemin={220} aria-valuemax={sidebarMaximum(viewport)} aria-valuenow={width} aria-valuetext={`${width} pixels`} title="Drag to resize. Double-click to reset."
      onDoubleClick={() => { current.current = sidebarDefault; setPreferred(sidebarDefault); try { localStorage.setItem(sidebarWidthKey, String(sidebarDefault)); } catch { /* Session reset still works without storage. */ } }}
      onKeyDown={event => {
        const next = event.key === 'ArrowLeft' ? width - (event.shiftKey ? 24 : 8) : event.key === 'ArrowRight' ? width + (event.shiftKey ? 24 : 8) : event.key === 'Home' ? 220 : event.key === 'End' ? sidebarMaximum(viewport) : null;
        if (next !== null) { event.preventDefault(); update(next, true); }
      }}
      onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId); start.current = { x: event.clientX, width }; setDragging(true); }}
      onPointerMove={event => { if (start.current) update(start.current.width + event.clientX - start.current.x); }}
      onPointerUp={event => { if (!start.current) return; update(current.current, true); start.current = null; setDragging(false); event.currentTarget.releasePointerCapture(event.pointerId); }}
      onLostPointerCapture={() => { if (start.current) update(current.current, true); start.current = null; setDragging(false); }}
      onBlur={() => { if (start.current) update(current.current, true); start.current = null; setDragging(false); }}
      onPointerCancel={() => { if (start.current) update(start.current.width); start.current = null; setDragging(false); }}
    />
  </aside>;
}
