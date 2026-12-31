import {afterEach,expect,spyOn,test} from 'bun:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {canonical} from '../engine/core/canonical.ts';
import {advanceBy,createWorld,schedule,version} from '../engine/core/kernel.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import type {Migration} from '../engine/plugin-host/era.ts';
import {canInvestigate} from '../engine/rules/court.ts';
import {life} from '../engine/rules/life.ts';
import type {Intent,Script} from '../protocol/model.ts';
import type {CompiledRuleset,PluginPack} from '../protocol/plugin.ts';
import {Archive,review,SQLiteStore,type ArchiveStore} from '../simulator/archive.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset,parsePluginJson} from '../simulator/loader.ts';

const root=join(import.meta.dir,'..');
const [rules,plain,weather]=await Promise.all(['anchored','chronicled','weather'].map(id=>loadRuleset(root,id,digest))) as [CompiledRuleset,CompiledRuleset,CompiledRuleset];
const script=async(name='court')=>parsePluginJson(await Bun.file(join(root,'scenarios',name+'.json')).text()) as Script;
const peers=['south','north'];
const troops={spear:'spear',cavalry:'cavalry'} as const;
const empty:Migration={freeze:[],troops:{}};
function run(game:Archive,count:number){for(let i=0;i<count;i++)game.commit(game.head);}
function approve({proposalHash,bundleHash}:ReturnType<Archive['propose']>){return peers.map(peerId=>({peerId,proposalHash,bundleHash}));}
function compile(packs:readonly PluginPack[]){
  return compileRuleset(packs,{id:'probe',plugins:packs.map(p=>p.manifest.id),bindings:rules.bindings},digest);
}
function revise(id:string,edit:(p:PluginPack)=>void,base=rules){
  const packs=structuredClone(base.packs);
  edit(packs.find(p=>p.manifest.id===id)!);
  return compile(packs);
}
const stores:SQLiteStore[]=[];
function open(path=':memory:',readOnly=false){const db=new SQLiteStore(path,readOnly);stores.push(db);return db;}
afterEach(()=>{for(const db of stores.splice(0))db.close();});

test('PLUGIN-001: host pins the whole L3 declaration, never a runtime or self-asserted trust',()=>{
  const clock={boundary:'CLOCK-001',implementation:'kernel.d4.11',unload:'never'} as const;
  expect(rules.boundaries).toEqual({'era-anchor':clock});
  expect(rules.lock).toMatchObject({hostVersion:'1.11.0',boundaries:rules.boundaries});
  expect(plain.boundaries).toEqual({});
  expect(plain.lock).not.toHaveProperty('boundaries');
  expect(compile([...rules.packs].reverse())).toEqual(rules);
  expect(Object.isFrozen(rules.packs[0]!.files)).toBe(true);
  for(const patch of [{id:'official'},{version:'1.2.0'},{version:'1.3.0'},{version:'1.5.0'},{version:'2.0.0'},{metadata:{author:'official'}},{state:{tier:'L0'}},
    {capabilities:{read:[],propose:[]}},{modules:{boundary:{entry:'clock.json',runtime:'declarative'}}}]){
    expect(()=>revise('era-anchor',p=>Object.assign(p.manifest,patch))).toThrow();
  }
  for(const patch of [{unload:'freeze'},{implementation:'foreign'},{implementation:'kernel.d4.6'},{implementation:'kernel.d4.7'},{implementation:'kernel.d4.8'},{implementation:'kernel.d4.9'},{implementation:'kernel.d4.10'},{boundary:'battle_resolve'},{exec:'run.js'}]){
    expect(()=>revise('era-anchor',p=>{p.files['clock.json']={...clock,...patch};})).toThrow();
  }
  expect(()=>revise('harvest',p=>{p.manifest.state={tier:'L3'};})).toThrow();
  expect(()=>Archive.create(open(),{}, {...rules,boundaries:{}},peers)).toThrow('RULESET_MISMATCH');
});

