import assert from 'node:assert/strict';
import { chmod, lstat, mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { callRelay } from '../server/client.js';
import { socketPath, startService, verifySocket } from '../server/service.js';

async function fixture() {
  const dataDir = await mkdtemp('/private/tmp/rs-');
  let calls = 0; let changes = 0;
  const service = await startService(dataDir, async (request) => { calls++; return { echoed: request, library: { packages: [] } }; }, () => { changes++; });
  return { dataDir, service, calls: () => calls, changes: () => changes };
}
function rawRequest(path: string, body: string | Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path); const chunks: Buffer[] = [];
    socket.setTimeout(3_000, () => socket.destroy(new Error('socket test timed out')));
    socket.on('connect', () => socket.write(body));
    socket.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    socket.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    socket.on('error', reject);
  });
}
async function close(service: Awaited<ReturnType<typeof startService>>, dataDir: string) {
  service.stop(); await service.dispose();
  await new Promise((resolve) => setTimeout(resolve, 10));
  await rm(dataDir, { recursive: true, force: true });
}

test('serves a validated library object over a 0600 socket in a 0700 directory', async () => {
  const f = await fixture(); try {
    const result = await callRelay({ tool: 'library_list', input: {} }, { dataDir: f.dataDir, autoStart: false });
    assert.deepEqual(result, { echoed: { tool: 'library_list', input: {} }, library: { packages: [] } });
    assert.equal((await lstat(f.dataDir)).mode & 0o777, 0o700);
    assert.equal((await verifySocket(socketPath(f.dataDir))).mode & 0o777, 0o600);
    assert.equal(f.calls(), 1); assert.equal(f.changes(), 0);
  } finally { await close(f.service, f.dataDir); }
});

test('rejects invalid tools and unknown input keys before invoking the service', async () => {
  const f = await fixture(); try {
    await assert.rejects(callRelay({ tool: 'not-real', input: {} }, { dataDir: f.dataDir, autoStart: false }));
    await assert.rejects(callRelay({ tool: 'library_list', input: { unexpected: true } }, { dataDir: f.dataDir, autoStart: false }));
    assert.equal(f.calls(), 0); assert.equal(f.changes(), 0);
  } finally { await close(f.service, f.dataDir); }
});

test('signals only successful mutating tool calls as service changes', async () => {
  const f = await fixture(); try {
    await callRelay({ tool: 'library_list', input: {} }, { dataDir: f.dataDir, autoStart: false });
    await callRelay({ tool: 'collection_create', input: { name: 'Design' } }, { dataDir: f.dataDir, autoStart: false });
    assert.equal(f.calls(), 2); assert.equal(f.changes(), 1);
  } finally { await close(f.service, f.dataDir); }
});

test('rejects multi-frame and oversized requests without running a tool', async () => {
  const f = await fixture(); try {
    const valid = JSON.stringify({ tool: 'library_list', input: {} });
    const multi = JSON.parse(await rawRequest(socketPath(f.dataDir), `${valid}\n${valid}\n`));
    assert.equal(multi.ok, false); assert.match(multi.error, /One request/);
    const oversized = JSON.parse(await rawRequest(socketPath(f.dataDir), Buffer.alloc(64 * 1024 + 1, 120)));
    assert.equal(oversized.ok, false); assert.match(oversized.error, /64 KiB/);
    assert.equal(f.calls(), 0);
  } finally { await close(f.service, f.dataDir); }
});

async function leaveStaleSocket(path: string) {
  const server = createServer(); await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(path, resolve); });
  await chmod(path, 0o600);
  const held = `${path}.held`; await rename(path, held);
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await rename(held, path);
}

test('removes only its verified stale socket and refuses existing regular files or symlinks', async () => {
  const dataDir = await mkdtemp('/private/tmp/rs-'); const path = socketPath(dataDir);
  await leaveStaleSocket(path);
  const service = await startService(dataDir, async () => ({ ok: true }), () => undefined);
  try { assert.equal((await verifySocket(path)).mode & 0o777, 0o600); } finally { await close(service, dataDir); }

  const fileDir = await mkdtemp('/private/tmp/rs-'); await writeFile(socketPath(fileDir), 'not a socket');
  await assert.rejects(startService(fileDir, async () => ({}), () => undefined), /socket/);
  await rm(fileDir, { recursive: true, force: true });

  const linkDir = await mkdtemp('/private/tmp/rs-'); const target = join(linkDir, 'target'); await writeFile(target, 'target'); await symlink(target, socketPath(linkDir));
  await assert.rejects(startService(linkDir, async () => ({}), () => undefined), /socket/);
  await rm(linkDir, { recursive: true, force: true });
});
