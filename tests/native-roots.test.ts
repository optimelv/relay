import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeAgentRoot } from '../server/native-roots.js';

test('native configuration roots accept only absolute configured directories and otherwise use native defaults', () => {
  for (const [agent, key] of [['codex', 'CODEX_HOME'], ['claude', 'CLAUDE_CONFIG_DIR']] as const) {
    const previous = process.env[key];
    try {
      delete process.env[key]; assert.equal(nativeAgentRoot('/fixture/home', agent), `/fixture/home/.${agent}`);
      process.env[key] = '/fixture/custom/../native'; assert.equal(nativeAgentRoot('/fixture/home', agent), '/fixture/native');
      process.env[key] = 'relative/native'; assert.throws(() => nativeAgentRoot('/fixture/home', agent), /not absolute/);
      process.env[key] = '/'; assert.throws(() => nativeAgentRoot('/fixture/home', agent), /filesystem root/);
    } finally { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; }
  }
});
