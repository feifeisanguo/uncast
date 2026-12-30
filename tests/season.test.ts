import {beforeAll,expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {createWorld,advance,advanceBy,project,projectEvents,enqueue,restore,save,type Session} from '../engine/core/kernel.ts';
import type {Intent,Script} from '../protocol/model.ts';
import type {Action,Params} from '../protocol/domain.ts';
import {parseScript} from '../protocol/validate.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {canonical} from '../engine/core/canonical.ts';
const load=(name='season'):Script=>JSON.parse(readFileSync(`scenarios/${name}.json`,'utf8'));
const log=(s:Session,kind:string)=>s.commits.flatMap(x=>x.events).filter(e=>e.kind===kind);
let rules:CompiledRuleset;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);});
const run=(data:Script,n=39)=>advanceBy(createWorld(data,rules,digest),n,digest);
const act=(domain:string,action:string,args:Params,sequence:number,seatId='commander',weekIndex=0):Action=>({domain,action,args,sequence,seatId,weekIndex,kind:'act',intentId:`${domain}.${sequence}`});

test('d4.5: all eight domains, transfer and retirement reconcile through the next quarter',()=>{
  const d=load();
  // The 91:88 vector includes an explicit reply. Missing tactics now maintain.
  d.intents.push(act('tactics','order',{unitId:'raiders',targetUnitId:'garrison',operation:'attack'},20,'observer',9));
  const first=run(d,12),second=run(d,51);
  expect(first.state.cities[2]).toMatchObject({populationPersons:50510,gold:485});
  expect(first.state.units[0]!.troopCount).toBe(90);
  expect(second.state.cities[2]).toMatchObject({populationPersons:50500,gold:475});
  expect(second.state.units[0]).toMatchObject({troopCount:100,morale:70});
  expect(second.state.rosters[0]!.cohorts.every(c=>c.training===50)).toBeTrue();
  expect(project(second,'scribe').domains.economy).toMatchObject({privateGold:15});
  expect(project(second,'observer').domains.economy).toMatchObject({privateGold:0});
  const s=run(d,117);expect(s.commits).toHaveLength(15);expect(log(s,'rejected')).toEqual([]);
  expect(s.state.balances.people).toBe(50500*5+200);
  expect(log(s,'deliveryAccepted')).toHaveLength(1);expect(log(s,'forceAdmitted')).toHaveLength(2);
  expect(log(s,'battleRound')).toHaveLength(1);expect(log(s,'battleEnded')[0]!.data).toMatchObject({result:'withdrawal'});
  expect(log(s,'pathChosen')).toHaveLength(3);expect(s.state.units[0]).toMatchObject({troopCount:91,morale:55});
  expect(s.state.units[1]!.troopCount).toBe(88);
  d.domains!.reverse();d.intents.reverse();d.genesis.seats.reverse();
  expect(run(d,117).commits).toEqual(s.commits);
  const archived=JSON.parse(canonical(save(run(d,101),digest)));
  expect(advanceBy(restore(archived,rules,digest),16,digest).commits).toEqual(s.commits);
  const events=projectEvents(s,'commander') as {seq:number}[];
  expect(events.map(e=>e.seq)).toEqual(events.map((_,i)=>i+1));expect(projectEvents(s,'commander',10)).toEqual(events.slice(10));
});

test('G11: two operations, atomic WAL, unchanged balance on failure, exactly-once replay',()=>{
  const d=load();d.domains=['registry'];const retire={...act('registry','retire',{unitId:'garrison',amount:10},0),batchId:'pair'};
  const second={...retire,intentId:'again',sequence:1,args:{unitId:'garrison',amount:10}};
  d.intents=[retire,second,retire,second];d.genesis.seats[0]!.weeklyActionLimit=1;
  const short=run(d,12);expect(short.state.units[0]!.troopCount).toBe(100);expect(project(short,'commander').remaining).toBe(1);
  d.genesis.seats[0]!.weeklyActionLimit=2;
  const invalid=run({...d,intents:[retire,{...second,args:{...second.args,amount:1000}}]},12);
  expect(invalid.state.cities[2]!.populationPersons).toBe(50500);expect(project(invalid,'commander').remaining).toBe(2);
  // Independent leaf targets: cannot use the same cohort in two conflicting operations.
  const u=d.genesis.units[0]!;d.genesis.units.push({...u,id:'second'});
  d.rosters!.push({...d.rosters![0]!,unitId:'second',cohorts:[{...d.rosters![0]!.cohorts[0]!,id:'batch2'}]});
  second.args.unitId='second';const ok=run(d,12);
  expect(project(ok,'commander').remaining).toBe(0);expect(ok.state.cities[2]!.populationPersons).toBe(50520);
  expect(log(ok,'serviceMoved')).toHaveLength(2);
});

