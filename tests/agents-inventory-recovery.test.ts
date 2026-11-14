import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAgentsAdapter } from '../server/agents.js';

test('malformed native skill rows cannot discard valid siblings or fabricate disabled installations', async () => {
  const home = await mkdtemp(join(tmpdir(), 'relay-partial-skills-'));
  const path = join(home, 'skills', 'valid', 'SKILL.md');
  try {
    const result = await createAgentsAdapter({ home,
      run: async (command, args) => ({ code: 0, stderr: '', stdout: args[0] === '--version' ? '1.0.0' : command === 'claude' ? '[]' : args[1] === 'marketplace' ? '{"marketplaces":[]}' : '{"installed":[]}' }),
      codexSkills: async () => ({ data: [{ skills: [null, 42, { name: 'relative', path: 'relative/SKILL.md', enabled: true }, { name: 'unknown-state', path: join(home, 'unknown/SKILL.md') }, { name: 'valid', path, enabled: false, scope: 'user' }] }] }),
    }).inventory();
    assert.deepEqual(result.installations.filter(item => item.agent === 'codex').map(item => [item.name, item.enabled]), [['valid', false]]);
    assert.ok(result.warnings.some(warning => /Codex skill inventory incomplete/.test(warning)));
    assert.equal(result.codexAccountInventory?.confirmed, false);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('an app-server closing after a valid response retains partial inventory and reports missing requests', { skip: process.platform === 'win32', timeout: 8_000 }, async () => {
  const home = await mkdtemp(join(tmpdir(), 'relay-closed-inventory-'));
  const wrapper = join(home, 'partial-native.mjs');
  const path = join(home, 'skills', 'retained', 'SKILL.md');
  try {
    await writeFile(wrapper, `#!/usr/bin/env node
if (process.argv.includes('--version')) console.log('1.0.0');
else if (process.argv.includes('plugin')) console.log(process.argv.includes('marketplace') ? '{"marketplaces":[]}' : '{"installed":[]}');
else {
  let buffer = '';
  process.stdin.on('data', chunk => {
    buffer += chunk;
    for (;;) {
      const end = buffer.indexOf('\\n'); if (end < 0) break;
      const request = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
      if (request.id === 1) console.log(JSON.stringify({ id: 1, result: {} }));
      if (request.id === 2) process.stdout.write(JSON.stringify({ id: 2, result: { data: [{ skills: [{ name: 'retained', path: ${JSON.stringify(path)}, enabled: true }] }] } }) + '\\n', () => process.exit(0));
    }
  });
}
`, { mode: 0o700 });
    const result = await createAgentsAdapter({ home, codexCommand: wrapper, claudeCommand: wrapper }).inventory();
    assert.equal(result.installations.find(item => item.name === 'retained')?.path, path);
    assert.equal(result.agents.find(item => item.id === 'codex')?.available, true);
    assert.ok(result.warnings.some(warning => /account plugin inventory unavailable.*closed/i.test(warning)));
    assert.ok(result.warnings.some(warning => /credential storage.*confirmed/i.test(warning)));
    assert.equal(result.codexAccountInventory?.confirmed, false);
  } finally { await rm(home, { recursive: true, force: true }); }
});
