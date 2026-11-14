import type { ReviewPlan } from '../shared/types';
import { ChevronIcon, CloseIcon, WarningIcon } from './Icons';
import { BusyIndicator } from './BusyIndicator';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { useEffect, useRef, useState } from 'react';
import { buildDiffLines } from '../../vendor/buildDiffLines';
import { foldSegments } from '../../vendor/foldSegments';
import { CopyValue } from './CopyValue';
import { compactValue } from '../lib/compactValue';
import { ErrorDisclosure } from './ErrorDisclosure';
import { errorSummary, reviewSummary } from '../lib/error-message';

export function ReviewDialog({ plan, initialItemIds, onClose, onApply, pendingAction, error, finalFocus }: { plan: ReviewPlan | null; initialItemIds?: string[]; error?: string | null; onClose: () => void; onApply: (itemIds?: string[]) => void; pendingAction: 'apply' | 'discard' | null; finalFocus: () => HTMLElement | false }) {
  const retainedPlan = useRef(plan);
  if (plan) retainedPlan.current = plan;
  const open = Boolean(plan);
  const reviewOpen = useRef(open);
  reviewOpen.current = open;
  const pending = Boolean(pendingAction);
  const [selected, setSelected] = useState<string[]>([]);
  useEffect(() => { if (plan) setSelected(plan.items?.filter(item => !item.conflict && (initialItemIds === undefined || initialItemIds.includes(item.id))).map(item => item.id) || []); }, [plan, initialItemIds]);
  plan = plan || retainedPlan.current;
  const changes = plan?.changes || [];
  const disclosureBlocked = !plan?.canApply && Boolean(plan?.accountDetails?.requiresInstallationDisclosure);
  const accountNotes = plan?.accountDetails ? plan.warnings.filter(warning => /^(Authorization policy:|Codex installs the current remote version;|Undo compensates through Codex\.|Required privacy or terms documents are unavailable\.|Codex requires its native installation disclosure\.|Removal is blocked because)/.test(warning)) : [];
  const warnings = plan?.warnings.filter(warning => !accountNotes.includes(warning)) || [];
  const summary = plan ? reviewSummary(plan.summary, plan.warnings) : '';
  const accountNote = (warning: string) => plan?.kind === 'remove' ? warning.replace('Install and manage this plugin in Codex', 'Manage or remove this plugin in Codex') : warning;
  return <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && !pending && onClose()} onOpenChangeComplete={nextOpen => { if (!nextOpen && !reviewOpen.current) retainedPlan.current = null; }}><DialogContent inert={!open || undefined} aria-busy={pending} className="review-dialog" showCloseButton={false} finalFocus={finalFocus}>{plan && <>
    <DialogHeader><div><DialogTitle id="review-title">{plan.title}</DialogTitle></div><Button variant="ghost" className="icon-button" onClick={onClose} disabled={pending} aria-label="Close review"><CloseIcon /></Button></DialogHeader>
    {disclosureBlocked && <div className="review-warnings review-blocker" role="status"><p><WarningIcon size={15}/>{plan.kind === 'remove' ? 'Removal is blocked: Relay cannot complete the required Codex disclosure if this removal needs to be undone. Manage or remove this plugin in Codex.' : 'Installation is blocked: complete the required plugin disclosure in Codex.'}</p></div>}
    <DialogDescription className="review-summary description-preview">{summary}</DialogDescription>{summary.length > 180 && <details className="description-disclosure"><summary>Read full summary<ChevronIcon size={14}/></summary><p>{summary}</p></details>}
    <dl className="review-facts"><div><dt>Agent</dt><dd>{plan.agent === 'codex' ? 'Codex' : 'Claude Code'}</dd></div>{plan.kind === 'agent-update' ? <><div><dt>Installed</dt><dd>{plan.currentVersion}</dd></div><div><dt>Available</dt><dd>{plan.latestVersion || 'Not checked'}</dd></div><div><dt>Installer</dt><dd>{plan.installer}</dd></div><div><dt>Installation</dt><dd><CopyValue value={plan.scopeLabel} label="installation path"/></dd></div></> : <><div><dt>Destination</dt><dd><CopyValue value={plan.scopeLabel} label="destination"/></dd></div>{plan.revision && <div><dt>Revision</dt><dd><CopyValue value={plan.revision} label="source revision" display={plan.revision.slice(0, 7)}/></dd></div>}</>}</dl>
    {plan.accountDetails && <AccountPluginReview details={plan.accountDetails} removal={plan.kind === 'remove'}/>}
    {plan.kind === 'agent-update' && plan.command && <p className="agent-update-command"><span>Command</span><code>{plan.command}</code></p>}
    {accountNotes.length > 0 && <details className="account-change-details"><summary>Account change details<ChevronIcon size={14}/></summary>{accountNotes.map(warning => <p key={warning}>{accountNote(warning)}</p>)}</details>}
    {warnings.length > 0 && <div className="review-warnings">{warnings.map(warning => warning.length > 180 ? <div className="review-warning-detail" key={warning}><p><WarningIcon size={15}/>{errorSummary(warning, 'Review this warning before applying.')}</p><CopyValue value={warning} display="Details" label="review warning"/></div> : <p key={warning}><WarningIcon size={15}/>{warning}</p>)}</div>}
    {error && <ErrorDisclosure error={error} title="Change needs attention" className="inline-error"/>}{error && !plan.canApply && <p className="field-help">Close this review, refresh the library, and review the change again.</p>}
    {plan.items && <div className="plan-heading"><h3>Skills to install</h3><span>{selected.length} of {plan.items.length} selected</span></div>}
    {plan.items && <div className="plan-items" aria-label="Planned skills">{plan.items.map(item => <div key={item.id} className={`plan-item ${item.conflict ? 'is-conflict' : ''}`}><label><Checkbox checked={selected.includes(item.id)} onCheckedChange={(checked) => setSelected(current => checked ? [...current, item.id] : current.filter(id => id !== item.id))} disabled={pending || !plan.canApply || item.conflict} aria-label={`Install ${item.name}`}/><span className="plan-item-copy"><b title={item.name}>{item.name}</b></span>{item.conflict && <em>Conflict</em>}</label><div className="plan-item-details"><details className="plan-item-description"><summary><small>{item.description || 'No description provided.'}</small><span className="field-help">Details<ChevronIcon size={14}/></span></summary>{item.description && <p>{item.description}</p>}{item.name.length > 60 && <CopyValue value={item.name} label="skill name" display="Full skill name"/>}<CopyValue value={item.destination} label={`destination for ${item.name}`}/></details></div></div>)}</div>}
    {changes.length > 0 && <div className="plan-heading"><h3>File changes</h3><span>{changes.length} {changes.length === 1 ? 'file' : 'files'}</span></div>}
    {changes.length > 0 && <div className="change-list" aria-label="File changes">{changes.map(change => <details key={change.path}><summary><span className={`change-status ${change.status}`}>{change.status}</span><span className="mono" title={change.path}>{compactValue(change.path)}</span><ChevronIcon size={14}/></summary><CopyValue value={change.path} label="changed file path"/>{!change.binary && <FileDiff before={change.before} after={change.after}/>} {change.binary && <p className="muted">Binary file; content is not shown.</p>}</details>)}</div>}
    <footer><Button variant="outline" disabled={pending} onClick={onClose}>{pendingAction === 'discard' && <BusyIndicator/>}{pendingAction === 'discard' ? 'Closing review…' : error && !plan.canApply ? 'Close review' : 'Cancel'}</Button><Button variant={plan.kind === 'remove' ? 'destructive' : 'default'} disabled={!plan.canApply || pending || Boolean(plan.items?.length && !selected.length)} onClick={() => onApply(plan?.items ? selected : undefined)}>{pendingAction === 'apply' && <BusyIndicator/>}{pendingAction === 'apply' ? (plan.kind === 'agent-update' ? 'Updating…' : 'Applying…') : plan.kind === 'agent-update' ? 'Update in background' : actionLabel(plan.kind)}</Button></footer>
    </>}
  </DialogContent></Dialog>;
}
function AccountPluginReview({ details, removal }: { details: NonNullable<ReviewPlan['accountDetails']>; removal: boolean }) {
  const capabilities = [
    { label: 'Skills', items: details.skills },
    { label: 'Hooks', items: details.hooks },
    { label: 'Apps', items: details.apps },
    { label: 'MCP servers', items: details.mcpServers },
    { label: 'App templates', items: details.appTemplates || [] },
  ];
  return <section aria-label="Codex account plugin">
    <dl className="review-facts"><div><dt>Plugin</dt><dd className="mono">{details.pluginId}</dd></div><div><dt>Version</dt><dd>{details.version || 'Not reported'}</dd></div><div><dt>Developer</dt><dd>{details.developer || 'Not reported'}</dd></div>{details.remotePluginId && <div><dt>Account plugin ID</dt><dd className="mono">{details.remotePluginId}</dd></div>}<div><dt>Scheduled tasks</dt><dd>{new Intl.NumberFormat().format(details.scheduledTasks)}</dd></div></dl>
    {(details.privacyPolicyUrl || details.termsOfServiceUrl || details.requiresInstallationDisclosure) && <section className="account-disclosure" aria-label="Plugin installation documents"><h3>Installation documents</h3>{details.privacyPolicyUrl && <div className="account-document"><a href={details.privacyPolicyUrl} target="_blank" rel="noreferrer">Privacy policy</a><CopyValue value={details.privacyPolicyUrl} label="privacy policy URL"/></div>}{details.termsOfServiceUrl && <div className="account-document"><a href={details.termsOfServiceUrl} target="_blank" rel="noreferrer">Terms of service</a><CopyValue value={details.termsOfServiceUrl} label="terms of service URL"/></div>}{details.requiresInstallationDisclosure && <p className="field-help">{removal ? 'Codex must handle the required disclosure when restoring this plugin. Manage or remove it in Codex.' : 'Install this plugin in Codex to complete its required installation disclosure.'}</p>}</section>}
    <div className="plan-heading"><h3>Declared capabilities</h3></div>
    <div className="change-list" aria-label="Declared plugin capabilities">{capabilities.map(capability => <details key={capability.label}><summary><span>{capability.label}</span><span>{capability.items.length}</span><ChevronIcon size={14}/></summary>{capability.items.length ? <ul className="field-help">{capability.items.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul> : <p className="field-help">None declared.</p>}</details>)}</div>
    <p className="field-help">{details.undo}</p>
  </section>;
}
function actionLabel(kind: ReviewPlan['kind']) { return kind === 'adopt' ? 'Record source' : kind === 'remove' ? 'Remove from agent' : kind === 'mode' ? 'Apply setting' : kind === 'update' ? 'Apply update' : kind === 'plugin' ? 'Install plugin' : 'Install selected skills'; }
function FileDiff({ before = '', after = '' }: { before?: string; after?: string }) {
  const rows = buildDiffLines(before, after);
  if (!rows.length) return <p className="muted">No text preview available.</p>;
  return <pre className="file-diff"><code>{foldSegments(rows).map((segment, index) => segment.kind === 'fold' ? <span className="diff-fold" key={`fold-${index}`}>… {segment.to - segment.from} unchanged lines</span> : rows.slice(segment.from, segment.to).map(row => <span className={`diff-row ${row.marker === '+' ? 'added' : row.marker === '-' ? 'removed' : ''}`} key={`${row.lineNumber}-${row.marker}`}><i>{row.lineNumber}</i><b>{row.marker}</b><span>{row.segments.map((part, partIndex) => <mark key={partIndex} className={part.emphasis ? 'emphasis' : ''}>{part.text}</mark>)}</span></span>))}</code></pre>;
}
