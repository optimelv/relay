import { FormEvent, type MouseEvent, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AgentId, CatalogSkill, AutomaticUpdatesPolicy, ConfigureUpdatesRequest, DescriptionSettings, InstallScope, Installation, NativeMarketplace, PackageRecord, ReviewPlan, SkillMode, Snapshot } from './shared/types';
import { count, sourceLabel } from './lib/utils';
import { librarySource } from './lib/library-source';
import { agentAvailability, installationMode } from './lib/availability';
import { Discover } from './components/Discover';
import { LibraryBrowser } from './components/LibraryBrowser';
import { ToggleGroup } from '@base-ui/react/toggle-group';
import { Toggle } from '@base-ui/react/toggle';
import { shortcutLabels, type SearchShortcut, type SearchTarget, type ShortcutStatus } from './shared/quick-search';
import { AgentTags } from './components/AgentTags';
import { AgentSetup, installerSetupHint } from './components/AgentSetup';
import { AgentStatusLine } from './components/AgentStatusLine';
import { ScanTime } from './components/ScanTime';
import { ResizableSidebar } from './components/ResizableSidebar';
import { installationScope } from './shared/installation-scope';
import { AgentLibraryTree } from './components/AgentLibraryTree';
import { UpdatesList } from './components/UpdatesList';
import { needsUpdateSource, updateInstallations, updateUnavailableReason } from './lib/update-availability';
import { IntegrationList, TopicFolders } from './components/LibraryOverview';
import { libraryTopics, matchingSkills, organizationOf, packageMatches, packageName, skillFiles, skillInView, skillOrganization, type TopicId } from './shared/library-organization';
import { catalogSelection } from './lib/catalog-selection';
import { ArrowUpRightIcon, SettingsIcon, PlugIcon, CompassIcon, PanelIcon, TerminalIcon, ArrowIcon, CheckIcon, ChevronIcon, CloseIcon, FolderIcon, PlusIcon, RefreshIcon, SearchIcon, WarningIcon } from './components/Icons';
import { ReviewDialog } from './components/ReviewDialog';
import { BusyIndicator } from './components/BusyIndicator';
import { ErrorDisclosure } from './components/ErrorDisclosure';
import { sourceReviewError } from './lib/error-message';
import { CopyValue } from './components/CopyValue';
import { accountNotice, agentPreferencesKey, agentView, visibleAgents } from './lib/agent-preferences';
import { Checkbox } from './components/ui/checkbox';
import { Input } from './components/ui/input';
import { Button, buttonVariants } from './components/ui/button';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectItem } from './components/ui/select';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './components/ui/dialog';
import { LibraryLoading, LibrarySkeleton, LibraryLoadFeedback } from './components/LibraryLoading';
import type { ScanPhase } from './shared/types';
import installerFolders from '../assets/app/installer-folders.svg';
import relayMarkDark from '../assets/brand/relay-mark-dark.svg';

type Page = 'library' | 'integrations' | 'discover' | 'updates';
const onboardingKey = 'relay.agent-onboarding.seen';

