import assert from 'node:assert/strict';
import test from 'node:test';
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createPackageIdentityResolver } from '../server/package-identity.js';
import type { CatalogSkill } from '../server/catalog.js';
import type { Installation } from '../src/shared/types.js';
const body=(name:string,text='payload')=>`---\nname: ${name}\ndescription: A skill\n---\n${text}`;
async function skill(root:string,folder:string,name:string,text?:string) {const dir=join(root,folder);await mkdir(dir,{recursive:true});await writeFile(join(dir,'SKILL.md'),body(name,text));return join(dir,'SKILL.md');}
const item=(name:string,path:string):Installation=>({id:name,name,path,description:'skill',agent:'codex',scope:'user',enabled:true});
const card=(name:string,repository:string):CatalogSkill=>({id:`${repository.slice(19)}/${name}`,source:repository.slice(19),skillId:name,name,repository,url:`https://skills.sh/${name}`});
const source=(root:string,repository:string)=>({root,repository,revision:'a'.repeat(40),subpath:'',cleanup:async()=>undefined});

test('cold discovery sanitizes names, verifies public candidates and discovers later installs without seeds',async()=>{
 const base=await mkdtemp(join(tmpdir(),'relay-cold-origin-'));
 try {
  const root=join(base,'public');const first=await skill(root,'skills/fancy-tool','Fancy Tool','private local text');
  const copy=join(base,'native','renamed');await cp(join(root,'skills/fancy-tool'),copy,{recursive:true});
  const items=[item('Fancy Tool',join(copy,'SKILL.md'))];let fetches=0;const queries:string[]=[];
  const resolver=createPackageIdentityResolver({home:base,dataDir:join(base,'cache'),catalogSearch:async({query})=>{queries.push(query);return query==='fancy-tool'||query==='later-tool'?[card(query,'https://github.com/example/new-suite')]:[];},sourceFetcher:async()=>{fetches++;return source(root,'https://github.com/example/new-suite');}});
  await resolver.enrich(items,new Map());assert.equal((await resolver.resolve(items,new Map())).get('Fancy Tool')?.repository,'https://github.com/example/new-suite');assert.ok(queries.includes('fancy-tool'));assert.equal(fetches,1);
  await resolver.enrich(items,new Map());assert.equal(fetches,1);
  const later=await skill(root,'skills/later-tool','later-tool');const native=join(base,'native/later-tool');await cp(join(root,'skills/later-tool'),native,{recursive:true});items.push(item('later-tool',join(native,'SKILL.md')));
  await resolver.enrich(items,new Map());assert.equal((await resolver.resolve(items,new Map())).size,2);assert.equal(fetches,2);
  const cache=await readFile(join(base,'cache/package-identity-cache.json'),'utf8');assert.equal(cache.includes('private local text'),false);assert.equal(cache.includes('Fancy Tool'),false);
  assert.equal(await readFile(first,'utf8'),await readFile(items[0]!.path,'utf8'));assert.equal(await readFile(later,'utf8'),await readFile(items[1]!.path,'utf8'));
 }finally{await rm(base,{recursive:true,force:true});}
});

test('a same-name search result alone cannot group a skill, and exact copies from two repositories stay ambiguous',async()=>{
 const base=await mkdtemp(join(tmpdir(),'relay-search-ambiguity-'));
 try{
  const original=await skill(base,'public/skills/tool','tool','public');const changed=await skill(base,'native/tool','tool','local edit');
  const resolver=createPackageIdentityResolver({home:base,dataDir:join(base,'cache'),catalogSearch:async()=>[card('tool','https://github.com/example/first'),card('tool','https://github.com/example/second')],sourceFetcher:async(input)=>source(join(base,'public'),typeof input==='string'?input:input.repository)});
  await resolver.enrich([item('tool',changed)],new Map());assert.equal((await resolver.resolve([item('tool',changed)],new Map())).size,0);
  const ambiguous=(await resolver.resolve([item('copy',original)],new Map())).get('copy');assert.equal(ambiguous?.evidence,'ambiguous');assert.equal(ambiguous?.repository,undefined);assert.equal(ambiguous?.candidates?.length,2);
 }finally{await rm(base,{recursive:true,force:true});}
});

