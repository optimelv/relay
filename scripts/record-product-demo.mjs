import { resolve } from 'node:path';
process.env.PLAYWRIGHT_BROWSERS_PATH ||= resolve('node_modules/.cache/relay-demo-playwright');
const { chromium } = await import('playwright-core');
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const out='artifacts/product-demo-2026-11-01';
mkdirSync(out,{recursive:true});
const dir=mkdtempSync(join(tmpdir(),'relay-demo-video-'));
const b=await chromium.launch({channel:'chrome'});
const c=await b.newContext({viewport:{width:1000,height:508},recordVideo:{dir,size:{width:1000,height:508}}});
const p=await c.newPage();
await p.addInitScript(()=>{
  window.__relayDemoRecording={frames:[],marks:[],tasks:[]};
  new MutationObserver(records=>{for(const r of records){const e=r.target;if(e instanceof HTMLElement&&e.classList.contains('ss-stage'))window.__relayDemoRecording.marks.push({mark:e.dataset.mark,t:performance.now()});}}).observe(document,{subtree:true,attributes:true,attributeFilter:['data-mark']});
  const frame=t=>{if(document.querySelector('.ss-stage'))window.__relayDemoRecording.frames.push(t);requestAnimationFrame(frame);};requestAnimationFrame(frame);
  try{new PerformanceObserver(list=>window.__relayDemoRecording.tasks.push(...list.getEntries().map(e=>({t:e.startTime,ms:e.duration})))).observe({entryTypes:['longtask']});}catch{}
});
await p.goto('http://127.0.0.1:5240/?view=relay-demo&scene=1');
await p.waitForTimeout(14500);
const raw=await p.evaluate(()=>window.__relayDemoRecording);
const intervals=raw.frames.slice(1).map((t,i)=>t-raw.frames[i]).filter(x=>x>0);
const sorted=[...intervals].sort((a,b)=>a-b);
const quantile=q=>sorted[Math.floor((sorted.length-1)*q)];
const starts=raw.marks.filter(m=>m.mark==='library');
const report={browser:await b.version(),viewport:{width:1000,height:508},mode:'real-time headless Chrome with video recording; no Stageshow film instrument',frames:raw.frames.length,medianMs:quantile(.5),p95Ms:quantile(.95),maxMs:Math.max(...intervals),over33ms:intervals.filter(x=>x>33.5).length,loopMs:starts.length>1?starts[1].t-starts[0].t:null,marks:raw.marks,longTasks:raw.tasks};
writeFileSync(out+'/live-playback.json',JSON.stringify(report,null,2)+'\n');
const video=p.video();await c.close();await video.saveAs(out+'/relay-demo-recording.webm');await b.close();rmSync(dir,{recursive:true});
console.log(JSON.stringify(report,null,2));
