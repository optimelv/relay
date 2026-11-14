import { createConnection } from 'node:net';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { socketPath, verifySocket, maxResponse } from './service.js';
import { parseToolRequest } from './tools.js';

export const relayDataDir = () => {
  const override = process.env.RELAY_DATA_DIR;
  if (override && !resolve(override).startsWith('/private/tmp/')) throw new Error('RELAY_DATA_DIR is only supported under /private/tmp for tests.');
  return override || join(homedir(), 'Library', 'Application Support', 'Relay');
};
let starting: Promise<void> | undefined;
async function serviceAlive(path: string) {
  try { await verifySocket(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
  return new Promise<boolean>((resolveResult, reject) => {
    const probe = createConnection(path);
    probe.setTimeout(1000, () => probe.destroy(new Error('Relay service did not accept a connection.')));
    probe.on('connect', () => { probe.destroy(); resolveResult(true); });
    probe.on('error', error => { if (['ECONNREFUSED', 'ENOENT'].includes((error as NodeJS.ErrnoException).code || '')) resolveResult(false); else reject(error); });
  });
}
async function ensureService(path: string) {
  if (await serviceAlive(path)) return;
  if (!starting) starting = (async () => {
    const root = resolve(__dirname, '..');
    const candidates = [
      { command: resolve(__dirname, '../../../MacOS/Relay'), args: ['--relay-headless'] },
      { command: join(root, 'release', 'Relay-darwin-arm64', 'Relay.app', 'Contents', 'MacOS', 'Relay'), args: ['--relay-headless'] },
      { command: join(root, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron'), args: [root, '--relay-headless'] },
    ];
    const binary = await (async () => { for (const candidate of candidates) { try { await access(candidate.command); return candidate; } catch {} } })();
    if (!binary) throw new Error('Relay application is missing. Build/package this checkout first.');
    const environment = { ...process.env };
    delete environment.ELECTRON_RUN_AS_NODE;
    delete environment.RELAY_DEV_URL;
    const child = spawn(binary.command, binary.args, { detached: true, stdio: 'ignore', env: environment });
    let launchError: Error | undefined;
    child.on('error', error => { launchError = error; });
    child.unref();
    for (let attempt = 0; attempt < 100; attempt++) {
      if (launchError) throw launchError;
      try { if (await serviceAlive(path)) return; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Relay background service did not start within 10 seconds. Open Relay to inspect startup errors.');
  })().finally(() => { starting = undefined; });
  await starting;
}

export async function callRelay(request: unknown, options: { dataDir?: string; autoStart?: boolean } = {}): Promise<unknown> {
  const parsed = parseToolRequest(request);
  const path = socketPath(options.dataDir || relayDataDir());
  if (options.autoStart !== false) await ensureService(path);
  await verifySocket(path);
  return new Promise((resolveResult, reject) => {
    const socket = createConnection(path);
    let output = Buffer.alloc(0);
    socket.setTimeout(['plan_apply', 'updates_run', 'updates_check'].includes(parsed.tool) ? 22 * 60_000 : 300_000, () => socket.destroy(new Error('Relay response timed out. A change may have completed; do not retry automatically.')));
    socket.on('connect', () => socket.write(JSON.stringify(parsed) + '\n'));
    socket.on('error', reject);
    socket.on('data', chunk => {
      output = Buffer.concat([output, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      if (output.length > maxResponse + 1) socket.destroy(new Error('Relay response exceeds the local limit.'));
    });
    socket.on('end', () => {
      try {
        const result = JSON.parse(output.toString('utf8'));
        if (result.ok !== true) throw new Error(result.error || 'Relay request failed.');
        resolveResult(result.result);
      } catch (error) { reject(error); }
    });
  });
}