test('financial and political leaves cannot spend locked gold or commit half a batch',()=>{
  const d=load();d.intents=d.intents.filter(i=>i.kind==='act'&&['enableTrial','quote','pay','reward'].includes(i.action));
  const pay=d.intents.find(i=>i.kind==='act'&&i.action==='reward') as Action;pay.args.chargeId='other';
  const s=run(d,12);expect(s.state.cities[2]!.gold).toBe(500);expect(log(s,'paymentPosted')).toHaveLength(0);
  expect(project(s,'scribe').domains.economy).toMatchObject({privateGold:0});
  d.intents=[act('economy','quote',{cityId:'C',chargeId:'res',wallet:'cityGold',purpose:'repair',baseGold:499},0),
    {kind:'recruit',seatId:'commander',amount:10,unitId:'garrison',sequence:1,intentId:'r',weekIndex:0}];
  const blocked=run(d,12);expect(log(blocked,'mustered')).toHaveLength(0);expect(blocked.state.cities[2]!.populationPersons).toBe(50500);
});

test('G13: simultaneous insider and persuasion opening yield one W5 control, no duplicate C1',()=>{
  const d=load();d.domains=['war'];d.intents=[];
  d.genesis.units[1]!.troopCount=0;d.rosters![1]!.cohorts=[];
  d.genesis.units.push({...d.genesis.units[0]!,id:'ally'});
  d.rosters!.push({...d.rosters![0]!,unitId:'ally',cohorts:[{...d.rosters![0]!.cohorts[0]!,id:'ally.c'}]});
  for(const [i,method] of ['persuade','insider'].entries()){
    d.intents.push(act('war','siege',{unitId:i?'ally':'garrison',cityId:'E',encirclement:70,method},i),
      act('war','openGate',{cityId:'E',factionId:'north',method},i,'observer'));
  }
  const s=run(d);expect(log(s,'gateOpened').map(e=>e.data)).toMatchObject([{method:'insider'}]);
  expect(log(s,'cityTaken')).toHaveLength(1);expect(log(s,'controlSettled')).toHaveLength(1);
  expect(s.state.controls.at(-1)!.legalOwnerId).toBe('north');
  expect(project(s,'commander').cities.some(c=>c.id==='E')).toBeFalse();
  expect(project(advanceBy(s,12,digest),'commander').cities.some(c=>c.id==='E')).toBeTrue();
});

test('G31: changing hands never duplicates production or grants orders in the transfer gap',()=>{
  const d=load('conquest');d.domains=['economy','politics'];d.genesis.cities[4]!.agriculture=50;
  const s=run(d);const p=log(s,'produced').filter(e=>(e.data as {cityId:string}).cityId==='E');
  expect(p.map(e=>(e.data as {grain:number}).grain)).toEqual([100,100,100,100]);
  expect(s.state.cities[4]!.grain).toBe(500+400-1);
  expect(project(s,'observer').cities).toEqual([]);expect(project(s,'commander').cities.find(c=>c.id==='E')).toBeUndefined();
});

test('orders are appended only before an open week and prior seals survive replay',()=>{
  const d=load();d.intents=[];const start=run(d,12);
  const order=act('registry','retire',{unitId:'garrison',amount:7},0,'commander',1);
  expect(()=>enqueue(start,[{...order,weekIndex:0}],digest)).toThrow('WINDOW_CLOSED');
  expect(()=>enqueue(advanceBy(start,1,digest),[order],digest)).toThrow('WINDOW_CLOSED');
  const next=advanceBy(enqueue(start,[order,order],digest),7,digest);
  expect(next.commits[0]).toEqual(start.commits[0]);expect(next.state.units[0]!.troopCount).toBe(93);
  expect(restore(save(next,digest),rules,digest).commits).toEqual(next.commits);
  expect(()=>parseScript({...d,domains:['war'],intents:[order]})).toThrow('DOMAIN_DISABLED');
  expect(()=>parseScript({...d,intents:[{...order,args:{...order.args,surprise:true}}]})).toThrow('schema');
});