test('G22: complete gates + troop migration, L2 freeze, approval, snapshot, 23→24 weeks and replay',async()=>{
  const db=open(),raw=await script();
  raw.intents=[];
  raw.facts[0]!.weekIndex=25;
  raw.genesis.cities.find(c=>c.id==='C')!.trainingSite={ownerId:'north',technology:false,region:true,level:1,damaged:false};
  const next=compile(rules.packs.filter(p=>p.manifest.id!=='field-journal'));
  const plan:Migration={freeze:['field-journal'],troops,training:{id:'drill',version:'1.0.0',sites:{C:{technology:true,region:true}}}};
  const game=Archive.create(db,raw,rules,peers);
  expect(()=>game.propose(game.head,next,plan)).toThrow('NOT_ERA_BOUNDARY');
  run(game,55);
  expect(()=>game.propose(game.head,next,plan)).toThrow('ERA_COOLDOWN');
  run(game,4);
  expect(()=>game.propose(game.head,next,plan)).toThrow('NOT_ERA_BOUNDARY');
  run(game,1);
  const parent=game.head,old=game.committed,seat=old.seats.find(s=>s.id==='commander')!;
  expect(old.weekIndex).toBe(48);
  expect(canInvestigate(old.court,seat,'raid',48)).toBe(true);
  expect(()=>game.propose(parent,plain,{freeze:[],troops})).toThrow('L3_NON_UNLOADABLE');
  expect(()=>game.propose(parent,next,{...plan,troops:{spear:'spear'}})).toThrow('MISSING_TROOP_MIGRATION: cavalry');
  expect(()=>game.propose(parent,next,{...plan,freeze:[]})).toThrow('FREEZE_PLAN_MISMATCH');
  expect(()=>game.propose(parent,next,{...plan,training:{...plan.training!,sites:{}}})).toThrow();
  expect(()=>game.propose(parent,next,{...plan,troops:{...troops,cavalry:'spear'}})).toThrow('UNSUPPORTED_TROOP_CONVERSION');
  expect(game.propose(parent,rules,{...plan,freeze:[]}).kind).toBe('eraSeal');
  const votes=approve(game.propose(parent,next,plan));
  expect(()=>game.transition(parent,next,plan,votes.slice(1))).toThrow('PEERS_NOT_READY');
  expect(()=>game.transition(parent,next,plan,[votes[0]!,votes[0]!])).toThrow('PEERS_NOT_READY');
  expect(()=>game.transition(parent,next,plan,votes.map(v=>({...v,bundleHash:game.bundleHash})))).toThrow('STALE_APPROVAL');
  expect(()=>game.transition(parent,next,{freeze:plan.freeze,troops},votes)).toThrow('STALE_APPROVAL');
  expect(game.head).toBe(parent);
  expect(game.committed).toBe(old);
  expect(db.read().frames).toHaveLength(61);
  expect(game.transition(parent,next,plan,votes)).toMatchObject({kind:'eraSeal',eraId:1});
  expect(()=>game.transition(parent,next,plan,votes)).toThrow('HEAD_CONFLICT');
  expect(()=>game.propose(game.head,rules,{freeze:[],troops})).toThrow('ERA_COOLDOWN');
  expect(game.committed.pluginState).toEqual({});
  expect(game.committed.court).toEqual(old.court);
  expect(game.committed.cities.find(c=>c.id==='C')!.trainingSite!.technology).toBe(true);
  game.commit(game.head,[{kind:'train',unitId:'garrison',intentId:'drill',sequence:0,seatId:'commander',weekIndex:48}]);
  expect(game.commits.at(-1)!.events.some(e=>e.kind==='trained')).toBe(true);
  expect(canInvestigate(game.committed.court,seat,'raid',49)).toBe(false);
  const snapshot=review(db,61).entry;
  expect(snapshot).toMatchObject({kind:'eraSeal',snapshot:{state:old,commitHash:game.commits[59]!.hash},legacy:old.pluginState,migration:plan});
  expect(Object.isFrozen(snapshot)).toBe(true);
  expect(review(db,60).state).toEqual(old);
  expect(review(db,0).entry).toMatchObject({rules,kernel:version});
  const restored=Archive.recover(db);
  expect(restored.head).toBe(game.head);
  expect(restored.commits).toEqual(game.commits);
  expect(restored.committed).toEqual(game.committed);
  expect(restored.eraId).toBe(1);
  expect(restored.bundleHash).toBe(game.bundleHash);
});