export default function App() {
  const [shortcut, setShortcut] = useState<ShortcutStatus>();
  const [shortcutBusy, setShortcutBusy] = useState(false);
  const [shortcutError, setShortcutError] = useState('');
  const [searchTarget, setSearchTarget] = useState<SearchTarget>();
  const [readerLaunch, setReaderLaunch] = useState<{ packageId: string; skill: string; sequence: number }>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const supportsAgentSetup = Boolean(window.relay.agentSetupStatus && window.relay.applyAgentSetup);
  const [installerLaunch, setInstallerLaunch] = useState<boolean>();
  const [onboardingOpen, setOnboardingOpen] = useState(() => {
    if (!supportsAgentSetup) return false;
    try { return localStorage.getItem(onboardingKey) !== '1'; }
    catch { return false; }
  });
  function dismissOnboarding() {
    setOnboardingOpen(false);
    // A preview must not consume setup for the installed copy. Before the
    // CLI check finishes (or without a CLI) use only this UI fallback.
    const temporaryPath = location.pathname.startsWith('/Volumes/') || location.pathname.includes('/AppTranslocation/');
    if (installerLaunch ?? temporaryPath) return;
    try { localStorage.setItem(onboardingKey, '1'); } catch { /* The library remains available. */ }
  }
  const settingsTrigger = useRef<HTMLButtonElement | null>(null);
  const [inventory, setSnapshot] = useState<Snapshot | null>(null);
  const [shownAgents, setShownAgents] = useState<AgentId[]>(() => {
    try { return visibleAgents(JSON.parse(localStorage.getItem(agentPreferencesKey) || 'null')); }
    catch { return visibleAgents(null); }
  });
  const snapshot = useMemo(() => agentView(inventory, shownAgents), [inventory, shownAgents]);
  useEffect(() => { try { localStorage.setItem(agentPreferencesKey, JSON.stringify(shownAgents)); } catch { /* Keep the session usable when storage is unavailable. */ } }, [shownAgents]);
  const [page, setPage] = useState<Page>('library');
  const [query, setQuery] = useState('');
  const [readerQuery, setReaderQuery] = useState('');
  const [taskTag, setTaskTag] = useState('');
  const [agent, setAgent] = useState<'all' | AgentId>('all');
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [topicId, setTopicId] = useState<TopicId | 'all' | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [readerId, setReaderId] = useState<string | null>(null);
  const [review, setReview] = useState<ReviewPlan | null>(null);
  const [catalogSkill, setCatalogSkill] = useState<CatalogSkill | null>(null);
  const [reviewItems, setReviewItems] = useState<string[] | undefined>();
  const [reviewPendingAction, setReviewPendingAction] = useState<'apply' | 'discard' | 'plugin' | null>(null);
  const reviewBusy = Boolean(reviewPendingAction);
  const cliUpdating = Boolean(inventory?.agents.some(item => item.updateJob?.status === 'running'));
  const observedUpdateJobs = useRef(new Map<string, string>());
  useEffect(() => {
    for (const agent of inventory?.agents || []) {
      const job = agent.updateJob;
      if (!job) continue;
      const previous = observedUpdateJobs.current.get(job.id);
      observedUpdateJobs.current.set(job.id, job.status);
      if (previous === 'running' && job.status !== 'running') setNotice({ text: job.message || `${agent.name} update finished.` });
    }
  }, [inventory]);
  const [drawer, setDrawer] = useState<'install' | 'collection' | null>(null);
  const [notice, setNotice] = useState<{ text: string; undoId?: string; target?: string; failed?: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [updatesBusy, setUpdatesBusy] = useState(false);
  const [projectBusy, setProjectBusy] = useState(false);
  const [requestedProjectId, setRequestedProjectId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [collectionBusy, setCollectionBusy] = useState(false);
  const [policyBusy, setPolicyBusy] = useState<string | null>(null);
  const [sourceLookupBusy, setSourceLookupBusy] = useState(false);
  const [automaticBusy, setAutomaticBusy] = useState(false);
  const [agentChecking, setAgentChecking] = useState(false);
  const [agentCheckError, setAgentCheckError] = useState<string | null>(null);
  const context = useRef<string | null>(null);
  const selectedTrigger = useRef<HTMLElement | null>(null);
  const reviewTrigger = useRef<HTMLElement | null>(null);
  const addTrigger = useRef<HTMLButtonElement | null>(null);
  const collectionTrigger = useRef<HTMLButtonElement | null>(null);
  const searchInput = useRef<HTMLInputElement | null>(null);
  const viewGeneration = useRef(0);
  const returnFocus = useRef<string | null>(null);
  const choosingProject = useRef(false);
  const readingProject = useRef<number | null>(null);
  const refreshing = useRef(false);
  const refreshAgain = useRef(false);
  const checkingAgents = useRef(false);
  const relayMark = relayMarkDark;
  const [scanPhase, setScanPhase] = useState<ScanPhase | null>(null);
  const activeScan = useRef<string | null>(null);
  useEffect(() => window.relay.onScanProgress?.(progress => { if (progress.requestId === activeScan.current) setScanPhase(progress.phase); }), []);
  const scan = async (projectId: string | null = context.current, background = false) => {
    const generation = background ? viewGeneration.current : ++viewGeneration.current;
    const requestId = background ? undefined : crypto.randomUUID();
    if (requestId) { activeScan.current = requestId; setScanPhase(null); }
    if (!background) { readingProject.current = generation; setRequestedProjectId(projectId); setProjectBusy(true); }
    setScanError(null);
    if (!background) setError(null);
    try { const next = await (window.relay.onScanProgress ? window.relay.scan(projectId, requestId) : window.relay.scan(projectId)); if (generation === viewGeneration.current) { if (context.current !== next.selectedProjectId) { setCollectionId(null); setTopicId(null); setTaskTag(''); setReaderId(null); setSelectedId(null); } context.current = next.selectedProjectId; setSnapshot(next); } return next; }
    catch (reason) { if (generation === viewGeneration.current) setScanError(message(reason, 'Unable to read the agent library. Check the agent connection and try again.')); return null; }
    finally { if (!background && readingProject.current === generation) { readingProject.current = null; if (generation === viewGeneration.current) setProjectBusy(false); if (refreshAgain.current) void refreshLibrary(); } }
  };
  const checkAgentUpdates = async (force = false) => {
    if (checkingAgents.current) return;
    checkingAgents.current = true; setAgentChecking(true);
    try { const next = await window.relay.checkAgentUpdates(force); setSnapshot(current => current ? { ...current, agents: next.agents } : current); setAgentCheckError(null); }
    catch (reason) { setAgentCheckError(message(reason, 'CLI version check unavailable.')); }
    finally { checkingAgents.current = false; setAgentChecking(false); }
  };
  useEffect(() => {
    let active = true;
    void (async () => {
      const cached = await window.relay.initialSnapshot?.().catch(() => undefined);
      if (!active) return;
      if (cached) setSnapshot(current => current || cached);
      if (await scan(null) && active) void checkAgentUpdates();
    })();
    const timer = window.setInterval(() => void checkAgentUpdates(), 60 * 60 * 1000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    const search = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k' || review || drawer || selectedId || settingsOpen || onboardingOpen) return;
      event.preventDefault();
      if (readerId) { returnFocus.current = '.topbar .search input'; setReaderId(null); setReaderQuery(''); setTopicId(null); setCollectionId(null); setTaskTag(''); }
      document.querySelector<HTMLInputElement>(page === 'discover' ? '.discover-search input' : '.topbar .search input')?.focus();
    };
    document.addEventListener('keydown', search);
    return () => document.removeEventListener('keydown', search);
  }, [page, review, drawer, selectedId, readerId, settingsOpen, onboardingOpen]);
  const refreshLibrary = async () => {
    refreshAgain.current = true;
    if (choosingProject.current || readingProject.current || refreshing.current) return;
    refreshing.current = true;
    try { do { refreshAgain.current = false; await scan(context.current, true); } while (refreshAgain.current && !choosingProject.current && !readingProject.current); }
    finally { refreshing.current = false; }
  };
  useEffect(() => window.relay.onLibraryChanged(() => { void refreshLibrary(); }), []);
  useEffect(() => {
    if (!snapshot?.descriptions?.pending || snapshot.descriptions.error) return;
    const timer = window.setTimeout(() => void refreshLibrary(), 5000);
    return () => window.clearTimeout(timer);
  }, [snapshot]);
  useEffect(() => { document.documentElement.dataset.theme = 'dark'; localStorage.removeItem('relay-theme'); }, []);
  useEffect(() => {
    const keyboard = () => { document.documentElement.dataset.input = 'keyboard'; };
    const pointer = () => { delete document.documentElement.dataset.input; };
    const pointerMove = (event: PointerEvent) => {
      if (document.documentElement.dataset.input === 'keyboard' && event.pointerType === 'mouse' && (event.movementX || event.movementY)) pointer();
    };
    document.addEventListener('keydown', keyboard);
    document.addEventListener('pointerdown', pointer);
    document.addEventListener('pointermove', pointerMove, { passive: true });
    return () => { document.removeEventListener('keydown', keyboard); document.removeEventListener('pointerdown', pointer); document.removeEventListener('pointermove', pointerMove); };
  }, []);

  const matchingPackages = useMemo(() => {
    if (!snapshot) return [];
    const lowered = query.trim().toLowerCase();
    return snapshot.packages.filter(pack => {
      const organization = organizationOf(pack);
      const kindMatch = page === 'integrations' ? organization.kind !== 'skills' : page !== 'library' || Boolean(collectionId) || organization.kind === 'skills';
      const topicMatch = page !== 'library' || !topicId || topicId === 'all' || skillFiles(pack).some(item => skillInView(item, topicId, '', agent));
      const collectionMatch = !collectionId || pack.collectionIds.includes(collectionId);
      const agentMatch = agent === 'all' || (page === 'library' ? skillFiles(pack) : pack.installations).some(item => item.agent === agent);
      const updateMatch = page !== 'updates' || updateInstallations(pack, agent, 'available').length > 0 || updateInstallations(pack, agent, 'modified').length > 0 || updateInstallations(pack, agent).some(needsUpdateSource);
      const queryMatch = !lowered || packageMatches(pack, lowered, page === 'library' ? agent : 'all');
      return kindMatch && topicMatch && collectionMatch && agentMatch && updateMatch && queryMatch;
    });
  }, [snapshot, query, collectionId, agent, page, topicId]);
  const taskOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const pack of matchingPackages) {
      const tags = new Set(skillFiles(pack).filter(item => skillInView(item, topicId && topicId !== 'all' ? topicId : undefined, '', agent)).flatMap(item => skillOrganization(item).tags));
      for (const tag of tags) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([tag, total]) => ({ value: tag, label: `${tag} (${total})` }));
  }, [matchingPackages, topicId, agent]);
  const packages = page === 'library' && taskTag ? matchingPackages.filter(pack => skillFiles(pack).some(item => skillInView(item, topicId && topicId !== 'all' ? topicId : undefined, taskTag, agent))) : matchingPackages;
  const topic = libraryTopics.find(item => item.id === topicId);
  const libraryTitle = page === 'updates' ? 'Updates' : page === 'integrations' ? 'Integrations' : collectionId ? snapshot?.collections.find(item => item.id === collectionId)?.name || 'Collection' : topic?.name || (taskTag || (topicId === 'all' ? 'All libraries' : query.trim() ? 'Search results' : 'Skills'));
  const overview = page === 'library' && !topicId && !collectionId && !query.trim() && !taskTag;
  const readerPackage = page === 'library' ? packages.find(pack => pack.id === readerId) : undefined;
  const showWorkspaceBack = Boolean(readerPackage || (page === 'library' && (
    collectionId || query.trim() || taskTag || (topicId && (topicId !== 'all' || agent !== 'all'))
  )));
  useEffect(() => { setReaderQuery(''); }, [readerId]);
  const searchLibrary = (value: string) => { if (readerId) returnFocus.current = '.topbar .search input'; setQuery(value); setTopicId(null); setCollectionId(null); setTaskTag(''); setReaderId(null); setSelectedId(null); };
  const openLibrary = () => { returnFocus.current = topicId === 'all' ? '[data-all-libraries]' : topicId ? `[data-topic-id="${topicId}"]` : '.topbar .search input'; setReaderId(null); setPage('library'); setTopicId('all'); setCollectionId(null); setSelectedId(null); setQuery(''); setTaskTag(''); setAgent('all'); };
  const openAgentLibrary = (id: 'all' | AgentId, nextTopic?: TopicId, libraryId?: string) => { setPage('library'); setAgent(id); setTopicId(nextTopic || 'all'); setReaderId(libraryId || null); setCollectionId(null); setSelectedId(null); setQuery(''); setTaskTag(''); };
  useEffect(() => {
    void window.relay.searchShortcut?.().then(setShortcut).catch(() => {});
    const take = () => {
      void window.relay.takeSearchTarget?.().then(target => {
        if (target) setSearchTarget(target);
      }).catch(() => setError('Couldn’t open this skill. Try searching again.'));
    };
    const stop = window.relay.onSearchTarget?.(take);
    take();
    return stop;
  }, []);
  const switchShortcut = async (value: SearchShortcut) => {
    if (!window.relay.setSearchShortcut || shortcutBusy) return;
    setShortcutBusy(true);
    setShortcutError('');
    try { setShortcut(await window.relay.setSearchShortcut(value)); }
    catch (error) {
      setShortcutError(/Shortcut unavailable/.test(String(error))
        ? shortcutLabels[value] + ' is unavailable. Try a different shortcut.'
        : 'Couldn’t save your shortcut. Your previous setting is unchanged.');
    }
    finally { setShortcutBusy(false); }
  };
  // Wait for the current dialog to close. A search must never discard an install or a form.
  const loadingTarget = useRef<SearchTarget | undefined>(undefined);
  useEffect(() => {
    if (!searchTarget || !snapshot || snapshot.cached || projectBusy || review || drawer || selectedId ||
        settingsOpen || onboardingOpen || actionBusy || undoBusy || updatesBusy || automaticBusy) return;
    if (snapshot.selectedProjectId !== searchTarget.projectId && loadingTarget.current !== searchTarget) {
      loadingTarget.current = searchTarget;
      void scan(searchTarget.projectId);
      return;
    }
    setSearchTarget(undefined);
    const pack = snapshot.packages.find(pack => pack.id === searchTarget.packageId);
    if (snapshot.selectedProjectId !== searchTarget.projectId || !pack ||
        !skillFiles(pack).some(item => item.name === searchTarget.skill)) {
      setError('This skill is no longer available. Try searching again.');
      return;
    }
    returnFocus.current = null;
    setReaderQuery('');
    setReaderLaunch(previous => ({ ...searchTarget, sequence: (previous?.sequence || 0) + 1 }));
    openAgentLibrary('all', undefined, pack.id);
  }, [searchTarget, snapshot, projectBusy, review, drawer, selectedId, settingsOpen, onboardingOpen, actionBusy, undoBusy, updatesBusy, automaticBusy]);
  const closeReader = () => { if (readerId) returnFocus.current = `[data-library-id="${CSS.escape(readerId)}"]`; setReaderId(null); };
  useLayoutEffect(() => { document.querySelector('.workspace')?.scrollTo({ top: 0 }); (heading.current || document.getElementById('top'))?.focus({ preventScroll: true }); }, [page, topicId, collectionId, agent, readerId]);
  useEffect(() => {
    const selector = returnFocus.current;
    if (!selector) return;
    const target = document.querySelector<HTMLElement>(selector);
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'nearest' });
      returnFocus.current = null;
    } else if (selector === '.recent-changes > summary') {
      heading.current?.focus({ preventScroll: true });
      returnFocus.current = null;
    }
  }, [overview, readerId, query, taskTag, agent, notice]);
  const unfilteredUpdates = page === 'updates' && !query.trim() && !collectionId && agent === 'all';
  const selected = packages.find(pack => pack.id === selectedId) || null;
  useEffect(() => { if (selectedId && !selected) setSelectedId(null); }, [selectedId, selected]);
  useEffect(() => { if (readerId && !packages.some(pack => pack.id === readerId)) setReaderId(null); }, [readerId, packages]);
  const selectedProject = snapshot?.projects.find(project => project.id === snapshot.selectedProjectId) || null;

  const openAction = async (installation: Installation, action: 'update' | 'remove' | 'mode' | 'adopt', mode?: SkillMode, settingScope?: 'user' | 'project-local', sourceUrl?: string) => {
    if (actionBusy || projectBusy || snapshot?.cached || installation.staleAt) return;
    reviewTrigger.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setActionBusy(installation.id); setReviewItems(undefined);
    try { setError(null); setReview(await window.relay.previewAction({ installationId: installation.id, action, mode, settingScope, sourceUrl, projectId: snapshot?.selectedProjectId || undefined })); }
    catch (reason) { setError(message(reason, 'Unable to prepare the change. Nothing was changed.')); }
    finally { setActionBusy(null); }
  };
  const openAgentUpdate = async (id: AgentId) => {
    if (actionBusy || projectBusy || snapshot?.cached || agentChecking || reviewBusy || automaticBusy || policyBusy || cliUpdating) return;
    reviewTrigger.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setActionBusy(`agent:${id}`); setError(null); setReviewItems(undefined);
    try { setReview(await window.relay.previewAgentUpdate(id)); }
    catch (reason) { setError(message(reason, 'Unable to prepare the CLI update. Nothing was changed.')); }
    finally { setActionBusy(null); }
  };
  const reviewPlugin = async (pluginId: string) => {
    if (reviewBusy || cliUpdating || !review?.revision || !review.pluginSource?.nativeIds.includes(pluginId)) return;
    setReviewPendingAction('plugin'); setError(null);
    try {
      const next = await window.relay.previewNativePlugin({
        agent: review.agent, pluginId, marketplaceSource: `${review.pluginSource.repository}/tree/${review.revision}`,
      });
      try {
        if (next.agent !== review.agent || next.revision !== review.revision) throw new Error('The source changed. Review the repository again.');
        await window.relay.discardPlan(review.id);
      } catch (reason) { await window.relay.discardPlan(next.id).catch(() => undefined); throw reason; }
      setReviewItems(undefined); setReview(next);
    } catch (reason) {
      setError(message(reason, 'Unable to review this plugin. You can still select individual skills.'));
    } finally { setReviewPendingAction(null); }
  };
  const applyReview = async (itemIds?: string[]) => {
    if (!review || reviewBusy) return;
    if (cliUpdating) return;
    setReviewPendingAction('apply'); setError(null);
    try {
      const result = await (review.kind === 'agent-update' ? window.relay.applyPlan(review.id, [], true) : window.relay.applyPlan(review.id, itemIds));
      context.current = result.snapshot.selectedProjectId; ++viewGeneration.current; setProjectBusy(false); setSnapshot(result.snapshot); setNotice({ text: result.message, undoId: result.undoId, target: review.targetScope ? `${review.agent === 'codex' ? 'Codex' : 'Claude Code'} / ${review.targetScope}` : undefined }); setReview(null);
    } catch (reason) {
      setError(message(reason, review.kind === 'agent-update' ? 'Unable to update the CLI. Check the installation before trying again.' : 'Unable to apply the change. Check the files and try again.'));
      setReview(current => current ? { ...current, canApply: false } : current);
      if (review.accountDetails) void refreshLibrary();
      else if (review.kind === 'agent-update') {
        void window.relay.scan(context.current).then(next => setSnapshot(current => current ? { ...current, agents: next.agents } : current)).catch(() => undefined);
      }
    }
    finally { setReviewPendingAction(null); }
  };
  const closeReview = async () => {
    if (!review || reviewBusy) return;
    setReviewPendingAction('discard'); setError(null);
    try { await window.relay.discardPlan(review.id); setReview(null); }
    catch (reason) { setError(message(reason, 'Unable to discard the prepared change. Try again.')); }
    finally { setReviewPendingAction(null); }
  };
  const undo = async (operationId = notice?.undoId) => {
    if (!operationId || undoBusy || automaticBusy) return;
    const fromNotice = Boolean(document.activeElement?.closest('.notice-toast'));
    const fromHistory = Boolean(document.activeElement?.closest('.recent-changes'));
    const fromSettings = Boolean(document.activeElement?.closest('.update-run'));
    setUndoBusy(true); setError(null);
    try {
      const result = await window.relay.undo(operationId);
      context.current = result.snapshot.selectedProjectId;
      ++viewGeneration.current;
      setProjectBusy(false);
      setSnapshot(result.snapshot);
      if (fromNotice) returnFocus.current = '.notice-toast [aria-label="Dismiss notification"]';
      if (fromHistory) returnFocus.current = result.snapshot.recentChanges?.length ? '.recent-changes > summary' : '#workspace-title';
      if (fromSettings) returnFocus.current = '.update-run > summary';
      setNotice({ text: result.message });
    }
    catch (reason) {
      if (fromNotice) {
        returnFocus.current = '.notice-toast [aria-label="Dismiss notification"]';
        setNotice({ text: message(reason, 'Unable to undo the change.'), target: notice?.target, failed: true });
      } else setError(message(reason, 'Unable to undo the change.'));
    }
    finally { setUndoBusy(false); }
  };
  const chooseProject = async () => {
    choosingProject.current = true;
    const generation = ++viewGeneration.current;
    setRequestedProjectId(context.current);
    setProjectBusy(true);
    setError(null);
    try { const next = await window.relay.chooseProject(); if (generation === viewGeneration.current) { if (context.current !== next.selectedProjectId) { setCollectionId(null); setTopicId(null); setTaskTag(''); setReaderId(null); setSelectedId(null); } context.current = next.selectedProjectId; setSnapshot(next); } }
    catch (reason) { setError(message(reason, 'Unable to choose a project.')); }
    finally { choosingProject.current = false; if (generation === viewGeneration.current) setProjectBusy(false); if (refreshAgain.current) void refreshLibrary(); }
  };
  const checkUpdates = async () => {
    const generation = viewGeneration.current;
    const projectId = context.current;
    setUpdatesBusy(true); setError(null);
    try { const next = await window.relay.checkUpdates(); if (generation === viewGeneration.current && context.current === projectId && next.selectedProjectId === projectId) setSnapshot(next); }
    catch (reason) { if (generation === viewGeneration.current) setError(message(reason, 'Unable to check for updates.')); }
    finally { setUpdatesBusy(false); void checkAgentUpdates(); }
  };
  const configureUpdates = async (mode: ConfigureUpdatesRequest['mode'], installationId?: string) => {
    if (policyBusy || automaticBusy || projectBusy || snapshot?.cached) return;
    const generation = viewGeneration.current;
    setPolicyBusy(installationId || 'global'); setError(null);
    try { const next = await window.relay.configureUpdates({ mode, installationId, projectId: context.current || undefined }); if (generation === viewGeneration.current) setSnapshot(next); }
    catch (reason) { setError(message(reason, 'Unable to save the update setting.')); }
    finally { setPolicyBusy(null); }
  };
  const runAutomaticUpdates = async () => {
    if (automaticBusy || policyBusy || projectBusy || snapshot?.cached || undoBusy) return;
    const generation = viewGeneration.current;
    setAutomaticBusy(true); setError(null);
    try { const next = await window.relay.runAutomaticUpdates(); if (generation === viewGeneration.current) setSnapshot(next); }
    catch (reason) { setError(message(reason, 'Unable to run automatic updates.')); }
    finally { setAutomaticBusy(false); }
  };

  const configureSourceLookup = async (enabled: boolean) => {
    if (sourceLookupBusy) return;
    setSourceLookupBusy(true); setError(null);
    try { await window.relay.configureSourceLookup(enabled); await refreshLibrary(); }
    catch (reason) { setError(message(reason, 'Unable to save public source lookup.')); }
    finally { setSourceLookupBusy(false); }
  };

  if (!snapshot) return <LibraryLoading error={scanError} phase={scanPhase} mark={relayMark} onRetry={() => void scan(null)} />;
  const libraryBusy = projectBusy || Boolean(snapshot.cached);
  const accountStatus = accountNotice(snapshot, agent, page === 'integrations');
  const updateContext = agent === 'all' && shownAgents.length === 2 && !query.trim() && snapshot.skillUpdateCheck
    ? `${count(snapshot.skillUpdateCheck.checked, 'installation')} checked`
    : selectedProject?.name || 'Personal';
  return <main className="app-shell">
    <a className="skip-link" href="#top" onClick={event => { event.preventDefault(); document.getElementById('top')?.focus(); }}>Skip to content</a>
    <ResizableSidebar>
      <div className="sidebar-titlebar" aria-hidden="true"/>
      <a className="brand" href="#top" aria-label="Relay library" onClick={event => { event.preventDefault(); openLibrary(); }}><img src={relayMark} width="24" height="24" alt=""/><span>relay</span></a>
      <nav className="primary-nav" aria-label="Library sections">
        <button aria-current={page === 'integrations' ? 'page' : undefined} className={page === 'integrations' ? 'active' : ''} onClick={() => { setPage('integrations'); setAgent('all'); setTopicId(null); setReaderId(null); setCollectionId(null); setQuery(''); setTaskTag(''); setSelectedId(null); }}><PlugIcon/>Integrations</button>
        <button aria-current={page === 'discover' ? 'page' : undefined} className={page === 'discover' ? 'active' : ''} onClick={() => { setSelectedId(null); setPage('discover'); }}><CompassIcon/>Discover</button>
        <button aria-current={page === 'updates' ? 'page' : undefined} className={page === 'updates' ? 'active' : ''} onClick={() => { setPage('updates'); setCollectionId(null); setSelectedId(null); setReaderId(null); setQuery(''); setTaskTag(''); setTopicId(null); setAgent('all'); }}><RefreshIcon/>Updates <span>{snapshot.packages.filter(pack => updateInstallations(pack, 'all', 'available').length > 0).length}</span></button>
      </nav>
      <section className="agent-scope" aria-label="Agent scope"><h2>Agents</h2><ToggleGroup className="agent-switch" aria-label="Filter libraries by agent" value={[agent === 'all' && shownAgents.length === 1 ? shownAgents[0] : agent]} disabled={projectBusy || Boolean(actionBusy)} onValueChange={values => { if (values[0]) { returnFocus.current = `[data-agent-scope="${values[0]}"]`; openAgentLibrary(values[0] as 'all' | AgentId, topic?.id); if (!topicId) setTopicId(null); } }}>{shownAgents.length > 1 && <Toggle data-agent-scope="all" value="all">All</Toggle>}{snapshot.agents.map(item => <Toggle key={item.id} data-agent-scope={item.id} value={item.id}>{item.id === 'claude' ? 'Claude' : item.name}</Toggle>)}</ToggleGroup></section>
      <section className="side-section projects"><div className="side-heading"><span>Projects</span><Button variant="ghost" className="plain-icon" disabled={projectBusy || Boolean(actionBusy)} onClick={() => void chooseProject()} aria-label="Choose project"><PlusIcon size={15}/></Button></div>
        <button aria-current={!snapshot.selectedProjectId ? 'true' : undefined} disabled={projectBusy || Boolean(actionBusy)} className={!snapshot.selectedProjectId ? 'project active' : 'project'} onClick={() => void scan(null)}><FolderIcon size={15}/>Personal</button>
        {snapshot.projects.map(project => <button aria-current={project.id === snapshot.selectedProjectId ? 'true' : undefined} disabled={projectBusy || Boolean(actionBusy)} key={project.id} className={project.id === snapshot.selectedProjectId ? 'project active' : 'project'} onClick={() => void scan(project.id)} title={project.path}><FolderIcon size={15}/><span className="project-name">{project.name}</span></button>)}
      </section>
      <div className="sidebar-navigation"><AgentLibraryTree packages={snapshot.packages} active={page === 'library' && !collectionId} agent={agent} topic={topic?.id} libraryId={readerId} disabled={(projectBusy && !snapshot.cached) || Boolean(actionBusy)} onSelect={openAgentLibrary}/></div>
      <section className="side-section collections"><div className="side-heading"><span>Collections</span><Button variant="ghost" ref={collectionTrigger} className="plain-icon" onClick={() => { setError(null); setDrawer('collection'); }} aria-label="Create collection"><PlusIcon size={15}/></Button></div>
        {snapshot.collections.map(collection => <button key={collection.id} aria-current={collection.id === collectionId ? 'page' : undefined} className={collection.id === collectionId ? 'collection active' : 'collection'} onClick={() => { setCollectionId(collection.id); setAgent('all'); setReaderId(null); setSelectedId(null); setTopicId(null); setQuery(''); setTaskTag(''); setPage('library'); }}>{collection.name}<span>{snapshot.packages.filter(pack => pack.collectionIds.includes(collection.id)).length}</span></button>)}
      </section>
      <section className="sidebar-footer" aria-label="Agent updates">
        <div className="agent-statuses" aria-label="Agent versions">{snapshot.agents.map(status => <div className="agent-status-item" key={status.id}>
          <AgentStatusLine status={status} action={status.updateJob?.status !== 'running' && status.update?.available && status.update.latestVersion && (
            <Button className="agent-update" title={status.update.needsRepair ? 'Repair CLI' : `Update to ${status.update.latestVersion}`} variant="outline" size="xs" aria-busy={actionBusy === `agent:${status.id}`}
              aria-label={`Review ${status.name} ${status.update.needsRepair ? 'repair' : 'update'}, version ${status.update.latestVersion}`}
              disabled={cliUpdating || libraryBusy || Boolean(actionBusy) || reviewBusy || automaticBusy || Boolean(policyBusy) || agentChecking}
              onClick={() => void openAgentUpdate(status.id)}>
              {status.update.needsRepair ? 'Repair' : 'Update'}
            </Button>
          )}/>
          {status.updateJob?.status === 'running' && <div className="agent-update-progress" role="status"><BusyIndicator/>Updating…</div>}
          {status.updateJob?.status === 'failed' && <ErrorDisclosure error={status.updateJob.message || 'Refresh and review the installed version before trying again.'} title="Update failed" className="agent-update-failure"/>}
        {status.update?.disabledReason && !status.update.available && (/timeout|timed out|fetch failed|network|aborted/i.test(status.update.disabledReason) ? <AgentCheckFailure reason={status.update.disabledReason} busy={agentChecking} onRetry={() => void checkAgentUpdates(true)}/> : <p className="agent-check-note">{status.update.disabledReason}</p>)}
      </div>)}{agentChecking && <p className="agent-check-note" role="status"><BusyIndicator/>Checking CLI versions…</p>}{agentCheckError && !agentChecking && <AgentCheckFailure reason={agentCheckError} busy={agentChecking} onRetry={() => void checkAgentUpdates(true)}/>}</div>
