import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright-core';

// Real production renderer and preload, isolated IPC fixture. No native skills,
// account plugins, user settings or Relay service are read or written.
const root = process.cwd();
const output = resolve('artifacts/loading-2026-11-01'); await mkdir(output, { recursive: true });
const temp = await mkdtemp('/private/tmp/relay-loading-qa-');
const main = join(temp, 'main.cjs');
await writeFile(main, `
const { app, BrowserWindow, ipcMain } = require('electron');
app.setName('Relay Loading QA'); app.setPath('userData', ${JSON.stringify(join(temp, 'data'))});
const snapshot = { agents: [{id:'codex', name:'Codex', available:true,version:'fixture'},{id:'claude',name:'Claude Code',available:true,version:'fixture'}], packages:[],projects:[],collections:[],selectedProjectId:null,scannedAt:new Date().toISOString(),warnings:[] };
const pending = new Map(); let window;
globalThis.qa = {
 phase(phase) { for (const requestId of pending.keys()) window.webContents.send('relay:scan-progress', {requestId,phase}); },
 emit(value) { window.webContents.send('relay:scan-progress', value); },
 complete() { for (const entry of pending.values()) entry.resolve(snapshot); pending.clear(); },
 fail() { for (const entry of pending.values()) entry.reject(new Error('Local inventory unavailable')); pending.clear(); },
 count() { return pending.size; }
};
ipcMain.handle('relay:scan', (_event, _projectId, requestId) => new Promise((resolve,reject) => { pending.set(requestId,{resolve,reject}); window.webContents.send('relay:scan-progress',{requestId,phase:'agents'}); }));
ipcMain.handle('relay:checkAgentUpdates', () => snapshot);
app.whenReady().then(async () => { window = new BrowserWindow({width:1440,height:960,title:'Relay Loading QA — isolated fixture',backgroundColor:'#000',titleBarStyle:'hiddenInset',webPreferences:{preload:${JSON.stringify(join(root, '.electron/preload.cjs'))},contextIsolation:true,nodeIntegration:false,sandbox:true}}); await window.loadFile(${JSON.stringify(join(root, 'dist/index.html'))}); });
app.on('window-all-closed',()=>app.quit());
`);
let app;
const results = { fixture: 'Production renderer + real preload in Electron; scan responses controlled, no user data', checks: [], metrics: {} };
try {
  app = await electron.launch({ args: [main], executablePath: join(root, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron') });
  const page = await app.firstWindow(); const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.getByRole('status').filter({hasText:'Reading agents'}).waitFor();
  assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuenow'), '0');
  await page.screenshot({path:join(output, 'native-reading.png')});
  await app.evaluate(() => globalThis.qa.emit({ requestId:'stale-request',phase:'organizing' }));
  await page.waitForTimeout(80);
  assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuenow'), '0'); results.checks.push('Stale request telemetry ignored');
  await app.evaluate(() => globalThis.qa.emit({requestId:'invalid',phase:'invented'}));
  results.metrics = await page.evaluate(async () => {
    const frames=[]; const longs=[]; let last=performance.now(); const end=last+3200;
    const observer=new PerformanceObserver(items=>longs.push(...items.getEntries().map(e=>e.duration))); observer.observe({type:'longtask',buffered:false});
    await new Promise(resolve=>{function tick(now){frames.push(now-last);last=now;if(now<end)requestAnimationFrame(tick);else resolve();}requestAnimationFrame(tick);});observer.disconnect();
    const sorted=frames.slice(2).sort((a,b)=>a-b);
    return {frames:sorted.length,median:sorted[Math.floor(sorted.length*.5)],p95:sorted[Math.floor(sorted.length*.95)],max:Math.max(...sorted),longTasks:longs,animations:document.getAnimations().length};
  });
  await app.evaluate(() => globalThis.qa.phase('sources'));
  await page.getByRole('status').filter({hasText:'Matching sources'}).waitFor();
  assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuenow'), '1');
  await page.screenshot({path:join(output, 'native-sources.png')});
  await app.evaluate(() => globalThis.qa.phase('organizing'));
  await page.getByRole('status').filter({hasText:'Building your library'}).waitFor();
  assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuenow'), '2');
  results.checks.push('All three actual phases render through native IPC');
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(720,800));
  await page.waitForTimeout(100);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({path:join(output,'native-720.png')}); results.checks.push('720px loading layout has no horizontal overflow');
  await page.emulateMedia({ reducedMotion:'reduce' });
  assert.equal(await page.evaluate(()=>document.getAnimations().length),0);
  await page.screenshot({path:join(output,'native-reduced-motion.png')}); results.checks.push('Reduced motion removes all loading animations');
  await app.evaluate(() => globalThis.qa.fail());
  await page.getByRole('button',{name:'Try again'}).waitFor();
  assert.equal(await page.getByRole('progressbar').count(),0);
  await page.getByRole('button',{name:'Try again'}).click();
  await page.getByRole('status').filter({hasText:'Reading agents'}).waitFor(); results.checks.push('Failure stops progress and retry starts a new scan');
  await app.evaluate(() => globalThis.qa.complete());
  await page.getByRole('button',{name:'Settings',exact:true}).waitFor();
  assert.equal(await page.getByRole('progressbar').count(),0);
  results.checks.push('Successful scan replaces skeleton with usable app');
  assert.deepEqual(errors,[]); results.checks.push('No renderer exceptions');
  await writeFile(join(output,'native-checks.json'), JSON.stringify(results,null,2));
  console.log(JSON.stringify(results,null,2));
} finally { if(app) await app.close(); await rm(temp,{recursive:true,force:true}); }
