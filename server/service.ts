import { chmod, lstat, mkdir, rm } from 'node:fs/promises';
import { createConnection, createServer, type Socket } from 'node:net';
import { join } from 'node:path';
import { parseToolRequest, toolDefinitions } from './tools.js';

export const socketPath = (dataDir: string) => join(dataDir, 'relay.sock');
const maxRequest = 64 * 1024;
export const maxResponse = 16 * 1024 * 1024;

export async function verifySocket(path: string) {
  const stat = await lstat(path);
  if (!stat.isSocket() || stat.uid !== process.getuid?.() || (stat.mode & 0o777) !== 0o600) throw new Error('Relay socket must be owned by this user with mode 0600.');
  return stat;
}
export async function startService(dataDir: string, run: (request: unknown) => Promise<unknown>, changed: () => void) {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const directory = await lstat(dataDir);
  if (!directory.isDirectory() || directory.uid !== process.getuid?.()) throw new Error('Relay data directory must be owned by this user and cannot be a symlink.');
  await chmod(dataDir, 0o700);
  const path = socketPath(dataDir);
  const previous = await verifySocket(path).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
  if (previous) {
    const active = await new Promise<boolean>((resolve, reject) => {
      const probe = createConnection(path);
      probe.setTimeout(1000, () => { probe.destroy(); reject(new Error('Existing Relay socket did not respond.')); });
      probe.on('connect', () => { probe.destroy(); resolve(true); });
      probe.on('error', error => { if (['ECONNREFUSED', 'ENOENT'].includes((error as NodeJS.ErrnoException).code || '')) resolve(false); else reject(error); });
    });
    if (active) throw new Error('Relay service is already running.');
    const current = await verifySocket(path);
    if (current.ino !== previous.ino) throw new Error('Relay socket changed during startup.');
    await rm(path);
  }
  const clients = new Set<Socket>();
  let accepting = true;
  const server = createServer(socket => {
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    socket.on('error', () => undefined);
    socket.setTimeout(5000, () => socket.destroy());
    let buffer = Buffer.alloc(0);
    let received = false;
    const reply = (value: unknown) => {
      let output = JSON.stringify(value);
      if (Buffer.byteLength(output) > maxResponse) output = JSON.stringify({ ok: false, error: 'Response exceeds the local limit. A change may have completed: refresh the library; do not retry automatically.' });
      socket.end(output + '\n');
    };
    socket.on('data', chunk => {
      if (received) return;
      buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      if (buffer.length > maxRequest) { received = true; reply({ ok: false, error: 'Request exceeds 64 KiB.' }); return; }
      const end = buffer.indexOf(10);
      if (end < 0) return;
      received = true;
      socket.setTimeout(0);
      void (async () => {
        try {
          if (!accepting) throw new Error('Relay is closing.');
          if (buffer.subarray(end + 1).toString().trim()) throw new Error('One request per connection is supported.');
          const request = parseToolRequest(JSON.parse(buffer.subarray(0, end).toString('utf8')));
          const result = await run(request);
          if (!toolDefinitions[request.tool].readOnly) changed();
          reply({ ok: true, result });
        } catch (error) { reply({ ok: false, error: error instanceof Error ? error.message : String(error) }); }
      })();
    });
  });
  const mask = process.umask(0o177);
  try { await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(path, resolve); }); }
  finally { process.umask(mask); }
  await chmod(path, 0o600);
  const owned = await verifySocket(path);
  return {
    stop: () => { accepting = false; server.close(); },
    dispose: async () => { accepting = false; server.close(); for (const client of clients) client.destroy(); const current = await verifySocket(path).catch(() => undefined); if (current?.ino === owned.ino) await rm(path); },
  };
}