test('a treaty cannot spend reserved city gold: reject the instruction rather than fail W6',()=>{
  for(const locked of [490,500]){
    const d=load();d.intents=d.intents.filter(i=>i.intentId==='act.4'||i.kind==='act'&&i.domain==='treaties');
    for(const i of d.intents)if(i.kind==='act'){
      if(i.action==='quote')i.args.baseGold=locked;
      if(i.action==='draftTreaty')i.args.actionType='gold';
      if(i.action==='deliver')i.args.fromCityId='C';
    }
    const s=run(d);expect(log(s,'deliveryAccepted')).toHaveLength(locked===500?0:1);
    expect(s.state.cities[2]!.gold).toBe(locked);expect(s.state.cities[4]!.gold).toBe(locked===500?500:510);
  }
});
test('same faction and intent ID, different issuers: account for both grain lots',()=>{
  const d=load();d.genesis.seats[2]!.role='governor';
  d.intents=['commander','scribe'].map((seatId,n)=>({kind:'sendGrain',weekIndex:0,sequence:0,seatId,intentId:'load',fromCityId:'A',toCityId:'B',amount:10+n}));
  const s=run(d);expect(log(s,'delivered')).toHaveLength(2);expect(s.state.cities[1]!.grain).toBe(521);
});
test('migration never leaves trained residents to be claimed by unrelated newcomers',()=>{
  const d=load();d.intents=[act('registry','retire',{unitId:'garrison',amount:10},0),
    act('economy','migrate',{cityId:'C',toCityId:'A',persons:50510},1,'commander',3),
    act('economy','migrate',{cityId:'B',toCityId:'C',persons:50500},2,'commander',7),
    {kind:'recruit',seatId:'commander',weekIndex:8,sequence:3,unitId:'garrison',intentId:'levy',amount:10}];
  const first=run(d);expect(first.state.cities[2]!.populationPersons).toBe(0);
  expect(first.state.domains.registry).toMatchObject({retired:[{cityId:'A',batch:{training:50,troopCount:10}}]});
  const s=run(d,90);expect(log(s,'rejected')).toHaveLength(0);
  expect(s.state.rosters[0]!.cohorts.find(c=>c.troopCount===10)?.training).toBe(20);
  expect(s.state.units[0]!.morale).toBe(68);
});

test('G20: resolving two disjoint battles in reverse, not merely reordering the script, preserves both seals',()=>{
  const d=load('campaign');d.domains=['tactics','registry','economy'];
  for(const [index,id] of ['north2','south2'].entries()){
    const u=d.genesis.units[index]!,r=d.rosters![index]!,n=index===0?40:80;
    d.genesis.units.push({...u,id,troopCount:n});
    d.rosters!.push({...r,unitId:id,cohorts:[{...r.cohorts[0]!,id:'batch.'+id,troopCount:n}]});
  }
  d.intents.push({kind:'attack',attackerUnitId:'north2',targetUnitId:'south2',sustain:true,seatId:'commander',sequence:3,weekIndex:0,intentId:'second'});
  const opening=run(d,9);expect(opening.candidate!.attacks).toHaveLength(2);
  const normal=advanceBy(opening,30,digest);let reverse=opening;
  for(let i=0;i<30;i++)reverse=advance(reverse,digest,'reverse');
  expect(log(normal,'battleRound')).toHaveLength(8);
  expect(reverse.commits.map(c=>c.events)).toEqual(normal.commits.map(c=>c.events));
  expect(reverse.commits.map(c=>c.hash)).toEqual(normal.commits.map(c=>c.hash));
  expect(canonical(save(reverse,digest))).toBe(canonical(save(normal,digest)));
});

