import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { runInNewContext } from 'node:vm';
import { readFile, realpath } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { accountFixtureStages, makeAccountSnapshot, fixtureStates, longError, makePlan, makeSnapshot } from '../tests/fixtures/break-ui-data.ts';

// Same built-renderer/bridge boundary as browser-preview.ts, with no native client.
const port = Number(process.env.RELAY_BREAK_UI_PORT || 5196);
assert(Number.isInteger(port) && port >= 1024 && port <= 65535);
const root = await realpath('dist');
function bridge(state, zoom = false, notify = false, previewError = false, passive = false) {
  return `let snapshot=${JSON.stringify(makeSnapshot(state))}; const plan=${JSON.stringify(makePlan(state))}; const failure=${JSON.stringify(longError)};
  const accountStages=${JSON.stringify(state === 'account' ? accountFixtureStages.map(stage => makeAccountSnapshot(stage)) : [])}; let accountScanIndex=-1;
  const updateFixture=${state === 'updates'}; const pendingUpdates=new Set(snapshot.packages.flatMap(pack=>pack.installations.filter(item=>['available','modified'].includes(item.updateState??pack.updateState)&&item.source&&item.scope==='user').map(item=>item.id)));
  const updatePlans=new Map(); let updateSequence=0, latestUndo;
  const clone=value=>JSON.parse(JSON.stringify(value));
  function previewUpdate(input){
    const pack=snapshot.packages.find(pack=>pack.installations.some(item=>item.id===input.installationId));
    const installation=pack?.installations.find(item=>item.id===input.installationId);
    if(!installation)throw new Error('Unknown fixture installation.');
    if(input.action==='adopt'){
      if(!installation.adoptableSource||installation.source)throw new Error('This fixture has no verified external source.');
      const id='fixture-adopt-plan-'+(++updateSequence),review={id,kind:'adopt',agent:installation.agent,title:'Record source for '+installation.name,summary:'Isolated verified-receipt fixture: record update metadata. Installed skill files stay in place.',scopeLabel:installation.path,revision:installation.adoptableSource.revision,canApply:true,warnings:[],changes:[]};
      updatePlans.set(id,{review,installationId:installation.id});return clone(review);
    }
    if(input.action!=='update')throw new Error('Update fixture supports update actions only.');
    if(!installation.source||installation.scope!=='user'||installation.staleAt)throw new Error('This fixture installation has no editable update source.');
    if(!pendingUpdates.has(installation.id))throw new Error('This fixture installation is already current.');
    const modified=(installation.updateState??pack.updateState)==='modified'; const id='fixture-update-plan-'+(++updateSequence);
    const review={id,kind:'update',agent:installation.agent,title:'Update '+installation.name+' · '+(installation.agent==='codex'?'Codex':'Claude Code'),summary:'Isolated fixture: review only this installation. No native files or network are accessed.',scopeLabel:'Personal · '+(installation.agent==='codex'?'Codex':'Claude Code'),revision:'2'.repeat(40),canApply:!modified,localModified:modified,warnings:modified?['Fixture local edits are preserved; this update cannot be applied.']:[],changes:[{path:installation.path,status:'modified',before:'# '+installation.name+'\\n\\nReview workflow steps.\\n',after:'# '+installation.name+'\\n\\nReview workflow steps and verify the result.\\n'}]};
    updatePlans.set(id,{review,installationId:installation.id});return clone(review);
  }
  function applyUpdate(id){
    const entry=updatePlans.get(id);if(!entry||!entry.review.canApply)throw new Error('Unknown, discarded or blocked fixture update plan.');
    if(entry.review.kind==='adopt'){
      const before=clone(snapshot),pendingBefore=[...pendingUpdates];
      snapshot={...snapshot,packages:snapshot.packages.map(pack=>({...pack,installations:pack.installations.map(item=>{if(item.id!==entry.installationId)return item;const {adoptableSource,...rest}=item;return {...rest,source:adoptableSource}})}))};
      pendingUpdates.add(entry.installationId);updatePlans.clear();latestUndo={id:'fixture-adopt-undo-'+(++updateSequence),snapshot:before,pending:pendingBefore};
      return {snapshot:clone(snapshot),message:'Fixture source recorded. Skill files unchanged.',undoId:latestUndo.id};
    }
    if(!pendingUpdates.has(entry.installationId))throw new Error('Fixture update plan is no longer current.');
    const before=clone(snapshot), pendingBefore=[...pendingUpdates];pendingUpdates.delete(entry.installationId);
    snapshot={...snapshot,packages:snapshot.packages.map(pack=>{const installations=pack.installations.map(item=>item.id===entry.installationId?{...item,updateState:'current',source:{...item.source,revision:'2'.repeat(40)}}:item);const states=installations.map(item=>item.updateState??pack.updateState);return {...pack,installations,updateState:states.includes('modified')?'modified':states.includes('available')?'available':states.every(state=>state==='current')?'current':'unknown'}})};
    updatePlans.clear();latestUndo={id:'fixture-update-undo-'+(++updateSequence),snapshot:before,pending:pendingBefore};
    return {snapshot:clone(snapshot),message:'Fixture updated one installation. No native files were changed.',undoId:latestUndo.id};
  }
  function undoUpdate(id){if(!latestUndo||id!==latestUndo.id)throw new Error('Unknown fixture undo operation.');snapshot=latestUndo.snapshot;pendingUpdates.clear();for(const installationId of latestUndo.pending)pendingUpdates.add(installationId);latestUndo=undefined;updatePlans.clear();return {snapshot:clone(snapshot),message:'Fixture update undone. Previous installation state restored.'}}
  let libraryChanged, failBackgroundScan=false, scanned=false, requestedProjectId=null, switchNotified=false, passivePending=0, projectPending=0;
  function updateStatus(){const status=document.getElementById('fixture-scan-status');if(status)status.textContent=projectPending?'Project scan pending':passivePending?'Passive scan pending':'Fixture scan idle'}
  async function scan(projectId){
    if(failBackgroundScan){failBackgroundScan=false;throw new Error('Fixture background scan unavailable.')}
    const selectedProjectId=projectId||null;
    if(accountStages.length){accountScanIndex=Math.min(accountScanIndex+1,accountStages.length-1);snapshot=accountStages[accountScanIndex]}
    if(${passive}){
      if(!scanned){scanned=true;requestedProjectId=selectedProjectId;setTimeout(()=>libraryChanged?.(),1000)}
      else if(selectedProjectId!==requestedProjectId){
        requestedProjectId=selectedProjectId;
        if(!switchNotified){switchNotified=true;setTimeout(()=>libraryChanged?.(),100)}
        projectPending++;updateStatus();
        try{await new Promise(resolve=>setTimeout(resolve,500))}finally{projectPending--;updateStatus()}
      }else{
        passivePending++;updateStatus();
        try{await new Promise(resolve=>setTimeout(resolve,6000))}finally{passivePending--;updateStatus()}
      }
    }
    return {...snapshot,selectedProjectId};
  }
  if(${zoom})document.documentElement.style.zoom='2'; window.relay=Object.freeze({ onLibraryChanged:(callback)=>{libraryChanged=callback;return()=>{if(libraryChanged===callback)libraryChanged=undefined}}, scan, chooseProject:async()=>({...snapshot,selectedProjectId:'fixture-project'}), createCollection:async(name)=>({...snapshot,collections:[...snapshot.collections,{id:'fixture-created',name,packageIds:[]}]}), assignCollection:async()=>snapshot,
  searchSkills:async()=>[],previewInstall:async(input)=>{if(input.url.endsWith('/error'))throw new Error(failure);return plan;}, previewNativePlugin:async()=>({...plan,kind:'plugin'}), previewAccountPlugin:async()=>({...plan,kind:'plugin',items:undefined,accountDetails:{pluginId:'customer-feedback-enterprise-onboarding@northwind-industries-platform-engineers-marketplace',developer:'Aleksandra Wiśniewska-Kowalczyk — Multilingual Platform Engineering',scheduledTasks:1284,skills:['customer-feedback-enterprise-onboarding-workflows-and-multilingual-accessibility-automation'],hooks:[],apps:['enterprise-onboarding-dashboard'],mcpServers:['customer-feedback-enterprise-onboarding-workflows-and-multilingual-accessibility-automation'],undo:failure}}),previewAction:async(input)=>{if(updateFixture)return previewUpdate(input);if(${previewError})throw new Error(failure);return {...plan,kind:input.action}},applyPlan:async(id)=>{if(updateFixture)return applyUpdate(id);if(${notify})setTimeout(()=>{failBackgroundScan=true;libraryChanged?.()},50);throw new Error(failure)},discardPlan:async(id)=>{updatePlans.delete(id)},undo:async(id)=>updateFixture?undoUpdate(id):({snapshot,message:'Fixture only.'}),checkUpdates:async()=>snapshot,checkAgentUpdates:async()=>snapshot,previewAgentUpdate:async()=>({...plan,kind:'agent-update',items:undefined,title:'Update Codex',currentVersion:'0.160.0',latestVersion:'0.162.1',installer:'npm',command:'Fixture only; no executable runs.'}),configureSourceLookup:async(enabled)=>{snapshot={...snapshot,publicSourceLookup:enabled};return clone(snapshot)},configureUpdates:async()=>snapshot,runAutomaticUpdates:async()=>snapshot});
  addEventListener('DOMContentLoaded',()=>{const toggle=document.createElement('nav');toggle.ariaLabel='Break UI fixture data';toggle.style.cssText='position:fixed;z-index:10000;bottom:8px;left:50%;transform:translateX(-50%);display:flex;gap:2px;padding:4px;background:#777;color:#111;border-radius:7px;font:12px system-ui;max-width:98vw';for(const value of ${JSON.stringify(fixtureStates)}){const link=document.createElement('a');link.href='/?data='+value;link.textContent=({demo:'Demo data',worst:'Worst case',empty:'Empty',one:'One','1000':'1,000 rows',account:'Account recovery',updates:'Update workflow'})[value];link.style.cssText='padding:6px 9px;border-radius:4px;white-space:nowrap;color:#111;text-decoration:none;background:'+(value===${JSON.stringify(state)}?'#fff':'#bbb');toggle.append(link)}if(${passive}){const status=document.createElement('span');status.id='fixture-scan-status';status.setAttribute('role','status');status.style.cssText='padding:6px 9px;white-space:nowrap;background:#fff';toggle.append(status)}document.body.append(toggle);if(${passive})updateStatus()});`;
}
const server = createServer((request, response) => {
  response.setHeader('Cache-Control', 'no-store'); response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  void (async () => {
    if (request.headers.host !== `127.0.0.1:${port}` || request.method !== 'GET' || (request.headers.origin && request.headers.origin !== `http://127.0.0.1:${port}`)) { response.writeHead(403); response.end('Loopback GET only'); return; }
    const url = new URL(request.url || '/', `http://127.0.0.1:${port}`); const path = decodeURIComponent(url.pathname); const state = fixtureStates.includes(url.searchParams.get('data')) ? url.searchParams.get('data') : 'demo';
    if (path === '/break-ui-bridge.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(bridge(state,url.searchParams.get('zoom')==='2',url.searchParams.get('notify')==='1',url.searchParams.get('preview-error')==='1',url.searchParams.get('passive')==='1')); return; }
    if (path !== '/' && !path.startsWith('/assets/')) { response.writeHead(404); response.end('Not found'); return; }
    const file = await realpath(join(root, path === '/' ? 'index.html' : path)); const subpath = relative(root, file);
    if (subpath === '..' || subpath.startsWith(`..${sep}`) || subpath.startsWith('/')) throw new Error('Invalid asset path');
    response.setHeader('Content-Type', ({ html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',woff2:'font/woff2' })[file.split('.').pop()] || 'application/octet-stream');
    const contents = await readFile(file); response.end(path === '/' ? contents.toString().replace('<script type="module"', `<script src="/break-ui-bridge.js?data=${state}${url.searchParams.get('zoom')==='2'?'&zoom=2':''}${url.searchParams.get('notify')==='1'?'&notify=1':''}${url.searchParams.get('preview-error')==='1'?'&preview-error=1':''}${url.searchParams.get('passive')==='1'?'&passive=1':''}"></script><script type="module"`).replace('<title>Relay</title>', '<title>Relay · Break UI fixtures</title>') : contents);
  })().catch(() => { if (!response.headersSent) response.writeHead(404); response.end('Not found'); });
});
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
if (process.argv.includes('--self-check')) {
  const cloneForCheck=value=>JSON.parse(JSON.stringify(value));
  for (const state of fixtureStates) { assert.equal((await fetch(`http://127.0.0.1:${port}/?data=${state}`)).status, 200); const snapshot = makeSnapshot(state); assert.equal(snapshot.packages.length, ({demo:12,worst:8,empty:0,one:1,'1000':1000,account:2,updates:5})[state]); assert(new Set(snapshot.packages.map(pack=>pack.id)).size === snapshot.packages.length); assert(makePlan(state).items.length === ({demo:2,worst:8,empty:0,one:1,'1000':1000,account:8,updates:8})[state]); }
  const accountWindow={};runInNewContext(bridge('account'),{window:accountWindow,addEventListener:()=>{}});
  const fresh=await accountWindow.relay.scan();const stale=await accountWindow.relay.scan();const recovered=await accountWindow.relay.scan();const removed=await accountWindow.relay.scan();
  const accountInstall=snapshot=>snapshot.packages.find(pack=>pack.id==='fixture-account-package')?.installations[0];
  assert.equal(fresh.codexAccountInventory.status,'fresh');assert.equal(accountInstall(fresh).enabled,true);
  assert.equal(stale.codexAccountInventory.status,'stale');assert.equal(accountInstall(stale).enabled,null);assert.equal(accountInstall(stale).mode,undefined);
  assert.equal(accountInstall(stale).staleAt,fresh.codexAccountInventory.confirmedAt);assert.notEqual(accountInstall(stale).staleAt,stale.scannedAt);assert.equal(stale.marketplaces[0].staleAt,accountInstall(stale).staleAt);
  assert.equal(recovered.codexAccountInventory.status,'fresh');assert.equal(accountInstall(recovered).staleAt,undefined);assert.equal(accountInstall(recovered).enabled,false);
  assert.equal(removed.codexAccountInventory.status,'fresh');assert.equal(accountInstall(removed),undefined);assert.equal(removed.marketplaces[0].installedPluginCount,0);assert.equal(removed.packages[0].id,'fixture-package-2');
  const updatesWindow={};runInNewContext(bridge('updates'),{window:updatesWindow,addEventListener:()=>{}});
  const updates=updatesWindow.relay, firstId='fixture-update-workflow-review-codex', secondId='fixture-update-workflow-review-claude';
  await assert.rejects(updates.previewAction({installationId:'missing',action:'update'}),/Unknown fixture installation/);
  await assert.rejects(updates.previewAction({installationId:firstId,action:'remove'}),/update actions only/);
  await assert.rejects(updates.previewAction({installationId:'fixture-update-source-match-claude',action:'update'}),/no editable update source/);
  const blocked=await updates.previewAction({installationId:'fixture-update-local-notes-codex',action:'update'});assert.equal(blocked.canApply,false);assert.equal(blocked.localModified,true);await assert.rejects(updates.applyPlan(blocked.id),/blocked fixture update plan/);
  const discarded=await updates.previewAction({installationId:firstId,action:'update'});await updates.discardPlan(discarded.id);await assert.rejects(updates.applyPlan(discarded.id),/discarded/);
  assert.equal((await updates.scan()).packages[0].installations[0].source.revision,'1'.repeat(40));
  const initialPlan=await updates.previewAction({installationId:firstId,action:'update'});const initialApplied=await updates.applyPlan(initialPlan.id);const initialUndo=await updates.undo(initialApplied.undoId);
  assert.equal(initialUndo.snapshot.packages[0].updateState,'available');assert(initialUndo.snapshot.packages[0].installations.every(item=>item.source.revision==='1'.repeat(40)));
  await assert.rejects(updates.undo(initialApplied.undoId),/Unknown fixture undo/);
  const reviewed=await updates.previewAction({installationId:firstId,action:'update'});
  assert.equal(reviewed.agent,'codex');assert.equal(reviewed.kind,'update');assert.equal(reviewed.changes.length,1);assert.equal(reviewed.changes[0].path,'/fixture/relay/codex/skills/workflow-review/SKILL.md');assert.match(reviewed.changes[0].after,/\n/);assert.equal(reviewed.canApply,true);
  const applied=await updates.applyPlan(reviewed.id);assert.equal(applied.snapshot.packages[0].updateState,'available');assert.equal(applied.snapshot.packages[0].installations[0].source.revision,'2'.repeat(40));assert.equal(applied.snapshot.packages[0].installations[1].source.revision,'1'.repeat(40));assert.equal(applied.snapshot.packages[0].installations[0].updateState,'current');assert.equal(applied.snapshot.packages[0].installations[1].updateState,'available');
  assert.equal((await updates.scan()).packages[0].installations[0].source.revision,'2'.repeat(40));
  await assert.rejects(updates.previewAction({installationId:firstId,action:'update'}),/already current/);
  const secondPlan=await updates.previewAction({installationId:secondId,action:'update'});assert.equal(secondPlan.agent,'claude');const secondApplied=await updates.applyPlan(secondPlan.id);assert.equal(secondApplied.snapshot.packages[0].updateState,'current');
  await assert.rejects(updates.undo(applied.undoId),/Unknown fixture undo/);
  const undone=await updates.undo(secondApplied.undoId);assert.match(undone.message,/Previous installation state restored/);assert.equal(undone.snapshot.packages[0].updateState,'available');assert.equal(undone.snapshot.packages[0].installations[1].source.revision,'1'.repeat(40));assert.equal(undone.snapshot.packages[0].installations[0].source.revision,'2'.repeat(40));
  const finalPlan=await updates.previewAction({installationId:secondId,action:'update'});const finalApplied=await updates.applyPlan(finalPlan.id);const finalUndo=await updates.undo(finalApplied.undoId);assert.equal(finalUndo.snapshot.packages[0].updateState,'available');
  const mixedPlan=await updates.previewAction({installationId:'fixture-update-local-notes-claude',action:'update'});assert.equal(mixedPlan.canApply,true);const mixedApplied=await updates.applyPlan(mixedPlan.id);assert.equal(mixedApplied.snapshot.packages[1].updateState,'modified');assert.equal(mixedApplied.snapshot.packages[1].installations[0].updateState,'modified');assert.equal(mixedApplied.snapshot.packages[1].installations[1].updateState,'current');const mixedUndo=await updates.undo(mixedApplied.undoId);assert.equal(mixedUndo.snapshot.packages[1].installations[1].updateState,'available');
  const externalId='fixture-update-source-match-claude';
  const externalBefore=cloneForCheck((await updates.scan()).packages.find(pack=>pack.id==='fixture-update-matched').installations[0]);
  const adoption=await updates.previewAction({installationId:externalId,action:'adopt'});assert.equal(adoption.kind,'adopt');assert.equal(adoption.changes.length,0);assert.equal(adoption.canApply,true);
  const adopted=await updates.applyPlan(adoption.id);const externalAfter=adopted.snapshot.packages.find(pack=>pack.id==='fixture-update-matched').installations[0];
  assert.deepEqual(cloneForCheck(externalAfter.source),externalBefore.adoptableSource);assert.equal(externalAfter.adoptableSource,undefined);assert.equal(externalAfter.path,externalBefore.path);assert.equal(externalAfter.name,externalBefore.name);assert.equal(externalAfter.description,externalBefore.description);
  const adoptionUndo=await updates.undo(adopted.undoId);assert.deepEqual(cloneForCheck(adoptionUndo.snapshot.packages.find(pack=>pack.id==='fixture-update-matched').installations[0]),externalBefore);
  assert.equal((await updates.configureSourceLookup(true)).publicSourceLookup,true);assert.equal((await updates.configureSourceLookup(false)).publicSourceLookup,false);
  const timers=[]; const window={};
  runInNewContext(bridge('worst',false,true,true), {window,addEventListener:()=>{},setTimeout:(callback,delay)=>{assert.equal(delay,50);timers.push(callback)}});
  let notifications=0; const unsubscribe=window.relay.onLibraryChanged(()=>{notifications++});
  await assert.rejects(window.relay.previewAction({action:'remove'}), error=>error.message===longError);
  await assert.rejects(window.relay.applyPlan(), error=>error.message===longError);
  assert.equal(notifications,0); assert.equal(timers.length,1); timers.shift()(); assert.equal(notifications,1);
  await assert.rejects(window.relay.scan(), /Fixture background scan unavailable\./);
  assert.equal((await window.relay.scan()).packages.length,8); unsubscribe();
  const normalWindow={}; runInNewContext(bridge('demo'), {window:normalWindow,addEventListener:()=>{}});
  await assert.rejects(normalWindow.relay.applyPlan(), error=>error.message===longError);
  assert.equal((await normalWindow.relay.scan()).packages.length,12);
  const passiveWindow={}; const passiveTimers=[]; const events=[]; const scanStatus={textContent:'Fixture scan idle'};
  runInNewContext(bridge('demo',false,false,false,true), {window:passiveWindow,document:{getElementById:id=>{assert.equal(id,'fixture-scan-status');return scanStatus}},addEventListener:()=>{},setTimeout:(callback,delay)=>passiveTimers.push({callback,delay})});
  const runTimer=delay=>{const index=passiveTimers.findIndex(timer=>timer.delay===delay);assert.notEqual(index,-1);passiveTimers.splice(index,1)[0].callback()};
  let background;
  passiveWindow.relay.onLibraryChanged(()=>{events.push('notification');if(events.length===2)background=passiveWindow.relay.scan(null).then(result=>{events.push('passive:'+result.selectedProjectId);return result})});
  const initial=await passiveWindow.relay.scan(null);events.push('initial:'+initial.selectedProjectId);
  assert.deepEqual(passiveTimers.map(timer=>timer.delay),[1000]);runTimer(1000);
  assert.deepEqual(passiveTimers.map(timer=>timer.delay),[6000]);assert.equal(scanStatus.textContent,'Passive scan pending');
  const explicit=passiveWindow.relay.scan('fixture-project').then(result=>{events.push('explicit:'+result.selectedProjectId);return result});
  assert.deepEqual(passiveTimers.map(timer=>timer.delay),[6000,100,500]);assert.equal(scanStatus.textContent,'Project scan pending');runTimer(100);
  assert.deepEqual(events,['initial:null','notification','notification']);
  runTimer(500);assert.equal((await explicit).selectedProjectId,'fixture-project');assert.equal(scanStatus.textContent,'Passive scan pending');
  runTimer(6000);assert.equal((await background).selectedProjectId,null);assert.equal(scanStatus.textContent,'Fixture scan idle');
  assert.deepEqual(events,['initial:null','notification','notification','explicit:fixture-project','passive:null']);
  assert.equal(passiveTimers.length,0);
  const optionalPage=await (await fetch(`http://127.0.0.1:${port}/?notify=1&preview-error=1&passive=1`)).text();
  assert.match(optionalPage, /break-ui-bridge\.js\?data=demo&notify=1&preview-error=1&passive=1/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/relay`, { method:'POST' })).status, 403); assert.equal((await fetch(`http://127.0.0.1:${port}/missing.js`)).status, 404); await new Promise(resolve=>server.close(resolve)); console.log('Break UI self-check passed: seven fixture counts, per-installation update preview/apply/discard/undo, verified source adoption/apply/undo, public lookup setting and fresh/stale/recovered/removed account scans, unique package IDs, loopback renderer, rejected mutations, missing assets, optional preview errors, one passive refresh failure and passive/project-switch timing and IDs.');
} else console.log(`Relay Break UI fixture lab: http://127.0.0.1:${port}/?data=demo\nExisting dist renderer; no native service, store or account is connected. Stop with Ctrl-C.`);