<Button ref={settingsTrigger} className="sidebar-settings" variant="ghost" onClick={() => { setSelectedId(null); setSettingsOpen(true); }}><SettingsIcon/><span>Settings</span></Button></section>
    </ResizableSidebar>
    <div className="workspace-frame">
      <header className="topbar workspace-topbar" aria-busy={projectBusy || updatesBusy || Boolean(actionBusy) || automaticBusy || Boolean(policyBusy)}>
        {showWorkspaceBack && <Button className="workspace-back" variant="outline" size="xs" aria-label={readerPackage ? `Back to ${libraryTitle}` : 'Back to all libraries'} onClick={readerPackage ? closeReader : openLibrary}><ArrowIcon size={14}/>Back</Button>}
        <div className="topbar-main">
        <div className="workspace-heading"><h1 id="workspace-title" ref={heading} tabIndex={-1} title={readerPackage ? packageName(readerPackage) : libraryTitle}>{readerPackage ? packageName(readerPackage) : page === 'discover' ? 'Discover' : libraryTitle}</h1><p>{libraryBusy && !snapshot.packages.length ? <><BusyIndicator/>Reading…</> : readerPackage ? <><span>{count(new Set(skillFiles(readerPackage).filter(item => skillInView(item, topic?.id, taskTag, agent)).map(item => item.name)).size, 'skill')}</span><AgentTags agents={skillFiles(readerPackage).filter(item => skillInView(item, topic?.id, taskTag, agent)).map(item => item.agent)}/></> : page === 'discover' ? selectedProject?.name || 'Personal' : <><span>{page === 'updates' ? updateContext : count(packages.length, page === 'library' ? 'library' : 'package', page === 'library' ? 'libraries' : 'packages')}</span>{agent !== 'all' && <AgentTags agents={[agent]}/>}</>}</p></div>
        {page !== 'discover' && <label className="search topbar-search"><SearchIcon/><span className="sr-only">{readerPackage ? 'Search this library' : 'Search packages, skills and sources'}</span><Input ref={searchInput} value={readerPackage ? readerQuery : query} onChange={event => readerPackage ? setReaderQuery(event.target.value) : page === 'library' ? searchLibrary(event.target.value) : setQuery(event.target.value)} placeholder={readerPackage ? "Search this library…" : "Search skills…"}/>{(readerPackage ? readerQuery : query) ? <Button variant="ghost" className="plain-icon" onClick={() => { if (readerPackage) setReaderQuery(''); else if (page === 'library') searchLibrary(''); else setQuery(''); searchInput.current?.focus(); }} aria-label="Clear search"><CloseIcon size={15}/></Button> : shortcut?.active ? <kbd title="Quick search from any app">{shortcutLabels[shortcut.preference]}</kbd> : shortcut && shortcut.preference !== 'off' ?
          <Button className="shortcut-conflict" variant="ghost" aria-label="Quick search unavailable. Open Settings" title="Quick search unavailable. Open Settings" onClick={() => setSettingsOpen(true)}>
            <WarningIcon size={14}/><kbd>{shortcutLabels[shortcut.preference]}</kbd>
          </Button> : <kbd title="Search all libraries">⌘K</kbd>}</label>}
        <div className="top-actions">
          {readerPackage && librarySource(readerPackage) && <a className={buttonVariants({ variant: 'outline', className: 'library-source-action' })} href={librarySource(readerPackage)} target="_blank" rel="noreferrer" aria-label={`Open GitHub source for ${packageName(readerPackage)}`}>GitHub<ArrowUpRightIcon size={15}/></a>}{readerPackage && <Button variant="outline" aria-label="Manage library" onClick={event => { setError(null); selectedTrigger.current = event.currentTarget; setSelectedId(readerPackage.id); }}><PanelIcon/>Details</Button>}{!readerPackage && <Button ref={addTrigger} variant={page === 'updates' ? 'outline' : 'default'} disabled={cliUpdating || libraryBusy || Boolean(actionBusy) || automaticBusy || Boolean(policyBusy)} onClick={() => { setCatalogSkill(null); setError(null); setDrawer('install'); }}><PlusIcon/>Add source</Button>}
          {page === 'updates' && <Button className="header-update" aria-busy={updatesBusy} disabled={updatesBusy || libraryBusy || Boolean(actionBusy)} onClick={() => void checkUpdates()}>
            {updatesBusy ? <BusyIndicator/> : <RefreshIcon/>}Check updates
          </Button>}
        </div>
        </div>
      </header>
      <section className={`workspace${page === 'library' ? ' library-workspace' : page === 'updates' ? ' updates-workspace' : ''}`} id="top" tabIndex={-1} aria-label={page === 'discover' ? 'Discover' : libraryTitle}>
      <div hidden={page !== 'discover'}><Discover packages={snapshot.packages} disabled={libraryBusy || Boolean(actionBusy) || automaticBusy || Boolean(policyBusy)} onInstall={(skill, event) => { reviewTrigger.current = event.currentTarget; setCatalogSkill(skill); setError(null); setDrawer('install'); }} onInspect={(pack, event) => { setQuery(''); setTaskTag(''); setCollectionId(null); setTopicId('all'); setAgent('all'); setPage(organizationOf(pack).kind === 'skills' ? 'library' : 'integrations'); selectedTrigger.current = event.currentTarget; setSelectedId(pack.id); }}/></div>
      {page !== 'discover' && <>
      {page === 'library' && !readerPackage && <div className="filters"><label className="task-filter"><span className="sr-only">Filter by task</span><Choice label="Filter by task" value={taskTag} onChange={setTaskTag} options={[{ value: '', label: 'All tasks' }, ...taskOptions, ...(taskTag && !taskOptions.some(item => item.value === taskTag) ? [{ value: taskTag, label: `${taskTag} (0)` }] : [])]}/></label><OrganizationControl status={snapshot.descriptions} onSaved={refreshLibrary}/>{taskTag && <Button variant="outline" onClick={() => setTaskTag('')}>Clear filter</Button>}</div>}
      {(error || scanError) && !review && !drawer && !selected && !settingsOpen && <ErrorDisclosure error={error || scanError!} title="Library needs attention." onDismiss={() => { setError(null); setScanError(null); }}/>}
      {snapshot.recovery?.length ? <details className="operation-recovery">
        <summary>{snapshot.recovery.some(item => item.status === 'needs-review') ? 'Interrupted skill changes need review' : 'Interrupted skill changes recovered'}<ChevronIcon size={15}/></summary>
        <ul>{snapshot.recovery.map(item => <li key={item.id}><span title={item.name}>{item.name}</span>{item.status === 'restored' ? <span>Previous files restored</span> : <Button size="sm" variant="outline" onClick={() => void window.relay.showRecovery?.(item.id).catch(error => setError(message(error, 'Could not show the recovery record.')))}>Show backup folder</Button>}</li>)}</ul>
      </details> : null}
      {accountStatus && <AccountInventoryStatus inventory={accountStatus} busy={projectBusy || updatesBusy || Boolean(actionBusy) || automaticBusy || Boolean(policyBusy)} onRetry={() => void scan()}/> }
      {snapshot.warnings.some(warning => /could not read|permission denied|unreadable/i.test(warning)) && <LibraryWarnings warnings={snapshot.warnings.filter(warning => /could not read|permission denied|unreadable/i.test(warning))} packages={snapshot.packages} onInspect={(pack, event) => { setPage('library'); setQuery(''); setTaskTag(''); setCollectionId(null); setTopicId('all'); setAgent('all'); setReaderId(pack.id); selectedTrigger.current = event.currentTarget; setSelectedId(pack.id); }} busy={projectBusy || updatesBusy || Boolean(actionBusy) || automaticBusy || Boolean(policyBusy)} onRetry={() => void scan()}/>}
      {page === 'integrations' && snapshot.marketplaces && <MarketplaceList marketplaces={snapshot.marketplaces} unavailable={snapshot.warnings.some(warning => warning.includes('marketplace inventory unavailable'))}/>}
      {overview && packages.length > 0 && <div className="library-topics"><TopicFolders agent={agent} packages={snapshot.packages.filter(pack => organizationOf(pack).kind === 'skills')} disabled={(projectBusy && !snapshot.cached) || Boolean(actionBusy)} onOpen={id => { setTopicId(id); setTaskTag(''); setQuery(''); setReaderId(null); setSelectedId(null); }}/></div>}
      {overview && packages.length > 0 ? null : page === 'library' && packages.length ? <LibraryBrowser key={readerLaunch?.sequence || 0} initialSkill={readerLaunch && readerLaunch.packageId === readerId ? readerLaunch.skill : undefined} packages={packages} selectedId={readerId} query={query} readerQuery={readerQuery} topic={topicId && topicId !== 'all' ? topicId : undefined} tag={taskTag} agent={agent} disabled={(projectBusy && !snapshot.cached) || Boolean(actionBusy) || collectionBusy || automaticBusy || Boolean(policyBusy)} onSelect={id => { setReaderId(id); setSelectedId(null); }} onManage={(pack, event) => { setError(null); selectedTrigger.current = event.currentTarget; setSelectedId(pack.id); }}/> : page === 'updates' ? <UpdatesList packages={packages} projectName={selectedProject?.name} recent={snapshot.recentChanges} onUndo={id => void undo(id)} check={snapshot.skillUpdateCheck} checking={updatesBusy} agent={agent} disabled={libraryBusy || updatesBusy || Boolean(actionBusy) || automaticBusy || Boolean(policyBusy) || undoBusy || reviewBusy} actionBusy={actionBusy} onUpdate={item => void openAction(item, 'update')} onInspect={(pack, event) => { setError(null); selectedTrigger.current = event.currentTarget; setSelectedId(pack.id); }}/> : page === 'integrations' && packages.length ? <IntegrationList packages={packages} disabled={libraryBusy || Boolean(actionBusy)} onInspect={(pack, event) => { setError(null); selectedTrigger.current = event.currentTarget; setSelectedId(pack.id); }}/> : (
      <section className="package-shelf" aria-label="Skill libraries" aria-busy={projectBusy}>{projectBusy && !snapshot.packages.length ? <LibrarySkeleton/> : snapshot.cached && !snapshot.packages.length ? null : <Empty integrationsEmpty={page === 'integrations' && !query.trim() && agent === 'all'} noChanges={unfilteredUpdates} emptyCollection={page === 'library' && Boolean(collectionId) && !query.trim() && agent === 'all' && !snapshot.packages.some(pack => pack.collectionIds.includes(collectionId!))} libraryEmpty={!libraryBusy && !snapshot.packages.length && !query.trim() && !collectionId && agent === 'all'} partial={snapshot.warnings.some(warning => /unavailable|failed|incomplete|could not/i.test(warning))} onAdd={() => { setCatalogSkill(null); setError(null); setDrawer('install'); }} onRetry={() => void scan()} busy={libraryBusy} onClear={() => { returnFocus.current = '.topbar .search input'; if (unfilteredUpdates) setPage('library'); else { setQuery(''); setTaskTag(''); setCollectionId(null); setTopicId(null); setReaderId(null); setAgent('all'); } }} />}</section>
      )}
      </>}
    </section>
      <footer className="scan-foot" title={snapshot.scannedAt ? `Last library scan: ${new Date(snapshot.scannedAt).toLocaleString()}` : undefined}>
        {projectBusy ? <LibraryLoadFeedback phase={scanPhase} compact/> : <div className="scan-status" role="status">
          {updatesBusy || actionBusy || automaticBusy || policyBusy ? <><BusyIndicator/>{automaticBusy ? 'Updating…' : policyBusy ? 'Saving update setting…' : actionBusy ? 'Preparing review…' : 'Checking updates…'}</>
            : snapshot.cached ? <><span>{snapshot.warnings.some(w => w.includes('Library refresh failed')) ? 'Refresh failed' : 'Library not verified'}</span><Button size="sm" variant="ghost" onClick={() => void scan()}>Try again</Button></>
            : <><span className="scan-dot"/><ScanTime scannedAt={snapshot.scannedAt}/></>}
        </div>}
      </footer>
    </div>
    <Dialog open={onboardingOpen} onOpenChange={open => { if (!open) dismissOnboarding(); }}>
      <DialogContent className="small-dialog settings-dialog onboarding-dialog" showCloseButton={false} finalFocus={() => settingsTrigger.current}>
        <div className="onboarding-art" aria-hidden="true"><img src={installerFolders} alt="" width="704" height="190"/></div>
        <DialogHeader><DialogTitle>Set up Relay</DialogTitle></DialogHeader>
        <DialogDescription>{installerLaunch ? installerSetupHint : 'You can connect agents later in Settings.'}</DialogDescription>
        {onboardingOpen && <AgentSetup disabled={cliUpdating} onInstallerStatus={setInstallerLaunch}/>}
        <div className="onboarding-actions"><DialogClose render={<Button/>}>Open library</DialogClose></div>
      </DialogContent>
    </Dialog>
    <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}><DialogContent className="small-dialog settings-dialog" showCloseButton={false} finalFocus={() => settingsTrigger.current}><DialogHeader><DialogTitle>Settings</DialogTitle><DialogClose render={<Button className="plain-icon" variant="ghost" aria-label="Close settings"/>}><CloseIcon size={18}/></DialogClose></DialogHeader><DialogDescription className="sr-only">Manage update preferences, skill organization and public source lookup.</DialogDescription>{error && <ErrorDisclosure error={error} title="Setting could not be saved." onDismiss={() => setError(null)}/>}<section className="visible-agents-setting" aria-labelledby="visible-agents-title"><h2 id="visible-agents-title">Visible agents</h2><div className="visible-agent-options">{inventory!.agents.map(item => <label key={item.id}><span>{item.name}</span><Checkbox aria-label={`Show ${item.name}`} checked={shownAgents.includes(item.id)} disabled={shownAgents.length === 1 && shownAgents.includes(item.id)} onCheckedChange={checked => { setShownAgents(current => checked ? [...current, item.id] : current.filter(id => id !== item.id)); if (!checked && agent === item.id) { setAgent('all'); setReaderId(null); setSelectedId(null); } }}/></label>)}</div></section>
      {shortcut && <section className="source-lookup-settings shortcut-setting" aria-labelledby="quick-search-title">
        <div><h2 id="quick-search-title">Quick search</h2>
          {shortcutError && (shortcut.active || shortcut.preference === 'off') && <p role="alert">{shortcutError}</p>}
          {!shortcut.active && shortcut.preference !== 'off' ?
            <><p role="status">{shortcutLabels[shortcut.preference]} is unavailable.</p>
              <Button variant="outline" size="sm" disabled={shortcutBusy} onClick={() => void switchShortcut(shortcut.preference)}>Retry</Button></> :
            <p>{shortcut.preference === 'Alt+R' ? 'Search from any app. Replaces ® while Relay runs.' : 'Search from any app while Relay runs.'}</p>}
        </div>
        <Choice label="Quick search" value={shortcut.preference} busy={shortcutBusy}
          options={Object.entries(shortcutLabels).map(([value, label]) => ({ value, label }))}
          onChange={value => void switchShortcut(value as SearchShortcut)}/>
      </section>}
      {supportsAgentSetup && settingsOpen && <section className="agent-setup-setting" aria-labelledby="agent-setup-title"><h2 id="agent-setup-title">Agent setup</h2><AgentSetup disabled={cliUpdating}/></section>}<section className="organization-setting"><h2>Skill organization</h2><OrganizationControl status={snapshot.descriptions} onSaved={refreshLibrary}/></section>
      {snapshot.automaticUpdates && <AutomaticUpdates policy={snapshot.automaticUpdates} packages={snapshot.packages} pending={Boolean(policyBusy)} running={automaticBusy} disabled={libraryBusy || updatesBusy || undoBusy || Boolean(actionBusy)} onChange={mode => void configureUpdates(mode)} onRun={() => void runAutomaticUpdates()} onUndo={operationId => void undo(operationId)}/>}
      <section className="source-lookup-settings" aria-labelledby="source-lookup-title" aria-busy={sourceLookupBusy}><div><h2 id="source-lookup-title">Public source lookup</h2><p id="source-lookup-help">When on, skill names are sent to skills.sh and GitHub to find matching public sources.</p></div><Choice label="Public source lookup" value={snapshot.publicSourceLookup ? 'on' : 'off'} busy={sourceLookupBusy} disabled={libraryBusy || updatesBusy || automaticBusy || Boolean(policyBusy) || Boolean(actionBusy)} options={[{ value: 'off', label: 'Off' }, { value: 'on', label: 'On' }]} onChange={value => void configureSourceLookup(value === 'on')}/></section>
    </DialogContent></Dialog>
    <Inspector pack={selected} searchQuery={selected && matchingSkills(selected, query).length ? query : ''} error={!review && !drawer ? error || scanError : null} triggerRef={selectedTrigger} project={selectedProject?.name || 'Personal'} hasProject={Boolean(selectedProject)} collections={snapshot.collections} actionBusy={actionBusy} disabled={cliUpdating || libraryBusy || Boolean(actionBusy) || automaticBusy || Boolean(policyBusy)} collectionBusy={collectionBusy} updatePolicy={snapshot.automaticUpdates} policyBusy={policyBusy} onUpdatePolicy={(mode, installationId) => void configureUpdates(mode, installationId)} onClose={() => setSelectedId(null)} onAssign={async collection => { if (collectionBusy || !selected) return; setCollectionBusy(true); try { setSnapshot(await window.relay.assignCollection(selected.id, collection)); } catch (reason) { setError(message(reason, 'Unable to assign the collection.')); } finally { setCollectionBusy(false); } }} onAction={openAction}/>
    <InstallDrawer agents={shownAgents} preferredAgent={agent !== 'all' && shownAgents.includes(agent) ? agent : shownAgents[0]} catalogSkill={catalogSkill} open={drawer === 'install'} triggerRef={catalogSkill ? reviewTrigger : addTrigger} projects={snapshot.projects} selectedProjectId={snapshot.selectedProjectId} onClose={() => { setDrawer(null); setError(null); }} onPlan={(plan, selectedItems) => { if (!catalogSkill) reviewTrigger.current = addTrigger.current; setReviewItems(selectedItems); setError(null); setReview(plan); setDrawer(null); }} onError={setError}/>
    <CollectionDialog open={drawer === 'collection'} triggerRef={collectionTrigger} error={error} onClose={() => { setDrawer(null); setError(null); }} onCreate={async name => { try { setSnapshot(await window.relay.createCollection(name)); setDrawer(null); } catch (reason) { setError(message(reason, 'Unable to create the collection.')); } }} />
    <ReviewDialog plan={review && cliUpdating ? { ...review, canApply: false } : review} initialItemIds={reviewItems} error={error} pendingAction={reviewPendingAction} onClose={() => void closeReview()} onApply={applyReview} onReviewPlugin={cliUpdating ? undefined : reviewPlugin} finalFocus={() => [reviewTrigger.current, document.querySelector<HTMLElement>('.inspector:not([inert]) .icon-button'), heading.current, addTrigger.current, searchInput.current].find(element => element?.isConnected && !element.matches(':disabled, [aria-disabled="true"]') && !element.closest('[hidden], [inert]')) || false}/>
    {notice && <div className="notice-toast" role={notice.failed ? 'alert' : 'status'} aria-busy={undoBusy}><span>{notice.text}{notice.target && <small>{notice.target}</small>}</span>{notice.undoId && <Button variant="ghost" disabled={undoBusy} onClick={() => void undo()}>{undoBusy && <BusyIndicator/>}{undoBusy ? 'Undoing…' : 'Undo'}</Button>}<Button variant="ghost" disabled={undoBusy} aria-label="Dismiss notification" onClick={() => {
      const target = reviewTrigger.current;
      setNotice(null);
      if (target?.isConnected && !target.matches(':disabled, [aria-disabled="true"]') && !target.closest('[inert], [hidden]')) target.focus({ preventScroll: true });
      else heading.current?.focus({ preventScroll: true });
    }}><CloseIcon size={14}/></Button></div>}
  </main>;
}