test('historical candidates progress past the history budget without waiting for the repository cache to expire',async()=>{
 const base=await mkdtemp(join(tmpdir(),'relay-history-progress-'));
 try{
  const items:Installation[]=[];let historyCalls=0;
  for(let i=0;i<9;i++){await skill(base,`latest-${i}/skills/tool-${i}`,`tool-${i}`,'new');const path=await skill(base,`old-${i}/skills/tool-${i}`,`tool-${i}`,'old');items.push(item(`tool-${i}`,path));}
  const resolver=createPackageIdentityResolver({home:base,dataDir:join(base,'cache'),catalogSearch:async({query})=>[card(query,`https://github.com/example/${query}`)],historyLookup:async()=>{historyCalls++;return 'b'.repeat(40);},sourceFetcher:async input=>{const repo=typeof input==='string'?input:input.repository;const i=Number(repo.split('-').at(-1));return source(join(base,`${typeof input==='string'?'latest':'old'}-${i}`),repo);}});
  assert.equal(await resolver.enrich(items,new Map()),true);assert.equal((await resolver.resolve(items,new Map())).size,8);
  assert.equal(await resolver.enrich(items,new Map()),false);assert.equal((await resolver.resolve(items,new Map())).size,9);assert.equal(historyCalls,9);
 }finally{await rm(base,{recursive:true,force:true});}
});

test('failed early candidates back off and do not starve a later valid candidate',async()=>{
 const base=await mkdtemp(join(tmpdir(),'relay-failure-progress-'));
 try{
  const items:Installation[]=[];for(let i=0;i<12;i++)items.push(item(`tool-${i}`,await skill(base,`native/tool-${i}`,`tool-${i}`)));
  const calls:string[]=[];
  const resolver=createPackageIdentityResolver({home:base,dataDir:join(base,'cache'),catalogSearch:async({query})=>Array.from({length:3},(_,index)=>card(query,`https://github.com/example/repo-${Number(query.split('-').at(-1))*3+index}`)),sourceFetcher:async input=>{const repo=typeof input==='string'?input:input.repository;calls.push(repo);if(Number(repo.split('-').at(-1))<32)throw new Error('offline');return source(join(base,'native'),repo);}});
  assert.equal(await resolver.enrich(items,new Map()),true);assert.equal(calls.length,32);
  assert.equal(await resolver.enrich(items,new Map()),false);assert.equal(new Set(calls).size,36);assert.equal(calls.length,36);
 }finally{await rm(base,{recursive:true,force:true});}
});

test('native managed system skills share one container only with agent scope, canonical root and marker evidence',async()=>{
 const base=await mkdtemp(join(tmpdir(),'relay-managed-identity-'));
 try{
  const root=join(base,'.codex/skills/.system');const first=await skill(root,'one','one');const second=await skill(root,'two','two');await writeFile(join(root,'.codex-system-skills.marker'),'embedded fingerprint');
  const items=[{...item('one',first),scope:'managed' as const},{...item('two',second),scope:'managed' as const},item('ordinary',first)];
  const resolver=createPackageIdentityResolver({home:base,dataDir:join(base,'cache')});const found=await resolver.resolve(items,new Map());
  assert.equal(found.get('one')?.key,found.get('two')?.key);assert.equal(found.get('one')?.evidence,'managed');assert.equal(found.has('ordinary'),false);
  await rm(join(root,'.codex-system-skills.marker'));assert.equal((await resolver.resolve(items,new Map())).size,0);
 }finally{await rm(base,{recursive:true,force:true});}
});

test('Git-owned private/local skills suppress public name queries and public checkout origins remain candidates only',async()=>{
 const base=await mkdtemp(join(tmpdir(),'relay-private-git-origin-'));
 try{
  const path=await skill(base,'checkout/skills/tool','tool');const git=join(base,'checkout/.git');await mkdir(git);await writeFile(join(git,'config'),'[remote "origin"]\nurl = https://private.example/org/repo\n');let queries=0;
  const resolver=createPackageIdentityResolver({home:base,dataDir:join(base,'cache'),catalogSearch:async()=>{queries++;return[];}});
  await resolver.enrich([item('tool',path)],new Map());assert.equal(queries,0);assert.equal((await resolver.resolve([item('tool',path)],new Map())).size,0);
 }finally{await rm(base,{recursive:true,force:true});}
});

