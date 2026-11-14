import { isAbsolute, join, parse, resolve } from 'node:path';
import type { AgentId } from '../src/shared/types.js';

export function nativeAgentRoot(home: string, agent: AgentId): string {
  const key = agent === 'codex' ? 'CODEX_HOME' : 'CLAUDE_CONFIG_DIR';
  const configured = process.env[key];
  if (configured && !isAbsolute(configured)) throw new Error(`${key} is not absolute; writing is blocked.`);
  const root = resolve(configured || join(home, agent === 'codex' ? '.codex' : '.claude'));
  if (root === parse(root).root) throw new Error(`${key} cannot be a filesystem root; writing is blocked.`);
  return root;
}
