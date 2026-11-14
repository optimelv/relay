import { spawn } from 'node:child_process';
import electron from 'electron';
await import('./build-electron.mjs');
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' });
let desktop;
const stop = () => { desktop?.kill(); vite.kill(); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
for (let attempt = 0; attempt < 100; attempt++) {
  try { if ((await fetch('http://127.0.0.1:5190')).ok) break; } catch {}
  if (attempt === 99) { stop(); throw new Error('Vite did not start.'); }
  await new Promise(resolve => setTimeout(resolve, 100));
}
desktop = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, RELAY_DEV_URL: 'http://127.0.0.1:5190' } });
desktop.on('exit', () => { vite.kill(); });