test('one published marketplace plugin mirror normalizes only when all native export payloads match',async()=>{
 const base=await mkdtemp(join(tmpdir(),'relay-marketplace-mirror-'));
 try{
  const root=join(base,'public');const path=await skill(root,'.agents/skills/tool','tool');await cp(join(root,'.agents/skills/tool'),join(root,'plugins/kit/skills/tool'),{recursive:true});await mkdir(join(root,'plugins/kit/.claude-plugin'));await writeFile(join(root,'plugins/kit/.claude-plugin/plugin.json'),JSON.stringify({name:'kit'}));
  const copy=join(base,'native/tool');await cp(join(root,'.agents/skills/tool'),copy,{recursive:true});
  const resolver=createPackageIdentityResolver({home:base,dataDir:join(base,'cache'),sourceFetcher:async()=>source(root,'https://github.com/example/marketplace')});
  await resolver.enrich([item('tool',join(copy,'SKILL.md'))],new Map([['candidate',{repository:'https://github.com/example/marketplace',subpath:''}]]));
  assert.equal((await resolver.resolve([item('tool',join(copy,'SKILL.md'))],new Map())).get('tool')?.memberKey,'source:https://github.com/example/marketplace#skills/tool');
  assert.equal(await readFile(path,'utf8'),await readFile(join(copy,'SKILL.md'),'utf8'));
 }finally{await rm(base,{recursive:true,force:true});}
});

test('pinned references skipped at the checkout budget remain pending for the following pass',async()=>{
 const base=await mkdtemp(join(tmpdir(),'relay-pinned-progress-'));
 try{
  const root=join(base,'public');await mkdir(root);const known=new Map<string,{repository:string;subpath:string;revision?:string}>();
  for(let i=0;i<31;i++)known.set(`normal-${i}`,{repository:`https://github.com/example/repo-${i}`,subpath:''});
  for(let i=0;i<3;i++)known.set(`pin-${i}`,{repository:'https://github.com/example/pinned',subpath:'',revision:String(i).repeat(40)});
  const refs:string[]=[];const resolver=createPackageIdentityResolver({home:base,dataDir:join(base,'cache'),sourceFetcher:async input=>{if(typeof input!=='string'&&input.trackingRef)refs.push(input.trackingRef);return source(root,typeof input==='string'?input:input.repository);}});
  assert.equal(await resolver.enrich([],known),true);assert.equal(refs.length,0);assert.equal(await resolver.enrich([],known),false);assert.equal(refs.length,3);
 }finally{await rm(base,{recursive:true,force:true});}
});

test('forks normalize only with a matching upstream payload; unrelated copies remain explicit candidates',async()=>{
 const base=await mkdtemp(join(tmpdir(),'relay-fork-source-'));
 try{
  const root=join(base,'public');const path=await skill(root,'skills/tool','tool');const items=[item('tool',path)];
  const fork='https://github.com/example/fork';const original='https://github.com/example/original';
  const resolver=createPackageIdentityResolver({home:base,dataDir:join(base,'cache'),catalogSearch:async()=>[card('tool',fork),card('tool',original)],repositoryUpstream:async()=>original,sourceFetcher:async input=>source(root,typeof input==='string'?input:input.repository)});
  await resolver.enrich(items,new Map());assert.equal((await resolver.resolve(items,new Map())).get('tool')?.repository,original);
  const changed=await skill(base,'fork-only/skills/tool','tool','fork-only payload');const old=await skill(base,'original-only/skills/tool','tool','different original');
  const second=createPackageIdentityResolver({home:base,dataDir:join(base,'cache2'),catalogSearch:async()=>[card('tool',fork),card('tool',original)],repositoryUpstream:async()=>original,sourceFetcher:async input=>{const repo=typeof input==='string'?input:input.repository;return source(join(base,repo===fork?'fork-only':'original-only'),repo);}});
  await second.enrich([item('tool',changed)],new Map());assert.equal((await second.resolve([item('tool',changed)],new Map())).get('tool')?.repository,fork);assert.notEqual(await readFile(old,'utf8'),await readFile(changed,'utf8'));
 }finally{await rm(base,{recursive:true,force:true});}
});
