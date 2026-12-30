import {beforeAll,expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {Script} from '../protocol/model.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {Room,parseRoomRequest} from '../engine/core/room.ts';
import {canonical} from '../engine/core/canonical.ts';
import type {LifeState} from '../engine/rules/life.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

let rules:CompiledRuleset;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);});
const north='commander',south='observer';
function source():Script{
  const d:Script=JSON.parse(readFileSync('scenarios/court.json','utf8'));
  d.intents=[];d.facts=[];d.domains=['life'];return d;
}
function view(room:Room,seatId=north,at=room.checkpoint().journal.now){
  const v=room.receive(seatId,{op:'view',after:0},at);
  if(!('view' in v))throw Error('missing view');return v;
}
function until(room:Room,id:string){
  for(let i=0;i<24&&room.deadline!==null&&room.checkpoint().journal.window.windowId!==id;i++)room.tick(room.deadline);
  expect(room.checkpoint().journal.window.windowId).toBe(id);
}
function pick(offerId:string,cardId:string,id:string,optionId='advance'){
  return {op:'answer',windowId:'C5.11',offerId,id,order:{kind:'act',domain:'life',action:'choose',seatId:north,
    intentId:id,weekIndex:11,sequence:1,args:{cardId,optionId,offerId}}};
}
function begin(fail=false){
  let months=0;
  const room=Room.create(source(),rules,digest,0,{durationMs:10},kind=>{
    if(kind==='month'&&++months===3&&fail)throw Error('C6 unavailable');
  });
  until(room,'W0.11');
  room.receive(north,{op:'submit',id:'prefs',windowId:'W0.11',orders:[{kind:'act',domain:'life',action:'preset',
    args:{first:'x',second:'c',third:'b'},weekIndex:11,sequence:0,seatId:north,intentId:'pref'}]},room.deadline!-1);
  until(room,'C5.11');return room;
}

test('G19 / CLOCK-001: failed fourth W6 cannot open C5; retry publishes before drawing',()=>{
  let weeks=0;
  const room=Room.create(source(),rules,digest,0,{durationMs:10},kind=>{
    if(kind==='week'&&++weeks===12)throw Error('W6 unavailable');
  });
  until(room,'W0.11');
  const reply=pick('path.0.actor.commander','b','early');
  expect(()=>room.receive(north,{op:'submit',windowId:'W0.11',id:'bypass',orders:[reply.order]},room.deadline!-1)).toThrow();
  expect(room.receive(north,reply,room.deadline!-1)).toMatchObject({status:'invalidChoice'});
  room.tick(room.deadline!);expect(room.paused).toBeTrue();
  const failed=room.close();
  expect(failed.version).toBe('room.2');expect(failed.world.commits).toHaveLength(13);
  expect(failed.journal.window.phase).toBe('W0');expect(failed.journal.facts.some(f=>f.kind==='offered')).toBeFalse();
  const {checksum,...body}=failed,legacy={...body,version:'room.1'};
  expect(()=>Room.restore({...legacy,checksum:digest(canonical(legacy))} as typeof failed,rules,digest)).toThrow('ROOM_ARCHIVE_MISMATCH');
  const writes:string[]=[],retry=Room.restore(failed,rules,digest,k=>writes.push(k)),v=view(retry);
  expect(writes).toEqual(['week']);expect(v.seq).toBe(14);expect(v.view.weekIndex).toBe(12);
  expect(v.history.at(-1)?.view).toEqual(v.view);
  expect(v.window).toMatchObject({windowId:'C5.11',locked:false,offer:{offerId:reply.offerId}});
  expect(retry.checkpoint().journal.pending).toEqual([]);
  expect(retry.receive(north,pick(reply.offerId,'a','legal'),retry.deadline!-1)).toMatchObject({status:'locked'});
  retry.tick(retry.deadline!);expect(writes).toEqual(['week','month']);
});