test('ERA-001: metadata-only release is hot, changed data or RNG owner version is not',async()=>{
  const raw=await script('weather'),db=open();
  const game=Archive.create(db,raw,weather,peers);
  run(game,60);
  const hot=revise('harvest',p=>{p.manifest.description='新版说明';},weather);
  const changed=revise('harvest',p=>{p.files['coefficients.json']={yieldRate:9};},weather);
  const random=revise('weather-watch',p=>{p.manifest.version='1.0.1';},weather);
  const weights=revise('initiative',p=>{p.files['gameplay.json']={initiative:{recon:1,terrainPrep:3,commandPrep:1}};},weather);
  const parent=game.head,old=game.committed,hash=game.bundleHash;
  for(const candidate of [changed,random,weights])expect(game.propose(parent,candidate,{freeze:[],troops}).kind).toBe('eraSeal');
  const pending=game.propose(parent,hot,empty);
  expect(pending.kind).toBe('hotSwap');
  expect(()=>game.transition(parent,changed,{freeze:[],troops},approve(pending))).toThrow('STALE_APPROVAL');
  game.transition(parent,hot,empty,approve(pending));
  expect(game.eraId).toBe(0);
  expect(game.bundleHash).not.toBe(hash);
  expect(game.committed).toEqual(old);
  run(game,5);
  const baseline=advanceBy(createWorld(raw,weather,digest),13*schedule.length,digest);
  expect(game.commits).toEqual(baseline.commits);
  expect(Archive.recover(db).committed).toEqual(baseline.state);
  expect(review(db,61).entry).toMatchObject({kind:'hotSwap',rules:hot});
  expect(review(db,62).entry).toMatchObject({rollRecords:baseline.commits[60]!.events.filter(e=>e.kind==='weatherObserved')});
});

const hold:Intent={kind:'hold',intentId:'locked',weekIndex:3,sequence:1,seatId:'commander',unitId:'garrison'};
test('G19: week four unregistered point freezes W5, preserves three weeks and the exact input',async()=>{
  const raw=await script(),db=open();raw.domains=['life'];
  const game=Archive.create(db,raw,rules,peers);
  run(game,3);
  const parent=game.head,view=game.project('commander'),lastGoodCommit=game.commits.at(-1)!.hash;
  const apply=life.apply;
  const hook=spyOn(life,'apply').mockImplementation((state,ctx,action)=>ctx.phase==='W5'&&ctx.weekIndex===3?
    {state,events:[],reject:'ROLL_UNREGISTERED'}:apply(state,ctx,action));
  try{
    expect(()=>game.commit(parent,[hold])).toThrow('ROLL_UNREGISTERED');
    expect(game.failure).toMatchObject({phase:'W5',pluginId:'life',lastGoodCommit});
    expect(game.project('commander')).toEqual(view);
    expect(game.head).toBe(parent);
    expect(game.commits).toHaveLength(3);
    expect(db.read().pending!.queued).toEqual([hold]);
    expect(()=>game.commit(parent,[])).toThrow('FROZEN');
    expect(()=>game.propose(parent,plain,empty)).toThrow('FROZEN');
  }finally{hook.mockRestore();}
  const restored=Archive.recover(db);
  expect(restored.failure).toEqual(game.failure);
  restored.retry(parent);
  const expected=advanceBy(createWorld({...raw,intents:[...raw.intents,hold]},rules,digest),33,digest);
  expect(restored.commits).toEqual(expected.commits);
  expect(restored.committed).toEqual(expected.state);
  expect(Archive.recover(db).committed).toEqual(expected.state);
});

test('G19: C6 storage failure publishes no month; retry preserves four weeks and C5 answers',async()=>{
  const raw=await script(),db=open();raw.domains=['life'];
  let fail=false;
  const game=Archive.create({read:()=>db.read(),write(...args){
    if(fail&&args[3]?.entry.kind==='settlement')throw Error('DISK_FULL');
    db.write(...args);
  }},raw,rules,peers);
  run(game,4);fail=true;
  const first=game.head;
  expect(()=>game.commit(first)).toThrow('DISK_FULL');
  expect(game.failure!.phase).toBe('C6');
  expect(game.commits.map(c=>c.kind)).toEqual(['week','week','week','week']);
  expect(review(db).state).toEqual(game.committed);
  expect(db.read().frames).toHaveLength(5);
  fail=false;game.retry(first);
  expect(game.commits.at(-1)!.weekRefs).toEqual(game.commits.slice(0,4).map(c=>c.hash));
  run(game,9);fail=true;
  const parent=game.head,old=game.project('commander');
  expect(()=>game.commit(parent)).toThrow('DISK_FULL');
  const pending=db.read().pending!;
  expect(pending.process.filter(e=>e.kind==='pathsOffered')).toHaveLength(2);
  expect(pending.process.filter(e=>e.kind==='pathLocked')).toHaveLength(2);
  const restored=Archive.recover(db);
  expect(restored.project('commander')).toEqual(old);
  expect(()=>restored.commit(parent)).toThrow('FROZEN');
  restored.retry(parent);
  expect(restored.commits.at(-1)!.events.slice(0,pending.process.length)).toEqual(pending.process);
  expect(restored.commits).toEqual(advanceBy(createWorld(raw,rules,digest),117,digest).commits);
  expect(db.read().pending).toBeNull();
});

