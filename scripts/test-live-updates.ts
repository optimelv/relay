import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, appendFile, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { createHub } from '../server/hub.js';
import { createAgentsAdapter } from '../server/agents.js';
import { gitTreeHash } from '../server/files.js';
import { fetchSource } from '../server/github.js';

assert.equal(process.platform, 'darwin');
const old = 'a90fee48240f0c8eaa7c88d310f54b5c57ad2135';
const source = 'https://github.com/vercel-labs/agent-skills/tree/main/skills/react-view-transitions';
const root = await mkdtemp('/private/tmp/relay-live-updates-');
const home = join(root, 'home');
const agents = ['codex', 'claude'] as const;
let hub: Awaited<ReturnType<typeof createHub>> | undefined;
try {
  const cleanEnv = { HOME: home, CODEX_HOME: join(home,'.codex'), CLAUDE_CONFIG_DIR: join(home,'.claude'), TMPDIR: root, XDG_STATE_HOME: join(root,'state'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' };
  for (const key of Object.keys(process.env)) delete process.env[key];
  Object.assign(process.env, cleanEnv);
  await Promise.all([cleanEnv.CODEX_HOME,cleanEnv.CLAUDE_CONFIG_DIR].map(path=>mkdir(path,{recursive:true})));
  const create = (seed=false) => createHub({
    home, dataDir: join(root,'data'), agents: createAgentsAdapter({home}),
    catalogSearch: async()=>[], repositorySearch: async()=>[], historyLookup: async()=>undefined,
    // Only the starting revision is controlled. Restart without a fetch override before any checks.
    ...(seed ? {sourceFetcher: async (input, staging) => {
      assert.equal(input, source);
      return { ...await fetchSource(source.replace('/main/', '/' + old + '/'), staging), trackingRef:'main' };
    }} : {})
  });
  hub = await create(true);
  const start = await hub.scan();
  assert.ok(start.agents.every(a=>a.available), JSON.stringify(start.agents));
  const targets = [];
  for (const agent of agents) {
    const plan = await hub.previewInstall({url:source, agent, scope:'user'});
    assert.equal(plan.revision,old);
    assert.ok(plan.canApply && plan.items?.length===1 && !plan.items[0].conflict);
    const result = await hub.applyPlan(plan.id,[plan.items[0].id]);
    const entry = result.snapshot.packages.flatMap(p=>p.installations).find(i=>i.agent===agent && i.name===plan.items![0].name);
    assert.ok(entry && entry.path.startsWith(home+'/'));
    targets.push({agent, id:entry.id, path:entry.path, hash:await gitTreeHash(dirname(entry.path))});
    console.log(agent,'installed public snapshot',old);
  }
  await hub.dispose(); hub = undefined;
  hub = await create();
  const checked = await hub.checkUpdates();
  for (const {agent, id, path, hash} of targets) {
    const directory=dirname(path);
    assert.equal(checked.packages.flatMap(p=>p.installations).find(i=>i.id===id)?.updateState,'available');
    const update=()=>hub!.previewAction({installationId:id,action:'update'});
    const preview=await update();
    assert.ok(preview.canApply && preview.changes?.length && !preview.localModified);
    assert.notEqual(preview.revision,old);
    const applied=await hub.applyPlan(preview.id);
    const next=await gitTreeHash(directory);
    assert.notEqual(next,hash);
    assert.ok(applied.undoId);
    console.log(agent,'detected and updated to live revision',preview.revision);
    await hub.undo(applied.undoId);
    assert.equal(await gitTreeHash(directory),hash);
    const redo=await update();
    assert.ok(redo.canApply);
    await hub.applyPlan(redo.id);
    assert.equal(await gitTreeHash(directory),next);
    console.log(agent,'undo and reapply verified by Git tree hash');
  }
  const fresh=await hub.checkUpdates();
  for (const {agent,id,path} of targets) {
    assert.equal(fresh.packages.flatMap(p=>p.installations).find(i=>i.id===id)?.updateState,'current');
    await appendFile(path,'\nLocal test edit\n');
    const before = await readFile(path);
    const conflict=await hub.previewAction({installationId:id,action:'update'});
    assert.ok(conflict.localModified && !conflict.canApply);
    assert.deepEqual(await readFile(path),before);
    console.log(agent,'current after recheck, local edits protected');
  }
} finally {
  await hub?.dispose();
  await rm(root,{recursive:true,force:true});
}
