import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// An agent shell can set its own user roots. Never read or edit those during tests.
// Each native-adapter fixture supplies its own home, and tests for overrides opt in.
const home = await mkdtemp(join(tmpdir(), 'relay-suite-'));
try {
  const tests = (await readdir('tests')).filter(name => name.endsWith('.test.ts')).sort();
  if (!tests.length) throw new Error('No Relay tests found.');
  const result = spawnSync(process.execPath, [
    '--import', 'tsx', '--test', ...process.argv.slice(2), ...tests.map(name => join('tests', name)),
  ], {
    stdio: 'inherit',
    env: {
      HOME: home,
      TMPDIR: tmpdir(), PATH: process.env.PATH, LANG: 'en_US.UTF-8',
      GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
      DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
    },
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await rm(home, { recursive: true, force: true });
}