function AgentCheckFailure({ reason, busy, onRetry }: { reason: string; busy: boolean; onRetry: () => void }) {
  return <div className="agent-check-failure"><p className="agent-check-note" role="status">Could not check updates.</p><Button variant="ghost" className="retry-check" disabled={busy} onClick={onRetry}>Retry check</Button><details><summary>Details<ChevronIcon size={14}/></summary><p>{reason}</p></details></div>;
}

function LibraryWarnings({ warnings, packages, busy, onRetry, onInspect }: { warnings: string[]; packages: PackageRecord[]; busy: boolean; onRetry: () => void; onInspect: (pack: PackageRecord, event: MouseEvent<HTMLButtonElement>) => void }) {
  if (!warnings.length) return null;
  return <div className="scan-issue"><details><summary>{warnings[0]}<ChevronIcon size={14}/></summary>{warnings.slice(1).map((warning, index) => <p key={index}>{warning}</p>)}</details><Button variant="ghost" className="retry-check" disabled={busy} onClick={onRetry}>Refresh</Button></div>;
}

function confirmedTime(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'long' }).format(new Date(value));
}

function AccountInventoryStatus({ inventory, busy, onRetry }: { inventory: NonNullable<Snapshot['codexAccountInventory']>; busy: boolean; onRetry: () => void }) {
  return <div className="account-inventory-status" role="status"><span>{inventory.status === 'stale' ? 'Codex account inventory is out of date.' : 'Codex account plugins unavailable.'}</span><Button variant="ghost" className="retry-check" disabled={busy} onClick={onRetry}>Refresh</Button></div>;
}

