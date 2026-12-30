import {beforeAll,expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {Script,Intent} from '../protocol/model.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {advanceBy,advance,createWorld,project,restore,save,type Session} from '../engine/core/kernel.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {canonical} from '../engine/core/canonical.ts';
const fixture=(name:string):Script=>JSON.parse(readFileSync(`scenarios/${name}.json`,'utf8'));
const log=(s:Session,kind:string)=>s.commits.flatMap(x=>x.events).filter(e=>e.kind===kind);
let standard:CompiledRuleset,history:CompiledRuleset,weather:CompiledRuleset;
beforeAll(async()=>{standard=await loadRuleset('.','standard',digest);history=await loadRuleset('.','chronicled',digest);weather=await loadRuleset('.','weather',digest);});
const run=(script:Script,n=39,rules=standard)=>advanceBy(createWorld(script,rules,digest),n,digest);
const resumed=(s:Session)=>restore(JSON.parse(canonical(save(s,digest))),s.rules,digest);
const head={weekIndex:0,sequence:0,seatId:'commander',intentId:'test'};

test('preflight: third active troop type cannot poison W0 or charge the ledger',()=>{
  const d=fixture('campaign');d.genesis.cities[2]!.populationPersons=50000;d.genesis.cities[2]!.gold=100;
  const r=d.rosters![0]!,batch=r.cohorts[0]!;
  r.cohorts=[{...batch,id:'x',troopCount:50,troopType:'crossbow'},{...batch,id:'y',troopCount:50,troopType:'cavalry'},
    {...batch,id:'w',troopCount:1,status:'wounded',exitMorale:50}];
  d.intents=[{...head,kind:'recruit',amount:1,unitId:'garrison'},{...head,kind:'recover',unitId:'garrison',intentId:'heal',sequence:1}];
  const s=run(d);expect(log(s,'mustered')).toHaveLength(0);expect(log(s,'rejoined')).toHaveLength(0);
  expect(s.state.careOrders[0]!.progress).toBe(2);expect(s.state.cities[2]!.gold).toBe(100);
  expect(s.state.cities[2]!.populationPersons).toBe(50000);expect(s.state.units[0]!.troopCount).toBe(100);
  expect(resumed(s).commits).toEqual(s.commits);
});
test('truce terminates existing contact before further losses and rejects a new attack',()=>{
  const d=fixture('campaign');for(const s of d.genesis.seats)s.role='ruler';
  d.intents.push({...head,kind:'truce',targetFactionId:'south',weekIndex:4},
    {...head,kind:'truce',targetFactionId:'north',seatId:'observer',weekIndex:4},
    {...d.intents[0]!,weekIndex:4,intentId:'again',sequence:1});
  const s=run(d,78);expect(s.state.units.map(u=>u.troopCount)).toEqual([71,58]);
  expect(log(s,'battleEnded').map(x=>x.data)).toMatchObject([{result:'truce',round:4}]);
  expect(log(s,'rejected').map(x=>x.data)).toContainEqual({id:'again',reason:'TRUCE_ACTIVE'});
  expect(log(s,'battleRound')).toHaveLength(4);expect(s.state.encounters).toHaveLength(0);
});
test('W4 gate and street → W5 military control before hunger → C1 legal ownership',()=>{
  for(const grain of [6,9]){
    const d=fixture('conquest');const north=d.genesis.units[0]!;north.morale=6;north.troopCount=d.rosters![0]!.cohorts[0]!.troopCount=100;
    d.genesis.cities[2]!.grain=grain;d.genesis.cities[4]!.cityDefense=0;
    const before=run(d,19,history);expect(before.state.controls.at(-1)!.militaryControlId).toBe('south');
    const s=advanceBy(resumed(before),7,digest);expect(s.state.controls.at(-1)).toMatchObject({militaryControlId:'north',administrationId:'south',legalOwnerId:'south'});
    expect(log(s,'cityTaken')).toHaveLength(1);expect(s.state.units[0]!.routed).toBe(grain===6?100:0);
    const after=advanceBy(s,13,digest);expect(after.state.controls.at(-1)).toMatchObject({administrationId:'north',legalOwnerId:'north'});
    expect(after.state.pluginState['field-journal']).toMatchObject({cityTaken:1,controlSettled:1});
    expect(project(after,'observer').cities).toHaveLength(0);expect(after.commits).toEqual(run(d,39,history).commits);
  }
});
test('G39: pursuit follows exposure weights even when batch IDs change',()=>{
  for(const swap of [true,false]){
    const d=fixture('campaign');d.genesis.units[1]!.morale=5;
    const r=d.rosters![1]!,c=r.cohorts[0]!;
    r.cohorts=[{...c,id:swap?'b':'a',troopCount:50,troopType:'crossbow'},{...c,id:swap?'a':'b',troopCount:50,troopType:'cavalry'}];
    const order=d.intents[0]!;if(order.kind!=='attack')throw Error('fixture');order.pursue=true;
    const s=run(d,12);expect(s.state.balances.people).toBe(200);
    expect(log(s,'unitExited')[0]!.data).toMatchObject({routed:89,dead:3,wounded:6,captured:2});
    expect(s.state.custody).toHaveLength(1);expect(s.state.custody[0]!.count).toBe(2);
    const routed=s.state.rosters[1]!.cohorts.filter(c=>c.status==='routed');
    expect(routed.find(c=>c.troopType==='cavalry')!.troopCount).toBe(44);
    expect(routed.find(c=>c.troopType==='crossbow')!.troopCount).toBe(45);
  }
});
test('rest and voluntary attack are mutually exclusive regardless of which wins',()=>{
  for(const sequence of [0,2]){
    const d=fixture('campaign');d.genesis.units[0]!.morale=50;d.intents[0]!.sequence=1;
    d.intents.push({...head,sequence,kind:'rest',unitId:'garrison'});
    const s=run(d,12);expect(log(s,'accepted')).toHaveLength(1);expect(log(s,'rejected')).toHaveLength(1);
    expect(project(s,'commander').remaining).toBe(2);expect(log(s,'rested').length+log(s,'battleRound').length).toBe(1);
  }
});
test('G15/16/42: C4 first release, one-time penalty; private answer locked across failed C6',()=>{
  const d=fixture('court');const m=run(d);expect(log(m,'agreementMatched')).toHaveLength(1);
  expect(log(m,'battleResolved')).toHaveLength(0);expect(log(m,'responsibilityDeferred')).toHaveLength(1);
  expect(m.state.court.scores.find(x=>x.factionId==='south')!.published).toBe(90);
  const ready=advanceBy(resumed(m),77,digest);expect(ready.state.court.paths).toHaveLength(0);
  expect(()=>advance(ready,()=>{throw Error('FAIL_C6');})).toThrow('FAIL_C6');
  const s=advance(resumed(ready),digest);expect(s.commits).toEqual(run(d,117).commits);
  expect(log(s,'responsibilityApplied')).toHaveLength(1);expect(log(s,'meritPosted')).toHaveLength(1);
  expect(s.state.court.scores.find(x=>x.factionId==='south')!.published).toBe(65);
  expect(project(s,'commander').court).toMatchObject({paths:[{cardId:'b'}]});
  expect(project(s,'observer').court).toMatchObject({paths:[{cardId:'c'}],evidence:[]});
});
test('L1: only registered weather profiles, no changing supplies, replay across season',()=>{
  const d=fixture('weather');expect(()=>run(d)).toThrow('NO_REGISTERED_ROLLS');
  const full=run(d,117,weather);expect(log(full,'weatherObserved')).toHaveLength(12);
  expect(resumed(full).commits).toEqual(full.commits);
  d.genesis.randomProfile='low';const low=run(d,117,weather);
  d.genesis.randomProfile='zero';const zero=run(d,117,weather);
  expect(log(low,'weatherObserved')).toEqual(log(zero,'weatherObserved'));
  expect(zero.state.balances).toEqual(full.state.balances);expect(canonical(project(full,'observer'))).not.toContain('weatherObserved');
});
test('L2: rejected commit does not double post; changed state and previous archive are refused',()=>{
  const s=run(fixture('conquest'),11,history);
  expect(()=>advance(s,()=>{throw Error('FAIL_W6');})).toThrow('FAIL_W6');
  expect(s.state.pluginState['field-journal']!.fed).toBe(0);
  const done=advance(s,digest);expect(done.state.pluginState['field-journal']!.fed).toBe(5);
  const archive=structuredClone(save(done,digest));archive.state.pluginState['field-journal']!.fed=6;
  expect(()=>restore(archive,history,digest)).toThrow('ARCHIVE_MISMATCH');
  expect(()=>restore({...archive,version:'d4.3'},history,digest)).toThrow('RULESET_MISMATCH');
});

test('BTL-017/018: paid handover consumes exactly one episode; released captives rally for two weeks',()=>{
  const d=fixture('exchange');const week=run(d,12);
  expect(week.state.custody[0]).toMatchObject({episodeId:'sortie0',count:2});
  const handover=advanceBy(resumed(week),7,digest);
  expect(handover.state.custody).toEqual([]);
  expect(handover.state.units[1]).toMatchObject({routed:91,troopCount:0});
  expect(handover.state.cities[2]!.gold).toBe(500+15-200);
  expect(handover.state.cities[4]!.gold).toBe(500-15);
  expect(handover.state.rosters[0]!.cohorts[0]).toMatchObject({training:55,battleCount:1});
  const m=advanceBy(resumed(handover),20,digest);
  expect(m.state.units[1]).toMatchObject({troopCount:91,morale:10,routed:0});
  expect(m.state.cities[4]!.gold).toBe(500-15-91);expect(m.state.balances.people).toBe(200);
  expect(log(m,'custodyExchanged')).toHaveLength(1);expect(m.commits).toEqual(run(d).commits);
  d.intents.push(...d.intents.filter(x=>x.kind==='exchange').map(x=>({...x,weekIndex:2,intentId:'second'})));
  const retry=run(d);expect(retry.state.cities).toEqual(m.state.cities);expect(log(retry,'custodyExchanged')).toHaveLength(1);
});
test('no forged unilateral release, mismatched price or unavailable technology',()=>{
  for(const remove of [false,true]){
    const d=fixture('exchange');d.genesis.cities[2]!.trainingSite!.technology=false;
    if(remove)d.intents=d.intents.filter(i=>i.kind!=='exchange'||i.seatId!=='commander');
    else for(const i of d.intents)if(i.kind==='exchange'&&i.seatId==='observer')i.price=16;
    const s=run(d,19);expect(s.state.custody).toHaveLength(1);expect(log(s,'custodyExchanged')).toHaveLength(0);
    expect(log(s,'trained')).toHaveLength(0);expect(s.state.cities[2]!.gold).toBe(500);expect(s.state.cities[4]!.gold).toBe(500);
  }
});
