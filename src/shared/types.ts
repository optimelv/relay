import type { QuickSearchApi, SearchShortcut, ShortcutStatus, SearchTarget } from './quick-search.js';
import type { LibraryOrganization, TopicId } from './library-organization.js';
export type AgentId = 'codex' | 'claude';
export type SkillMode = 'on' | 'name-only' | 'user-invocable-only' | 'off';
export type InstallScope = 'user' | 'project';
export interface SkillSource { repository: string; subpath: string; revision?: string; treeHash?: string; trackingRef?: string }
export interface Installation {
  classification?: { topics: TopicId[]; tags: string[]; provider: AgentId; generatedAt: string };
  shortDescription?: { text: string; provider: AgentId; generatedAt: string };
  id: string; agent: AgentId; name: string; description: string; path: string;
  scope: 'user' | 'project' | 'plugin' | 'managed'; projectPath?: string;
  enabled: boolean | null; mode?: SkillMode; pluginId?: string; pluginScope?: 'user' | 'project' | 'local';
  readOnlyReason?: string; source?: SkillSource; adoptableSource?: SkillSource; version?: string; staleAt?: string;
  updateState?: PackageRecord['updateState'];
  displayName?: string; pluginOrigin?: 'account'; remotePluginId?: string; localAvailable?: boolean;
}
export interface AgentUpdate { currentVersion: string; latestVersion?: string; available: boolean; method: 'npm' | 'homebrew' | 'claude-native' | 'unknown'; checkedAt?: string; disabledReason?: string; needsRepair?: boolean }
export interface AgentUpdateJob { id: string; status: 'running' | 'completed' | 'failed'; startedAt: string; finishedAt?: string; targetVersion: string; message?: string }
export interface AgentStatus { id: AgentId; name: string; available: boolean; version?: string; error?: string; update?: AgentUpdate; updateJob?: AgentUpdateJob }
export interface NativeMarketplace { id: string; agent: AgentId; name: string; root?: string; source?: string; origin?: 'account'; installedPluginCount: number | null; staleAt?: string }
export interface PackageRecord {
  organization?: LibraryOrganization;
  id: string; name: string; description: string; source?: string; sourceCandidates?: string[]; grouping?: 'repository' | 'plugin' | 'managed' | 'local' | 'standalone' | 'content'; identityEvidence?: 'manifest' | 'managed' | 'ambiguous' | 'payload-match' | 'skill-match'; installations: Installation[];
  skillCount: number; collectionIds: string[]; updateState: 'unknown' | 'current' | 'available' | 'modified';
}
export interface Project { id: string; name: string; path: string }
export interface Collection { id: string; name: string; packageIds: string[] }
export type UpdateMode = 'off' | 'check' | 'auto';
export interface AutomaticUpdateResult {
  installationId: string; name: string; status: 'blocked' | 'error' | 'current' | 'available' | 'updated'; message?: string; undoId?: string;
}
export interface AutomaticUpdatesPolicy {
  mode: UpdateMode; overrides: Record<string, UpdateMode>; lastRun?: { at: string; results: AutomaticUpdateResult[] };
}
export interface ConfigureUpdatesRequest { mode: UpdateMode | 'inherit'; installationId?: string; projectId?: string }
export interface DescriptionSettings { provider: 'off' | AgentId }
export interface ConfigureDescriptionsRequest extends DescriptionSettings { retry?: boolean }
export interface RecoveryResult { id: string; name: string; status: 'restored' | 'needs-review' }
export interface Snapshot {
  cached?: boolean;
  recentChanges?: { undoId: string; kind: 'install' | 'update' | 'remove' | 'adopt'; name: string; agent: AgentId; scope: string; at: string }[];
  recovery?: RecoveryResult[];
  descriptions?: DescriptionSettings & { pending: number; error?: string };
  codexAccountInventory?: { status: 'fresh' | 'stale' | 'unavailable'; confirmedAt?: string };
  marketplaces?: NativeMarketplace[];
  automaticUpdates?: AutomaticUpdatesPolicy;
  sourceDiscovery?: 'running' | 'idle';
  publicSourceLookup?: boolean;
  skillUpdateCheck?: { at?: string; checked: number; unverified: number; failures: string[] };
  agents: AgentStatus[]; packages: PackageRecord[]; projects: Project[]; collections: Collection[];
  selectedProjectId: string | null; scannedAt: string; warnings: string[];
}
export interface PlanItem { duplicate?: boolean; subpath?: string; plugin?: string; id: string; name: string; description: string; destination: string; conflict: boolean }
export interface FileChange { path: string; status: 'added' | 'removed' | 'modified'; before?: string; after?: string; binary?: boolean }
export interface ReviewPlan {
  id: string; kind: 'adopt' | 'install' | 'update' | 'remove' | 'mode' | 'plugin' | 'agent-update'; title: string; summary: string;
  agent: AgentId; scopeLabel: string; targetScope?: string; warnings: string[]; canApply: boolean;
  pluginSource?: { repository: string; nativeIds: string[]; skipped: string[] };
  items?: PlanItem[]; changes?: FileChange[]; revision?: string; localModified?: boolean;
  installer?: string; command?: string; currentVersion?: string; latestVersion?: string;
  accountDetails?: { pluginId: string; remotePluginId?: string; version?: string; developer?: string; skills: string[]; hooks: string[]; apps: string[]; mcpServers: string[]; scheduledTasks: number; appTemplates?: string[]; undo: string; privacyPolicyUrl?: string; termsOfServiceUrl?: string; requiresInstallationDisclosure?: boolean };
}
export interface OperationResult { snapshot: Snapshot; message: string; undoId?: string }
export interface CatalogSkill { id: string; source: string; skillId: string; name: string; installs?: number; url: string; repository: string }
export interface ActionRequest { installationId: string; action: 'adopt' | 'update' | 'remove' | 'mode'; mode?: SkillMode; settingScope?: 'user' | 'project-local'; projectId?: string; sourceUrl?: string }
export type ScanPhase = 'agents' | 'sources' | 'organizing';
export interface ScanProgress { requestId: string; phase: ScanPhase }
export type AgentSetupAction = 'install' | 'enable' | 'sign-in' | 'test';
export interface AgentSetupStatus {
  id: AgentId;
  installed: boolean;
  auth: 'signed-in' | 'signed-out' | 'unknown';
  tools: 'missing' | 'enabled' | 'conflict' | 'unavailable' | 'not-packaged' | 'installer';
}