test('G42 / SAVE-001: original group, private lock, failed C6, exact replay',()=>{
  const room=begin(true),now=room.deadline!-5,open=room.checkpoint();
  const offer=view(room).window!.offer!;
  expect(offer.cardIds).toEqual(['a','b','c']);expect(offer.options?.[1]).toEqual({id:'b',options:['advance'],requires:[],cost:0});
  const {offerId}=offer;
  expect(room.checkpoint().journal.facts.find(f=>f.kind==='offered'&&f.seatId===north)?.data).toMatchObject({preset:['x','c','b'],rolls:[],deckIndex:0});
  const observer=view(room,south);
  for(const bad of [pick(offerId,'x','x'),pick(offerId,'b','bad','unite'),pick(observer.window!.offer!.offerId,'a','other')]){
    expect(room.receive(north,bad,now)).toMatchObject({status:'invalidChoice'});
  }
  const b=pick(offerId,'b','b');
  expect(()=>parseRoomRequest({...b,order:{...b.order,batchId:'mix'}})).toThrow();
  expect(room.receive(north,b,now)).toMatchObject({status:'locked'});
  expect(room.receive(north,pick(offerId,'a','a'),now)).toMatchObject({status:'invalidChoice'});
  for(const op of ['disconnect','return'])room.receive(north,{op,id:op,windowId:'C5.11'},now);
  expect(view(room).window?.offer).toBeUndefined();expect(view(room,south)).toEqual(observer);
  expect(room.receive(north,b,now)).toMatchObject({status:'locked'});
  room.tick(room.deadline!);expect(room.paused).toBeTrue();
  const failed=room.close(),weeks=failed.world.commits.slice(10);
  expect(failed.world).toEqual(open.world);expect(failed.journal.pending).toMatchObject([b.order]);
  expect(failed.journal.closing).toBe('month');
  expect(weeks.map(w=>w.kind)).toEqual(['week','week','week','week']);
  const person=(state:unknown)=>(state as LifeState).lives.find(l=>l.id===offer.characterId)!;
  expect(person(failed.world.state.domains.life).offers).toHaveLength(0);
  const writes:string[]=[];
  const retry=Room.restore(JSON.parse(JSON.stringify(failed)),rules,digest,k=>writes.push(k));
  expect(retry.receive(north,b,failed.journal.now)).toMatchObject({status:'locked'});
  expect(()=>retry.receive(north,pick(offerId,'a','b'),failed.journal.now)).toThrow('ID_CONFLICT');
  const end=retry.close();expect(writes).toEqual(['month']);expect(end.world.commits.slice(10,14)).toEqual(weeks);
  const last=end.world.commits[14]!;expect(last.weekRefs).toEqual(weeks.map(w=>w.hash));
  for(const kind of ['pathsOffered','pathLocked','pathChosen']){
    const events=last.events.filter(e=>e.kind===kind&&(e.data as {offerId:string}).offerId===offerId);
    expect(events).toHaveLength(1);if(kind!=='pathsOffered')expect(events[0]!.data).toMatchObject({cardId:'b'});
  }
  expect(person(end.world.state.domains.life)).toMatchObject({deckIndex:3,ranks:{civil:1,martial:0,virtue:0}});
  expect(Room.restore(end,rules,digest,k=>writes.push(k)).checkpoint()).toEqual(end);expect(writes).toEqual(['month']);
});

test('SAVE-001: replay durable answers and deadlines, never reopen an incomplete C5 journal',()=>{
  const room=begin(true),deadline=room.deadline!,offer=view(room).window!.offer!;
  const answer=pick(offer.offerId,'b','answer');
  room.receive(north,answer,deadline-1);room.tick(deadline);
  const {checksum,...body}=room.close();
  const resume=(journal:typeof body.journal)=>Room.restore({...body,journal,checksum:digest(canonical({...body,journal}))},rules,digest);
  const stale=structuredClone(body.journal);
  for(const p of stale.window.participants)p.locked=false;
  const end=resume(stale).close();
  expect(end.world.commits).toHaveLength(15);expect(end.journal.window.windowId).toBe('M2.12');
  expect(end.journal.facts).toEqual(body.journal.facts);
  expect(end.world.commits.at(-1)!.events.filter(e=>e.kind==='pathLocked').map(e=>e.data))
    .toMatchObject([{seatId:north,cardId:'b',timeout:false},{seatId:south,cardId:'c',timeout:true}]);
  expect(()=>resume({...stale,pending:[]})).toThrow('ROOM_ARCHIVE_MISMATCH');
  expect(()=>resume({...stale,facts:stale.facts.filter(f=>f.kind!=='offered')})).toThrow('ROOM_ARCHIVE_MISMATCH');
});

test('G42: deadline wins ties; disconnect alone does not select c or extend C5',()=>{
  const room=begin(),deadline=room.deadline!,offer=view(room).window!.offer!;
  room.receive(north,{op:'disconnect',id:'off',windowId:'C5.11'},deadline-1);
  expect(view(room).window).toMatchObject({locked:false,deadline});
  const resumed=Room.restore(room.close(),rules,digest);
  resumed.receive(north,{op:'return',id:'back',windowId:'C5.11'},deadline-1);
  expect(view(resumed).window!.offer).toEqual(offer);
  expect(resumed.receive(north,pick(offer.offerId,'b','late'),deadline)).toMatchObject({status:'invalidChoice'});
  const end=resumed.close();
  const deadlines=end.journal.facts.filter(f=>f.kind==='deadline'&&f.windowId==='C5.11'&&f.seatId===north);
  expect(deadlines).toHaveLength(1);expect(deadlines[0]!.data).toMatchObject({offerId:offer.offerId,cardId:'c',optionId:'advance'});
  expect(end.world.commits.at(-1)!.events.find(e=>e.kind==='pathLocked'&&(e.data as {seatId:string}).seatId===north)?.data).toMatchObject({timeout:true,cardId:'c'});
});