function MarketplaceList({ marketplaces, unavailable }: { marketplaces: NativeMarketplace[]; unavailable: boolean }) {
  const stale = marketplaces.some(market => market.staleAt);
  return <details className="marketplace-list">
    <summary><span>Marketplaces</span><span>{stale ? `${marketplaces.length} including last known` : unavailable ? marketplaces.length ? `${marketplaces.length} confirmed` : 'Unavailable' : marketplaces.length}</span><ChevronIcon size={14}/></summary>
    <div className="marketplace-body">
      {unavailable && <p>Some native marketplace lists could not be read. Refresh the library to try again.</p>}
      {marketplaces.length ? <ul>{marketplaces.map(market => <li key={market.id}>
        <div className="marketplace-heading"><b>{market.name}</b><span>{market.agent === 'codex' ? 'Codex' : 'Claude Code'}</span><span>{market.installedPluginCount === null ? 'Plugin count unavailable' : `${count(market.installedPluginCount, 'installed plugin')}${market.staleAt ? ' (last known)' : ''}`}</span></div>
        {market.staleAt && <p>Last confirmed <time dateTime={market.staleAt}>{confirmedTime(market.staleAt)}</time>. Refresh to confirm this marketplace.</p>}

      </li>)}</ul> : !unavailable && <p>No native marketplaces registered.</p>}
    </div>
  </details>;
}