test('trusted drill costs 20 command and a single WAL; no client damage parameter',()=>{
  const d=load('campaign');d.domains=['tactics'];
  const order=act('tactics','order',{unitId:'garrison',targetUnitId:'raiders',operation:'technique',techniqueId:'drill'},1);
  d.intents.push(order);const s=run(d,12);expect(log(s,'rejected')).toHaveLength(0);
  expect(log(s,'battleRound')[0]!.data).toMatchObject({attackerCommandSpent:20,defenderLoss:14});
  expect(project(s,'commander').remaining).toBe(1);
  expect(()=>parseScript({...d,intents:[{...order,args:{...order.args,powerPermille:5000}}]})).toThrow('schema');
});

test('G37: de-duplicate the petition across W0/C1, preserve the same 100 people and defer office until W0',()=>{
  const d=load('founding');const retained=run(d,39);
  expect(retained.state.domains.life).toMatchObject({holdings:[{cityId:'X',retained:3}]});
  const submitted=advanceBy(retained,12,digest);
  const accepted=log(submitted,'accepted').filter(e=>(e.data as {id:string}).id==='petition.3');
  expect(accepted).toHaveLength(1);expect(project(submitted,'free').remaining).toBe(2);
  const close=advanceBy(submitted,27,digest);expect(log(close,'factionFounded')).toHaveLength(1);
  expect(close.state.seats.find(x=>x.id==='free')!.role).toBeUndefined();
  const switched=advanceBy(restore(save(close,digest),rules,digest),12,digest);
  expect(switched.state.seats.find(x=>x.id==='free')!.role).toBe('ruler');
  expect(switched.state.units.filter(u=>u.cityId==='X').map(u=>u.troopCount)).toEqual([100]);
  expect(switched.state.balances.people).toBe(5*50500+200+357*2);
  expect(switched.commits).toEqual(run(d,90).commits);
});

test('a death closes the old office; observer cannot spend and never inherits another seat private feed',()=>{
  const d=load();d.intents=[act('life','trialDeath',{confirm:true},0,'commander',3),
    {kind:'hold',unitId:'garrison',seatId:'commander',intentId:'old',sequence:1,weekIndex:4}];
  const s=run(d,51);expect(log(s,'lifeArchived')).toHaveLength(1);
  expect(project(s,'commander')).toMatchObject({cities:[],units:[],remaining:0});
  expect(log(s,'rejected').map(e=>e.data)).toContainEqual({id:'old',reason:'NO_WAL'});
  expect(canonical(projectEvents(s,'commander'))).not.toContain('garrison');
});

test('G31: previous ruler and new ruler cannot overwrite the manual plan in the C1 gap',()=>{
  const d=load('conquest');d.domains=['economy','politics'];d.genesis.cities[4]!.agriculture=50;
  for(const seat of ['commander','observer'])d.intents.push(act('economy','policy',{cityId:'E',policy:'develop'},2,seat,4));
  const s=run(d,78);expect(log(s,'rejected').filter(e=>(e.data as {id:string}).id==='economy.2')).toHaveLength(2);
  const actual=log(s,'produced').filter(e=>(e.data as {cityId:string}).cityId==='E').slice(4);
  expect(actual.map(e=>(e.data as {grain:number}).grain)).toEqual([100,100,100,100]);
  expect(log(s,'policyOrdered')).toHaveLength(0);
});

test('dockyard: an exact price does not waive the effective recruitment cap',()=>{
  const d=load('dockyard');const ok=run(d,12);
  expect(log(ok,'rejected')).toHaveLength(0);expect(ok.state.cities[2]).toMatchObject({gold:490,populationPersons:50445});
  expect(ok.state.units[0]!.troopCount).toBe(355);
  d.genesis.cities[2]!.cityMorale=70;const denied=run(d,12);
  expect(log(denied,'rejected')[0]!.data).toMatchObject({reason:'CAP_EXCEEDED'});
  expect(denied.state.cities[2]).toMatchObject({gold:500,populationPersons:50500});
  expect(denied.state.units[0]!.troopCount).toBe(300);
  // ROLE-002: lowering morale changes the M0 grant, so compare each to its own baseline.
  // C has no governor: 90/70 -> ability 82 (3 letters); 70/70 -> 70 (2 letters).
  const high=run(load('dockyard'),1).candidate!.state.letters.C!;
  const low=run(d,1).candidate!.state.letters.C!;
  expect([high,low]).toEqual([3,2]);
  expect([high-ok.state.letters.C!,low-denied.state.letters.C!]).toEqual([1,0]);
});