test('LIFE-002: live campaign suspension suppresses draws and does not block other seats',()=>{
  const d=source();d.domains=['war','life'];
  d.intents=[{kind:'act',seatId:north,weekIndex:11,sequence:0,intentId:'bind',domain:'war',action:'bindCampaign',
    args:{campaignId:'camp',theaterId:'C',source:'historical',writeback:'story'}}];
  expect(()=>Room.create(d,rules,digest,0)).toThrow('INVALID_ROOM');
  const room=Room.create(d,rules,digest,0,{allowScenarioBindings:true});until(room,'C5.11');
  expect(view(room).window).toBeNull();expect(view(room,south).window!.offer!.cardIds).toHaveLength(3);
  room.tick(room.deadline!);const end=room.close();
  expect((end.world.state.domains.life as LifeState).lives.find(l=>l.id==='actor.commander')).toMatchObject({suspended:true,offers:[],deckIndex:0});
  expect(end.journal.facts.filter(f=>f.windowId==='C5.11'&&f.seatId===north)).toEqual([]);
  expect(end.world.commits.at(-1)!.events.filter(e=>e.kind==='pathsOffered')).toHaveLength(1);
});

test('VIEW-001: a new observer binding cannot inherit earlier private history',()=>{
  const d=source();d.intents=[{kind:'act',domain:'life',action:'trialDeath',args:{confirm:true},seatId:north,sequence:0,weekIndex:3,intentId:'exit'}];
  const room=Room.create(d,rules,digest,0,{allowScenarioBindings:true});until(room,'M2.4');
  const resumed=Room.restore(room.close(),rules,digest);
  expect(view(resumed).history.map(d=>d.seq)).toEqual([5]);expect(view(resumed,south).history).toHaveLength(5);
});

test('G42: full strategic draw survives a restart and is not exposed in temporary views',async()=>{
  const weather=await loadRuleset('.','weather',digest),d=source();d.genesis.randomProfile='full';
  const room=Room.create(d,weather,digest,0);until(room,'C5.11');
  const original=view(room).window!.offer!;
  expect(original).not.toHaveProperty('rolls');expect(original).not.toHaveProperty('preset');
  const archive=room.close(),saved=archive.journal.facts.find(f=>f.kind==='offered'&&f.seatId===north)!.data as {records:typeof archive.world.commits[number]['events']};
  expect(saved.records).toHaveLength(3);
  const resumed=Room.restore(archive,weather,digest);expect(view(resumed).window!.offer).toEqual(original);
  const card=original.cardIds[1]!;
  expect(resumed.receive(north,pick(original.offerId,card,'draw'),resumed.deadline!-1)).toMatchObject({status:'locked'});
  resumed.tick(resumed.deadline!);expect(resumed.paused).toBeFalse();
  const events=resumed.close().world.commits.at(-1)!.events;
  expect(events.filter(e=>e.kind==='strategyRoll'&&(e.data as {targetId:string}).targetId===original.offerId)).toEqual(saved.records);
  expect(events.find(e=>e.kind==='pathChosen'&&(e.data as {seatId:string}).seatId===north)?.data).toMatchObject({cardId:card});
});