const updateModeOptions = [{ value: 'off', label: 'Off' }, { value: 'check', label: 'Check daily' }, { value: 'auto', label: 'Update daily' }];
const updateModeLabel = (mode: AutomaticUpdatesPolicy['mode']) => mode === 'off' ? 'Off' : mode === 'check' ? 'Check daily' : 'Update daily';
const updateResultLabel = { blocked: 'Needs attention', error: 'Could not check', current: 'Up to date', available: 'Update available', updated: 'Updated' };

function AutomaticUpdates({ policy, packages, pending, running, disabled, onChange, onRun, onUndo }: { policy: AutomaticUpdatesPolicy; packages: PackageRecord[]; pending: boolean; running: boolean; disabled: boolean; onChange: (mode: AutomaticUpdatesPolicy['mode']) => void; onRun: () => void; onUndo: (operationId: string) => void }) {
  const enabled = policy.mode !== 'off' || Object.values(policy.overrides).some(mode => mode !== 'off');

  const owners = new Map(packages.flatMap(pack => pack.installations.map(item => [item.id, item] as const)));
  return <section className="automatic-updates" aria-labelledby="automatic-updates-title" aria-busy={pending || running}>
    <div className="update-policy-header"><h2 id="automatic-updates-title">Automatic updates</h2><div className="update-policy-controls"><label className="mode-select"><span className="sr-only">Global default</span><Choice label="Global automatic updates" value={policy.mode} options={updateModeOptions} busy={pending} disabled={disabled || running} onChange={value => onChange(value as AutomaticUpdatesPolicy['mode'])}/></label><Button variant="outline" disabled={disabled || pending || running || !enabled} onClick={onRun}>{running && <BusyIndicator/>}{running ? 'Running…' : 'Run now'}</Button></div></div>
    {pending && <p className="pending-note" role="status"><BusyIndicator/>Saving update setting…</p>}
    {policy.lastRun && <details className="update-run"><summary><span>Last run {new Date(policy.lastRun.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span><span>{count(policy.lastRun.results.length, 'result')}</span><ChevronIcon size={14}/></summary><ul>{policy.lastRun.results.map(result => {
        const owner = owners.get(result.installationId);
        const target = owner && `${owner.agent === 'codex' ? 'Codex' : 'Claude Code'} / ${installationScope(owner)}`;
        return <li key={result.installationId}>
          <div><b>{result.name}</b>{target && <span className="installation-scope">{target}</span>}
            <span className={`update-result ${result.status}`}>{updateResultLabel[result.status]}</span>{result.message && <p>{result.message}</p>}
          </div>
          {result.undoId && target && <Button variant="outline" aria-label={`Undo update of ${result.name} in ${target}`} disabled={disabled || pending || running} onClick={() => onUndo(result.undoId!)}>Undo update</Button>}
        </li>;
      })}</ul></details>}
  </section>;
}

function Inspector({ pack, triggerRef, ...props }: Omit<Parameters<typeof InspectorBody>[0], 'pack'> & { pack: PackageRecord | null; triggerRef: RefObject<HTMLElement | null> }) {
  const retainedPack = useRef(pack);
  const inspectorOpen = useRef(Boolean(pack));
  inspectorOpen.current = Boolean(pack);
  const popup = useRef<HTMLDivElement | null>(null);
  const [modal, setModal] = useState(() => window.matchMedia('(max-width: 980px)').matches);
  if (pack) retainedPack.current = pack;
  useEffect(() => {
    const media = window.matchMedia('(max-width: 980px)');
    const update = () => setModal(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => { if (pack && popup.current) popup.current.scrollTop = 0; }, [pack?.id]);
  useEffect(() => { if (props.error) popup.current?.querySelector('[role="alert"]')?.scrollIntoView({ block: 'nearest', behavior: 'instant' }); }, [props.error]);
  const payload = pack || retainedPack.current;
  return <Dialog open={Boolean(pack)} modal={modal} disablePointerDismissal={!modal} onOpenChange={open => { if (!open) props.onClose(); }} onOpenChangeComplete={open => { if (!open && !inspectorOpen.current) retainedPack.current = null; }}><DialogContent ref={popup} inert={!pack || undefined} className="inspector" showCloseButton={false} showOverlay={modal} overlayClassName="inspector-backdrop" finalFocus={() => triggerRef.current?.isConnected && !triggerRef.current.closest('[hidden], [inert]') && !triggerRef.current.hasAttribute('disabled') ? triggerRef.current : false}>{payload && <InspectorBody key={payload.id} pack={payload} {...props}/>}</DialogContent></Dialog>;
}

function InspectorBody({ pack, searchQuery = '', error, project, hasProject, collections, actionBusy, disabled, collectionBusy, updatePolicy, policyBusy, onUpdatePolicy, onAssign, onAction }: { searchQuery?: string; error?: string | null; actionBusy: string | null; disabled: boolean; collectionBusy: boolean; updatePolicy?: AutomaticUpdatesPolicy; policyBusy: string | null; onUpdatePolicy: (mode: ConfigureUpdatesRequest['mode'], installationId: string) => void; pack: PackageRecord; project: string; hasProject: boolean; collections: Snapshot['collections']; onClose: () => void; onAssign: (id: string | null) => void; onAction: (item: Installation, action: 'update' | 'remove' | 'mode' | 'adopt', mode?: SkillMode, settingScope?: 'user' | 'project-local', sourceUrl?: string) => void }) {
  const organization = organizationOf(pack);
  const owners = agentAvailability(pack.installations).owners;
  const summary = organization.summary && !['Agent tools without bundled skills.', 'Package contents are not available locally.', 'Codex plugin', 'Claude Code plugin'].includes(organization.summary) ? organization.summary : '';
  return <div className="inspector-body">
    <header><DialogClose render={<Button variant="ghost" className="icon-button" aria-label="Close package inspector"/>}><CloseIcon size={18}/></DialogClose></header>
    <div className="inspector-intro"><DialogTitle id="inspector-title" title={pack.name}>{packageName(pack)}</DialogTitle><DialogDescription className={summary ? 'description-preview' : 'sr-only'}>{summary || `Manage ${packageName(pack)}`}</DialogDescription></div>
    {error && <ErrorDisclosure error={error} title="Change could not be prepared." className="inline-error"/>}
    <section className="inspector-section"><h3>Installed for</h3>{(['codex', 'claude'] as const).map(agent => {
      const rows = owners.filter(item => item.agent === agent);
      if (!rows.length) return null;
      return <details className="agent-block" key={agent} open={owners.length === rows.length || rows.some(needsUpdateSource)}><summary><TerminalIcon size={17}/><b>{agent === 'codex' ? 'Codex' : 'Claude Code'}</b><span className="installed-count">{rows.length}</span><ChevronIcon size={15}/></summary><div className="agent-installations">{rows.map(item => <InstallationRow key={item.id} item={item} projectName={hasProject ? project : undefined} pending={actionBusy === item.id} disabled={disabled} updatePolicy={updatePolicy} policyPending={policyBusy === item.id} onUpdatePolicy={mode => onUpdatePolicy(mode, item.id)} onAction={onAction}/>)}</div></details>;
    })}</section>
    <details className="inspector-section inspector-details"><summary>Details<ChevronIcon size={15}/></summary><div>
      <dl className="package-facts"><dt>Source</dt><dd>{pack.source?.startsWith('https://github.com/') ? <a href={pack.source} target="_blank" rel="noreferrer" className="source-link">{sourceLabel(pack.source)}<ArrowIcon size={14}/></a> : pack.grouping === 'managed' ? 'Included with Codex' : pack.grouping === 'plugin' ? 'Native plugin' : 'Source not identified'}</dd></dl>
      {pack.sourceCandidates?.map(repository => <a key={repository} href={repository} target="_blank" rel="noreferrer" className="source-link">{sourceLabel(repository)}<ArrowIcon size={14}/></a>)}
      {owners.map(item => <div className="installation-facts" key={item.id}><b>{item.agent === 'codex' ? 'Codex' : 'Claude Code'}{owners.length > 1 ? ` — ${item.name}` : ''}</b><span>{installationScope(item, hasProject ? project : undefined)}</span>{item.pluginId && <CopyValue value={item.pluginId} label="plugin identity"/>}{item.source?.revision && <CopyValue value={item.source.revision} label="revision" display={item.source.revision.slice(0, 7)}/>}<CopyValue value={item.path} label="installation path"/>{item.readOnlyReason && <p>{item.readOnlyReason}</p>}{item.staleAt && <p>Last confirmed {confirmedTime(item.staleAt)}. Refresh before making changes.</p>}</div>)}
      <label className="collection-choice"><span>Collection</span><Choice disabled={disabled || collectionBusy} label="Collection" value={pack.collectionIds[0] || ''} onChange={value => onAssign(value || null)} options={[{ value: '', label: 'No collection' }, ...collections.map(item => ({ value: item.id, label: item.name }))]}/></label>
    </div></details>
  </div>;
}
function canRemoveInstallation(item: Installation) {
  if (item.pluginOrigin === 'account') return item.agent === 'codex' && item.scope === 'plugin' && Boolean(item.pluginId && item.remotePluginId);
  return (!item.readOnlyReason && item.scope !== 'plugin' && item.scope !== 'managed') || (item.agent === 'codex' && item.scope === 'plugin' && Boolean(item.pluginId));
}
function InstallationRow({ item, projectName, pending, disabled, updatePolicy, policyPending, onUpdatePolicy, onAction }: { pending: boolean; disabled: boolean; updatePolicy?: AutomaticUpdatesPolicy; policyPending: boolean; onUpdatePolicy: (mode: ConfigureUpdatesRequest['mode']) => void; item: Installation; projectName?: string; onAction: (item: Installation, action: 'update' | 'remove' | 'mode' | 'adopt', mode?: SkillMode, settingScope?: 'user' | 'project-local', sourceUrl?: string) => void }) {
  disabled = disabled || Boolean(item.staleAt);
  const hasProject = Boolean(projectName);
  const scope = installationScope(item, projectName);
  const owner = item.agent === 'codex' ? 'Codex' : 'Claude Code';
  const identity = `${item.name} in ${owner}, ${scope}`;
  const nativePluginMode = item.agent === 'claude' && item.scope === 'plugin' && ['user', 'project', 'local'].includes(item.pluginScope || '');
  const canMode = item.pluginOrigin !== 'account' && (!item.readOnlyReason || nativePluginMode) && item.scope !== 'managed';
  const canReviewUpdate = !updateUnavailableReason(item);
  const currentMode = item.staleAt ? null : installationMode(item);
  const options = item.agent === 'codex' || nativePluginMode ? [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }] : [{ value: 'on', label: 'On' }, { value: 'name-only', label: 'Name only' }, { value: 'user-invocable-only', label: 'Manual only' }, { value: 'off', label: 'Off' }];
  const needsProject = nativePluginMode && item.pluginScope !== 'user' && !hasProject;
  const localSetting = item.agent === 'claude' && hasProject;
  return <div className="installation-control" role="group" aria-label={identity} aria-busy={pending}>
    <div className="installation-heading">
      <b title={item.name}>{item.name}</b>
      <span className="installation-scope">{scope}</span>
    </div>
    <div className="installation-options">
      {canMode ? <label className="mode-select">
        <span>{localSetting ? 'Project mode' : 'Availability'}</span>
        <Choice label={`Availability for ${identity}`} value={currentMode || 'unknown'} disabled={disabled || needsProject || currentMode === null}
          options={currentMode === null ? [{ value: 'unknown', label: 'Unknown', disabled: true }, ...options] : options}
          onChange={value => onAction(item, 'mode', value as SkillMode, localSetting ? 'project-local' : 'user')}/>
      </label> : <span className="installation-state">{currentMode === null ? 'Unknown' : item.enabled ? 'Enabled' : 'Off'}</span>}
      {item.source && canReviewUpdate && updatePolicy && <label className="mode-select">
        <span>Auto-update</span>
        <Choice label={`Automatic updates for ${identity}`} value={updatePolicy.overrides[item.id] || 'inherit'} disabled={disabled || policyPending}
          onChange={value => onUpdatePolicy(value as ConfigureUpdatesRequest['mode'])}
          options={[{ value: 'inherit', label: `Global (${updateModeLabel(updatePolicy.mode)})` }, ...updateModeOptions]}/>
      </label>}
    </div>
    <div className="row-actions">
      {canMode && localSetting && (!nativePluginMode || item.pluginScope === 'user') && <Button variant="ghost" disabled={disabled || currentMode === null} onClick={() => currentMode && onAction(item, 'mode', currentMode, 'user')}>Set globally</Button>}
      {item.adoptableSource && !item.source && <Button variant="outline" aria-label={`Review source for ${identity}`} disabled={disabled} onClick={() => onAction(item, 'adopt')}>Review source</Button>}
      {canReviewUpdate && <Button variant="outline" aria-label={`Review update for ${identity}`} disabled={disabled} onClick={() => onAction(item, 'update')}>Review update</Button>}
      {pending && <BusyIndicator/>}
      {canRemoveInstallation(item) && <Button className="remove-link" variant="ghost" aria-label={`Remove ${identity}`} disabled={disabled} onClick={() => onAction(item, 'remove')}>Remove</Button>}
    </div>
    {needsUpdateSource(item) && <VerifySource disabled={disabled || pending} onReview={url => onAction(item, 'adopt', undefined, undefined, url)}/>}</div>;
}

function VerifySource({ disabled, onReview }: { disabled: boolean; onReview: (url: string) => void }) {
  const [url, setUrl] = useState('');
  return <details className="verify-source">
    <summary>Link GitHub source<ChevronIcon size={15}/></summary>
    <form onSubmit={event => { event.preventDefault(); if (url.trim()) onReview(url.trim()); }}>
      <label><span className="sr-only">GitHub source URL</span><Input type="url" required value={url} onChange={event => setUrl(event.target.value)} placeholder="https://github.com/owner/repo" disabled={disabled}/></label>
      <Button size="sm" variant="outline" type="submit" disabled={disabled || !url.trim()}>Verify source</Button>
    </form>
    <p className="field-help">For an older installation, link to its exact GitHub commit.</p>
  </details>;
}

function Empty({ integrationsEmpty, onClear, noChanges, emptyCollection, libraryEmpty, partial, onAdd, onRetry, busy }: { integrationsEmpty?: boolean; onClear: () => void; noChanges: boolean; emptyCollection: boolean; libraryEmpty: boolean; partial: boolean; onAdd: () => void; onRetry: () => void; busy: boolean }) {
  const unreadable = libraryEmpty && partial;
  return <div className="empty"><FolderIcon size={25}/><h2>{unreadable ? 'Library could not be confirmed' : noChanges ? 'No changes to review' : integrationsEmpty ? 'No integrations found' : libraryEmpty ? 'No packages installed' : emptyCollection ? 'Collection is empty' : 'No matching packages'}</h2><p>{unreadable ? 'Some agent information is unavailable. Refresh to try again.' : noChanges ? 'No updates found for checked sources.' : integrationsEmpty ? 'Apps and tools from Codex and Claude Code appear here when installed.' : libraryEmpty ? 'Add a package, or install a skill in Codex or Claude Code. Relay will find it here.' : emptyCollection ? 'Open a package and choose this collection in its details.' : 'Try another search or clear the filters.'}</p><Button variant="outline" disabled={busy} onClick={unreadable || integrationsEmpty ? onRetry : libraryEmpty && !noChanges ? onAdd : onClear}>{unreadable || integrationsEmpty ? 'Refresh library' : noChanges ? 'Back to library' : libraryEmpty ? 'Add a package' : emptyCollection ? 'View all packages' : 'Clear filters'}</Button></div>;
}

function CollectionDialog({ open, triggerRef, onClose, onCreate, error }: { open: boolean; triggerRef: RefObject<HTMLButtonElement | null>; onClose: () => void; onCreate: (name: string) => Promise<void>; error: string | null }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  return <Dialog open={open} onOpenChange={nextOpen => !nextOpen && !busy && onClose()} onOpenChangeComplete={nextOpen => { if (!nextOpen) setName(''); }}><DialogContent inert={!open || undefined} className="small-dialog" showCloseButton={false} finalFocus={() => triggerRef.current?.isConnected && !triggerRef.current.closest('[hidden], [inert]') && !triggerRef.current.disabled ? triggerRef.current : false}><form aria-busy={busy} onSubmit={async (event: FormEvent) => { event.preventDefault(); if (!name.trim() || busy) return; setBusy(true); try { await onCreate(name.trim()); } finally { setBusy(false); } }}><DialogHeader><div><DialogTitle>New collection</DialogTitle></div><Button variant="ghost" type="button" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close collection dialog"><CloseIcon size={18}/></Button></DialogHeader><DialogDescription className="sr-only">Group packages in your Relay library.</DialogDescription>{error && <ErrorDisclosure error={error} title="Collection could not be created." className="inline-error"/>}<label>Collection name<Input autoFocus disabled={busy} value={name} maxLength={60} placeholder="e.g. Client work" onChange={event => setName(event.target.value)}/></label><footer><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy || !name.trim()}>{busy && <BusyIndicator/>}{busy ? 'Creating…' : 'Create collection'}</Button></footer></form></DialogContent></Dialog>;
}
function InstallDrawer({ agents, preferredAgent, open, catalogSkill, triggerRef, projects, selectedProjectId, onClose, onPlan, onError }: { agents: AgentId[]; preferredAgent: AgentId; open: boolean; catalogSkill: CatalogSkill | null; triggerRef: RefObject<HTMLElement | null>; projects: Snapshot['projects']; selectedProjectId: string | null; onClose: () => void; onPlan: (plan: ReviewPlan, selectedItems?: string[]) => void; onError: (error: string) => void }) {
  const [kind, setKind] = useState('skills');
  const [url, setUrl] = useState('');
  const [pluginId, setPluginId] = useState('');
  const [choice, setAgent] = useState(preferredAgent);
  const agent = agents.includes(choice) ? choice : preferredAgent;
  const supportsPlugins = agents.includes('codex');
  const [scope, setScope] = useState<InstallScope>(selectedProjectId ? 'project' : 'user');
  const [projectId, setProjectId] = useState(selectedProjectId || '');
  const [busy, setBusy] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const transferringToReview = useRef(false);
  useEffect(() => { if (open) { transferringToReview.current = false; setAgent(preferredAgent); setScope(selectedProjectId ? 'project' : 'user'); setProjectId(selectedProjectId || ''); setKind('skills'); setUrl(catalogSkill?.repository || ''); setInstallError(null); } }, [open, selectedProjectId, catalogSkill, preferredAgent]);
  const reset = () => { setKind('skills'); setUrl(''); setPluginId(''); setAgent(preferredAgent); setInstallError(null); };
  const feedback = installError ? sourceReviewError(installError) : null;
  const native = supportsPlugins && kind === 'plugin';
  const account = supportsPlugins && kind === 'account';
  const submit = async (event: FormEvent) => {
    event.preventDefault(); if (busy) return; setInstallError(null); setBusy(true);
    try {
      const plan = account
        ? await window.relay.previewAccountPlugin({ pluginId: pluginId.trim() })
        : native
        ? await window.relay.previewNativePlugin({ pluginId: pluginId.trim(), marketplaceSource: url.trim() || undefined })
        : await window.relay.previewInstall({ url, agent, scope, projectId: scope === 'project' ? projectId : undefined });
      transferringToReview.current = true;
      onPlan(plan, catalogSkill && !native && !account && url === catalogSkill.repository ? catalogSelection(plan.items || [], catalogSkill) : undefined);
    } catch (reason) {
      const text = message(reason, 'Unable to inspect this source. Check its address and try again.');
      setInstallError(text); onError(text);
    } finally { setBusy(false); }
  };
  return <Dialog open={open} onOpenChange={nextOpen => !nextOpen && !busy && onClose()} onOpenChangeComplete={nextOpen => { if (!nextOpen && !transferringToReview.current) reset(); }}><DialogContent inert={!open || undefined} className="install-drawer" showCloseButton={false} finalFocus={() => !transferringToReview.current && triggerRef.current?.isConnected && !triggerRef.current.closest('[hidden], [inert]') && !triggerRef.current.hasAttribute('disabled') ? triggerRef.current : false}>
    <DialogHeader><div><DialogTitle id="install-title">{catalogSkill ? catalogSkill.name : 'Add a source'}</DialogTitle></div><Button variant="ghost" className="icon-button" disabled={busy} onClick={onClose} aria-label="Close installation"><CloseIcon size={18}/></Button></DialogHeader>
    <form onSubmit={submit} aria-busy={busy}>
      {!catalogSkill && supportsPlugins && <label>Package type<Choice disabled={busy} label="Package type" value={kind} onChange={setKind} options={[{ value: 'skills', label: 'Skills or plugins from GitHub' }, { value: 'plugin', label: 'Codex marketplace plugin' }, { value: 'account', label: 'Codex account plugin' }]}/></label>}
      {(native || account) && <label>Plugin<Input autoFocus disabled={busy} required value={pluginId} aria-describedby="repository-help" placeholder={account ? 'superpowers@openai-curated-remote' : 'plugin-name@marketplace-name'} onChange={event => setPluginId(event.target.value)}/></label>}
      {!account && <label>{native ? 'Marketplace URL (if new)' : 'GitHub URL'}<Input autoFocus={!native} disabled={busy} required={!native} type="url" aria-invalid={!native && feedback?.field === 'repository' || undefined} aria-describedby={feedback?.field === 'repository' ? 'repository-help install-source-error' : 'repository-help'} placeholder="https://github.com/owner/repository" value={url} readOnly={Boolean(catalogSkill)} onChange={event => { setUrl(event.target.value); setInstallError(null); }}/></label>}
      {installError && feedback && <div id="install-source-error"><ErrorDisclosure error={installError} summary={feedback.summary} className="inline-error"/></div>}
      <DialogDescription id="repository-help" className="field-help">{account ? 'Install for your Codex account across all projects. Enter the plugin name and marketplace shown in Codex. Review its version and capabilities before installing.' : native ? 'Use the exact native plugin ID. For a configured marketplace, leave its URL empty. Review the complete plugin before installing.' : catalogSkill ? 'Review the matching skill before installing.' : 'Paste a public GitHub link to a repository, folder, plugin manifest or SKILL.md.'}</DialogDescription>
      {!native && !account && <><div className="form-grid"><label>Agent<Choice disabled={busy || agents.length === 1} label="Agent" value={agent} onChange={value => setAgent(value as AgentId)} options={agents.map(value => ({ value, label: value === 'codex' ? 'Codex' : 'Claude Code' }))}/></label><label>Install for<Choice disabled={busy} label="Install for" value={scope} onChange={value => setScope(value as InstallScope)} options={[{ value: 'user', label: 'Personal' }, { value: 'project', label: 'Project' }]}/></label></div>{scope === 'project' && <label>Project<Choice disabled={busy} label="Project" value={projectId} onChange={setProjectId} options={[{ value: '', label: 'Choose a project', disabled: true }, ...projects.map(project => ({ value: project.id, label: project.name }))]}/></label>}</>}
      <footer><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy || (native || account ? !pluginId.trim() : !url || (scope === 'project' && !projectId))}>{busy && <BusyIndicator/>}Review installation</Button></footer>
    </form>
  </DialogContent></Dialog>;
}

function message(reason: unknown, fallback: string) { return reason instanceof Error && reason.message ? reason.message : fallback; }

function OrganizationControl({ status, onSaved }: { status: Snapshot['descriptions']; onSaved: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [provider, setProvider] = useState<DescriptionSettings['provider']>('off');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const save = async (retry = false) => {
    setSaving(true); setError(null);
    try { await window.relay.configureDescriptions({ provider, retry }); await onSaved(); setOpen(false); }
    catch (reason) { setError(message(reason, 'Organization could not be configured.')); }
    finally { setSaving(false); }
  };
  return <>
    <Button ref={trigger} className="description-control" variant="outline" onClick={() => { setProvider(status?.provider || 'off'); setError(null); setOpen(true); }} title={status?.error || (status?.pending ? `Organizing ${status.pending} skills` : 'Configure library organization')}>
      {status?.pending && !status.error ? <BusyIndicator/> : status?.error ? <WarningIcon size={14}/> : null}Organize
    </Button>
    <Dialog open={open} onOpenChange={value => { if (!saving) setOpen(value); }}><DialogContent className="small-dialog" showCloseButton={false} finalFocus={() => trigger.current}>
      <DialogHeader><DialogTitle>Library organization</DialogTitle><Button variant="ghost" className="icon-button" disabled={saving} onClick={() => setOpen(false)} aria-label="Close organization settings"><CloseIcon size={18}/></Button></DialogHeader>
      <DialogDescription>Your agent writes short descriptions and assigns topics and tags. New and changed skills are organized automatically.</DialogDescription>
      <label>Organize with<Choice label="Organization agent" value={provider} disabled={saving} onChange={value => setProvider(value as DescriptionSettings['provider'])} options={[{ value: 'off', label: 'Basic organization' }, { value: 'codex', label: 'Codex' }, { value: 'claude', label: 'Claude Code' }]}/></label>
      {provider !== 'off' && <p className="field-help">Sends skill names and descriptions through your existing account and uses its allowance. Original files stay untouched.</p>}
      {(error || status?.error) && <ErrorDisclosure error={error || status!.error!} title="Organization paused." className="inline-error"/>}
      <footer><Button variant="outline" disabled={saving} onClick={() => setOpen(false)}>Cancel</Button><Button disabled={saving} onClick={() => void save(Boolean(status?.error && provider === status.provider))}>{saving && <BusyIndicator/>}{saving ? 'Saving…' : status?.error && provider === status.provider ? 'Retry' : provider === 'off' ? 'Use basic organization' : `Use ${provider === 'codex' ? 'Codex' : 'Claude Code'}`}</Button></footer>
    </DialogContent></Dialog>
  </>;
}

function Choice({ value, onChange, options, label, id, disabled, busy }: { value: string; onChange: (value: string) => void; options: { value: string; label: string; disabled?: boolean }[]; label: string; id?: string; disabled?: boolean; busy?: boolean }) {
  return <Select items={options} value={value} onValueChange={next => !busy && next !== null && onChange(next)} disabled={disabled} readOnly={busy}><SelectTrigger id={id} aria-label={label} aria-busy={busy || undefined}><SelectValue/></SelectTrigger><SelectContent alignItemWithTrigger={false}><SelectGroup>{options.map(option => <SelectItem key={option.value} value={option.value} disabled={option.disabled}>{option.label}</SelectItem>)}</SelectGroup></SelectContent></Select>;
}