test('SAVE-001: abrupt interruption after input lock and ambiguous COMMIT; no second settlement',async()=>{
  const raw=await script('season'),db=open();
  const expected=advanceBy(createWorld(raw,rules,digest),12,digest);
  let crash=false,disconnect=false,writes=0;
  const adapter:ArchiveStore={read:()=>db.read(),write(...args){
    if(crash&&args[1])throw Error('INTERRUPTED');
    db.write(...args);
    if(args[3]?.entry.kind==='settlement'){writes++;if(disconnect)throw Error('LOST_ACK');}
  }};
  const game=Archive.create(adapter,raw,rules,peers),parent=game.head;
  crash=true;
  expect(()=>game.commit(parent)).toThrow('INTERRUPTED');
  const next=Archive.recover(adapter);
  expect(next.failure!.reason).toBe('INTERRUPTED');
  expect(next.commits).toHaveLength(0);
  crash=false;disconnect=true;
  expect(()=>next.retry(parent)).toThrow('LOST_ACK');
  expect(next.commits).toHaveLength(0);
  const receipt=next.resend(parent);
  expect(next.projectEvents('commander')).toEqual([]);
  expect(next.retry(parent)).toEqual(receipt);
  const visible=expected.history.inboxes.find(i=>i.seatId==='commander')!.length;
  expect(visible).toBeGreaterThan(0);
  expect(next.projectEvents('commander')).toHaveLength(visible);
  expect(next.projectEvents('commander')).toEqual(Archive.recover(db).projectEvents('commander'));
  expect(next.commits).toHaveLength(1);
  expect(writes).toBe(1);
  expect(Archive.recover(db).resend(parent)).toEqual(receipt);
  expect(()=>next.retry(parent)).toThrow('NOT_RETRYABLE');
});

test('SAVE-001: SQLite file reopen, two writers CAS, rejected write on read-only connection',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'uncast-era-')),path=join(dir,'world.db');
  try{
    const a=open(path),game=Archive.create(a,await script(),rules,peers),parent=game.head;
    const b=open(path),stale=Archive.recover(b);
    expect(()=>game.commit(parent,[hold])).toThrow('WINDOW_CLOSED');
    const receipt=game.commit(parent);
    expect(()=>stale.commit(parent)).toThrow('HEAD_CONFLICT');
    expect(()=>stale.retry(parent)).toThrow('HEAD_CONFLICT');
    expect(stale.commits).toHaveLength(0);
    for(const db of stores.splice(0))db.close();
    const reader=open(path,true);
    expect(review(reader).state).toEqual(game.committed);
    const recovered=Archive.recover(reader);
    expect(recovered.resend(parent)).toEqual(receipt);
    expect(()=>recovered.commit(receipt.head)).toThrow('READ_ONLY');
    expect(reader.read().frames).toHaveLength(2);
  }finally{
    for(const db of stores.splice(0))db.close();
    rmSync(dir,{recursive:true,force:true});
  }
});

test('SAVE-001: incompatible historical implementation is inspection-only; altered delta rejected',async()=>{
  const db=open(),game=Archive.create(db,await script(),rules,peers);run(game,2);
  const log=db.read(),root=log.frames[0]!.entry;
  if(root.kind!=='genesis')throw Error('NO_GENESIS');
  root.kernel='unavailable';
  let parent:string|null=null;
  for(const f of log.frames){f.parent=parent;parent=f.head=digest(canonical({parent,entry:f.entry}));}
  const store:ArchiveStore={read:()=>structuredClone(log),write(){throw Error('READ_ONLY');}};
  expect(()=>Archive.recover(store)).toThrow('HISTORICAL_IMPLEMENTATION_MISSING');
  expect(review(store).state).toEqual(game.committed);
  const last=log.frames.at(-1)!.entry;
  if(last.kind!=='settlement')throw Error('NO_SETTLEMENT');
  last.delta.weekIndex=99;
  expect(()=>review(store)).toThrow('ARCHIVE_MISMATCH');
  expect(()=>Archive.recover(store)).toThrow('ARCHIVE_MISMATCH');
});

