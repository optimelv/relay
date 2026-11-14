import { useEffect, useState } from 'react';
import { ChevronIcon } from './Icons';
import { Button } from './ui/button';
import { compactValue } from '../lib/compactValue';

export function CopyValue({ value, label = 'value', display }: { value: string; label?: string; display?: string }) {
  const [feedback, setFeedback] = useState('');
  useEffect(() => setFeedback(''), [value]);
  return <div className="copy-value"><details><summary title={value} aria-label={`Show full ${label}: ${value}`}><span className="mono">{display ?? compactValue(value)}</span><ChevronIcon size={14}/></summary><p className="copy-value-full mono">{value}</p></details><div className="copy-value-controls"><Button className="copy-value-action" variant="ghost" size="xs" aria-label={`Copy ${label}`} style={{ width: 60 }} onClick={async () => { try { await (window.relay.copyText ? window.relay.copyText(value) : navigator.clipboard.writeText(value)); setFeedback('Copied'); } catch { setFeedback('Copy failed. Select the full value.'); } }}>{feedback === 'Copied' ? 'Copied' : 'Copy'}</Button><span className={feedback === 'Copied' ? 'sr-only' : 'copy-value-feedback'} role="status">{feedback}</span></div></div>;
}
