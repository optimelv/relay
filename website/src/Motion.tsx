import { useEffect } from 'react';

// Observe the objects, not a row of unrelated headings. Nothing is hidden while
// waiting for JS, and a deep link always lands on fully rendered content.
export function useEntrances() {
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    if (reduced.matches || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        // Wait until both keys are visible before demonstrating the chord.
        if (entry.target.hasAttribute('data-chord') && entry.intersectionRatio < .55) continue;
        observer.unobserve(entry.target);
        if (!reduced.matches && !entry.target.contains(document.activeElement)) {
          entry.target.setAttribute('data-arrived', '');
        }
      }
    }, { threshold: [0, .55] });
    document.querySelectorAll<HTMLElement>('[data-enter]').forEach(node => {
      const {top} = node.getBoundingClientRect();
      if (top < 0) return;
      if (top < window.innerHeight && !node.hasAttribute('data-chord')) {
        // Already visible server-rendered artwork must not blink during hydration.
        node.setAttribute('data-intro', '');
      } else {
        observer.observe(node);
      }
    });
    return () => observer.disconnect();
  }, []);
}

type ChoiceProps<T extends string> = {
  className: string;
  label: string;
  values: readonly T[];
  selected: T;
  onSelect: (value: T) => void;
  labels?: Record<T, string>;
};

// Each button owns a marker, so font loading, vertical layouts and resizing
// need no JS. Move the new marker from the current on-screen position.
function moveIndicator(next: HTMLButtonElement) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const from = next.parentElement?.querySelector<HTMLElement>('[aria-pressed="true"] .choice-mark');
  const to = next.querySelector<HTMLElement>('.choice-mark');
  if (!from || !to || from === to || !to.animate) return;
  const start = from.getBoundingClientRect();
  to.getAnimations().forEach(animation => animation.cancel());
  const end = to.getBoundingClientRect();
  if (!end.width || !start.width) return;
  const x = start.left - end.left, y = start.top - end.top;
  to.animate([
    {transform: 'translate(' + x + 'px, ' + y + 'px) scaleX(' + start.width / end.width + ')'},
    {transform: 'none'},
  ], {duration: 240, easing: getComputedStyle(next).getPropertyValue('--ease').trim()});
}

export function ChoiceGroup<T extends string>({className, label, values, selected, onSelect, labels}: ChoiceProps<T>) {
  return <div className={'choices ' + className} role="group" aria-label={label}>
    {values.map(value =>
      <button key={value} type="button" aria-pressed={selected === value} onClick={event => {
        if (value === selected) return;
        if (event.detail) moveIndicator(event.currentTarget);
        onSelect(value);
      }}>
        <span aria-hidden="true" className="choice-mark"/>
        {labels?.[value] ?? value}
      </button>
    )}
  </div>;
}
