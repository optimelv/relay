import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createAgentsAdapter } from '../server/agents.js';
import { createHub } from '../server/hub.js';
const fixture = await mkdtemp('/private/tmp/relay-native-');
process.env.CODEX_HOME = join(fixture, '.codex');
process.env.CLAUDE_CONFIG_DIR = join(fixture, '.claude');
await Promise.all([mkdir(process.env.CODEX_HOME), mkdir(process.env.CLAUDE_CONFIG_DIR)]);
const agents = createAgentsAdapter({ home: fixture });
const hub = await createHub({ home: fixture, dataDir: join(fixture, 'relay'), agents });
try {
  const selected = await hub.addProject(fixture);
  const projectId = selected.selectedProjectId!;
  const result: unknown[] = [];
  for (const agent of ['codex', 'claude'] as const) {
    const preview = await hub.previewInstall({ url: 'https://github.com/emilkowalski/skills/tree/main/skills/break-ui', agent, scope: 'project', projectId });
    assert.equal(preview.canApply, true);
    const installed = await hub.applyPlan(preview.id, [preview.items![0].id]);
    const skill = installed.snapshot.packages.flatMap(p => p.installations).find(i => i.agent === agent && i.name === 'break-ui' && i.path.startsWith(fixture));
    assert.ok(skill, `${agent} native inventory must discover the installed skill`);
    const off = await hub.previewAction({ installationId: skill.id, action: 'mode', mode: 'off', settingScope: agent === 'codex' ? 'user' : 'project-local', projectId });
    const disabled = await hub.applyPlan(off.id);
    assert.equal(disabled.snapshot.packages.flatMap(p => p.installations).find(i => i.id === skill.id)?.enabled, false);
    await hub.undo(disabled.undoId!);
    const remove = await hub.previewAction({ installationId: skill.id, action: 'remove', projectId });
    const removed = await hub.applyPlan(remove.id);
    await hub.undo(removed.undoId!);
    assert.match(await readFile(skill.path, 'utf8'), /name: break-ui/);
    await hub.undo(installed.undoId!);
    result.push({ agent, install: true, nativeDiscovery: true, disableAndUndo: true, removeAndUndo: true });
  }
  console.log(JSON.stringify({ fixture, result }));
} finally { await hub.dispose(); await rm(fixture, { recursive: true, force: true }); }