test('G10: two real battles, three disconnected slots, one existing template, exhausted wallets',()=>{
  const d=source();d.domains=['tactics'];
  for(const s of d.genesis.seats)s.weeklyActionLimit=2;
  const wing='wing';d.genesis.seats.push({id:wing,role:'general',factionId:'south',weeklyActionLimit:2,characterId:'actor.wing'});
  for(const [index,id] of ['north2','south2','reserve'].entries()){
    const u=d.genesis.units[index===0?0:1]!,r=d.rosters!.find(r=>r.unitId===u.id)!;
    d.genesis.units.push({...u,id,rationLineId:id});
    d.rosters!.push({...r,unitId:id,cohorts:r.cohorts.map((c,n)=>({...c,id:id+'.'+n}))});
  }
  const room=Room.create(d,rules,digest,0,{durationMs:10});room.tick(10);
  const submit=(seatId:string,weekIndex:number,orders:object[])=>room.receive(seatId,
    {op:'submit',id:'set'+weekIndex,windowId:'W0.'+weekIndex,orders:orders.map((o,sequence)=>({...o,seatId,weekIndex,sequence}))},room.deadline!-1);
  const template={kind:'act',domain:'tactics',action:'template',intentId:'existing',args:{operation:'hold',unitId:'garrison'}};
  const extra={...template,intentId:'full',args:{operation:'hold',unitId:'north2'}};
  submit(north,0,[template,extra]);room.tick(room.deadline!);
  expect(room.checkpoint().world.commits[0]!.events.find(e=>e.kind==='rejected')?.data).toMatchObject({id:'full',reason:'TEMPLATE_LIMIT'});
  expect(view(room).view.remaining).toBe(1);
  expect(view(room).view.domains.tactics).toMatchObject({templateLimit:1,templates:[{unitId:'garrison'}]});
  submit(north,1,[{kind:'attack',attackerUnitId:'garrison',targetUnitId:'raiders',intentId:'first'},
    {kind:'sendGrain',fromCityId:'A',toCityId:'B',amount:1,intentId:'load'},
    {...extra,intentId:'extra'}]);
  submit(wing,1,[{kind:'attack',attackerUnitId:'south2',targetUnitId:'north2',intentId:'second'},
    {kind:'hold',unitId:'reserve',intentId:'guard'}]);
  submit(south,1,[]);
  for(const seatId of [north,wing]){
    expect(view(room,seatId).window?.slots).toMatchObject([{remaining:0}]);
    room.receive(seatId,{op:'disconnect',id:'drop',windowId:'W4.1.1'},room.checkpoint().journal.now);
  }
  room.tick(room.deadline!);
  expect(view(room).window?.slots).toMatchObject([{unitId:'north2',remaining:0}]);
  room.receive(south,{op:'submit',id:'pass',orders:[],windowId:'W4.1.2'},room.checkpoint().journal.now);
  room.tick(room.deadline!);
  const end=room.close(),events=end.world.commits[1]!.events;
  expect(events.filter(e=>e.kind==='battleResolved')).toHaveLength(2);
  expect(events.find(e=>e.kind==='rejected'&&(e.data as {id:string}).id==='extra')?.data).toMatchObject({reason:'NO_WAL'});
  expect(events.filter(e=>e.kind==='accepted')).toHaveLength(4);
  expect(end.world.state.domains.tactics).toMatchObject({templates:[{unitId:'garrison',operation:'hold'}]});
  const fills=end.journal.facts.filter(f=>f.kind==='basicOrderFilled');
  expect(fills.map(f=>[f.seatId,(f.data as {unitId:string}).unitId])).toEqual([[north,'garrison'],[wing,'south2'],[north,'north2']]);
  for(const f of fills)expect(f.data).toMatchObject({kind:'maintain',weeklyCost:0,reason:'disconnected'});
  for(const seatId of [north,wing])expect(end.world.state.remaining.find(r=>r.seatId===seatId)?.points).toBe(0);
});

test('NET-001: two eligible proxies compete by mandate, only the controlled wallet pays',()=>{
  const d=source();d.domains=['tactics'];
  const mandates=['proxyA','proxyB'].map((seatId,n)=>({seatId,targetId:north,councilRank:2-n,seatRank:1}));
  for(const {seatId} of mandates)d.genesis.seats.push({id:seatId,role:'general',factionId:'north',weeklyActionLimit:2});
  const room=Room.create(d,rules,digest,0,{durationMs:10,mandates});room.tick(10);
  room.receive(north,{op:'submit',windowId:'W0.0',id:'start',orders:[{kind:'attack',seatId:north,weekIndex:0,
    sequence:0,intentId:'attack',attackerUnitId:'garrison',targetUnitId:'raiders'}]},11);
  room.tick(20);const windowId='W4.0.1';
  room.receive(north,{op:'disconnect',windowId,id:'out'},21);
  for(const {seatId} of mandates)room.receive(seatId,{op:'claim',windowId,id:'claim',targetId:north,operation:seatId==='proxyB'?'hold':'withdraw'},22);
  room.tick(room.deadline!);room.tick(room.deadline!);
  const end=room.close();expect(end.journal.facts.find(f=>f.kind==='controllerChanged')?.data).toEqual({controllerId:'proxyB',source:'claim'});
  expect(end.world.script.intents.filter(i=>i.kind==='act')).toMatchObject([{seatId:north,args:{unitId:'garrison',operation:'hold'}}]);
  expect(end.world.state.remaining.find(r=>r.seatId===north)?.points).toBe(1);
  for(const {seatId} of mandates)expect(end.world.state.remaining.find(r=>r.seatId===seatId)?.points).toBe(2);
});
