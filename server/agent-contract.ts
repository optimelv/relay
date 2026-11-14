import type { AgentId, AgentStatus, Installation, NativeMarketplace, SkillMode } from '../src/shared/types.js';

export interface AgentInventory {
  agents: AgentStatus[]; installations: Installation[]; warnings: string[]; marketplaces?: NativeMarketplace[];
  codexAccountInventory?: { confirmed: boolean; context?: string };
}
export interface AgentEnvironment { home: string; codexCommand?: string; claudeCommand?: string }
export interface ModeChange {
  installation: Installation; mode: SkillMode; settingScope: 'user' | 'project-local'; projectPath?: string;
}
// Agent adapter owns native discovery/settings. Caller owns review, stale-state checks and backups.
export interface AgentsAdapter {
  inventory(projectPath?: string): Promise<AgentInventory>;
  setMode(change: ModeChange): Promise<void>;
  modeTarget(change: ModeChange): { path?: string; scopeLabel: string; warnings: string[] };
}