export interface RelayApi {
  searchShortcut?(): Promise<ShortcutStatus | undefined>;
  setSearchShortcut?(value: SearchShortcut): Promise<ShortcutStatus | undefined>;
  takeSearchTarget?(): Promise<SearchTarget | undefined>;
  onSearchTarget?(callback: () => void): () => void;
  initialSnapshot?(): Promise<Snapshot>;
  showRecovery?(id: string): Promise<void>;
  agentSetupStatus?(): Promise<AgentSetupStatus[]>;
  applyAgentSetup?(id: AgentId, action: AgentSetupAction): Promise<AgentSetupStatus>;
  onScanProgress?(callback: (progress: ScanProgress) => void): () => void;
  searchSkills(input: { query: string; limit?: number }): Promise<CatalogSkill[]>;
  copyText?(text: string): Promise<void>;
  onLibraryChanged(callback: () => void): () => void;
  scan(projectId?: string | null, requestId?: string): Promise<Snapshot>;
  chooseProject(): Promise<Snapshot>;
  createCollection(name: string): Promise<Snapshot>;
  assignCollection(packageId: string, collectionId: string | null): Promise<Snapshot>;
  previewInstall(input: { url: string; agent: AgentId; scope: InstallScope; projectId?: string }): Promise<ReviewPlan>;
  previewNativePlugin(input: { agent?: 'codex' | 'claude'; pluginId: string; marketplaceSource?: string }): Promise<ReviewPlan>;
  previewAccountPlugin(input: { pluginId: string }): Promise<ReviewPlan>;
  previewAction(input: ActionRequest): Promise<ReviewPlan>;
  applyPlan(planId: string, itemIds?: string[], background?: boolean): Promise<OperationResult>;
  discardPlan(planId: string): Promise<void>;
  undo(operationId: string): Promise<OperationResult>;
  checkUpdates(): Promise<Snapshot>;
  checkAgentUpdates(force?: boolean): Promise<Snapshot>;
  previewAgentUpdate(agent: AgentId): Promise<ReviewPlan>;
  configureUpdates(input: ConfigureUpdatesRequest): Promise<Snapshot>;
  configureSourceLookup(enabled: boolean): Promise<Snapshot>;
  configureDescriptions(input: ConfigureDescriptionsRequest): Promise<Snapshot>;
  runAutomaticUpdates(): Promise<Snapshot>;
}
declare global { interface Window { relay: RelayApi; quickSearch?: QuickSearchApi } }
