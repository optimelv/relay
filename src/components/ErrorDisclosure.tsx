import { Button } from "./ui/button";
import { WarningIcon, CloseIcon } from './Icons';
import { CopyValue } from './CopyValue';
import { errorSummary } from '../lib/error-message';

export function ErrorDisclosure({ error, title, summary: suppliedSummary, className = '', onDismiss }: { error: string; title?: string; summary?: string; className?: string; onDismiss?: () => void }) {
  const summary = suppliedSummary ?? errorSummary(error, title);
  return <div className={`error-banner error-disclosure ${className}`} role="alert">
    <WarningIcon size={17}/><div className="error-content"><p>{summary}</p>{summary !== error && <CopyValue value={error} display="Details" label="error details"/>}</div>
    {onDismiss && <Button variant="ghost" className="plain-icon" onClick={onDismiss} aria-label="Dismiss error"><CloseIcon size={16}/></Button>}
  </div>;
}
