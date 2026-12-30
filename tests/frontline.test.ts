import {beforeAll,expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import {advanceBy,createWorld,project,projectEvents,restore,save,type Session} from '../engine/core/kernel.ts';
import {canonical} from '../engine/core/canonical.ts';
import {parseScript} from '../protocol/validate.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';
import type {Script,Intent} from '../protocol/model.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
let standard:CompiledRuleset,heavy:CompiledRuleset;
beforeAll(async()=>{standard=await loadRuleset('.','standard',digest);heavy=await loadRuleset('.','heavy',digest);});
const fixture=(name='recapture'):Script=>JSON.parse(readFileSync(`scenarios/${name}.json`,'utf8'));
const run=(d:Script,steps:number,rules=standard)=>advanceBy(createWorld(d,rules,digest),steps,digest);
const receipts=(s:Session,kind:string)=>s.commits.flatMap(c=>c.events).filter(e=>e.kind===kind).map(e=>e.data as Record<string,unknown>);
const replay=(s:Session)=>restore(JSON.parse(canonical(save(s,digest))),s.rules,digest);

test('G12: occupation changes the next military graph only; recovery before C1 has zero net transfer',()=>{
  const d=fixture(),first=run(d,19);
  expect(first.state.controls[1]).toMatchObject({militaryControlId:'south',administrationId:'north',legalOwnerId:'north'});
  expect(first.state.mapVersion).toBe(1);expect(first.state.cities[1]!.grain).toBe(5);
  expect(project(first,'s').cities.map(c=>c.id)).toEqual(['E']);
  const third=advanceBy(replay(first),7,digest);
  expect(receipts(third,'rejected').map(x=>x.id)).toEqual(['formerOwner','seizeStock']);
  expect(receipts(third,'dispatched').map(x=>x.intentId)).toEqual(['preLoss','occupierSupply']);
  expect(third.state.shipments.find(x=>x.intentId==='preLoss')!.dueWeekIndex).toBeNull();
  expect(third.state.cities[1]!.grain).toBe(5);
  const month=advanceBy(replay(third),13,digest);
  expect(receipts(month,'supplySummary').filter(x=>x.cityId==='C').map(x=>[x.militaryControlId,x.mapVersion])).toEqual([
    ['north',0],['north',0],['south',1],['south',1]]);
  expect(receipts(month,'cityTaken').map(x=>[x.weekIndex,x.militaryControlId])).toEqual([[1,'south'],[3,'north']]);
  expect(month.state.mapVersion).toBe(2);expect(month.state.cities[1]).toMatchObject({ownerId:'north',grain:12,gold:50});
  expect(month.state.controls[1]).toMatchObject({militaryControlId:'north',administrationId:'north',legalOwnerId:'north'});
  expect(receipts(month,'controlSettled')).toEqual([]);expect(receipts(month,'meritPosted')).toEqual([]);
  expect(month.state.balances.food).toBe(205-24);expect(month.state.shipments).toHaveLength(1);
  const next=advanceBy(replay(month),12,digest);
  expect(next.state.shipments).toHaveLength(0);expect(next.state.cities[1]!.grain).toBe(16);
  expect(receipts(next,'delivered').map(x=>x.amount)).toEqual([7,4]);
  d.intents.reverse();d.genesis.cities.reverse();d.genesis.roads.reverse();
  expect(run(d,51).commits).toEqual(next.commits);
  expect(()=>restore({...save(next,digest),version:'d4.5'},standard,digest)).toThrow('RULESET_MISMATCH');
});

test('W5 map revision is conditional and does not invalidate this week’s frozen receipt',()=>{
  const d=fixture();d.intents=[];d.facts=[0,1,2].map(weekIndex=>({weekIndex,kind:'road',roadId:'BC',open:weekIndex===0}));
  const s=run(d,39);expect(receipts(s,'warFrozen').map(x=>x.mapVersion)).toEqual([0,0,1,1]);
  expect(s.state.mapVersion).toBe(1);expect(receipts(s,'mapRevised')).toHaveLength(1);
});

test('G41: W0 appointed governor derives 1080 × 800 from a real four-pass route, private factors stay private',()=>{
  const d=fixture('passes'),s=run(d,12);
  const row=receipts(s,'governed').find(x=>x.cityId==='X')!;
  expect(row).toMatchObject({route:{cost:4,penalty:200},efficiency:864,factors:{executionPermille:1080,pathPermille:800,localBase:100}});
  expect(canonical(projectEvents(s,'ruler'))).not.toContain('executionPermille');
  expect(canonical(project(s,'ruler'))).not.toContain('"loyalty":80');
  d.genesis.roads[1]!.terrain='plain';expect(receipts(run(d,12),'governed').find(x=>x.cityId==='X')!.efficiency).toBe(918);
  d.genesis.roads[1]!.open=false;expect(receipts(run(d,12),'governed').find(x=>x.cityId==='X')!.efficiency).toBe(250);
  d.genesis.roads[1]!.penalty=50;expect(()=>parseScript(d)).toThrow(/penalty/);
});

test('G27: actual corps A and B read one W2 receipt and never reorder or rebill a and z',()=>{
  const d=fixture();d.intents=[];d.genesis.cities[0]!.grain=1;
  d.genesis.units=['z','a'].map((id,n)=>({...d.genesis.units[0]!,id,forceId:n?'B':'A',rationLineId:id,troopCount:25}));
  d.rosters=[];const s=run(d,12,heavy);
  expect(receipts(s,'supplySummary').find(r=>r.cityId==='B')!.corps).toEqual([
    {forceId:'A',needMilli:1000,paidMilli:0,shortfallMilli:1000},{forceId:'B',needMilli:1000,paidMilli:1000,shortfallMilli:0}]);
  expect(receipts(s,'fed').filter(r=>r.cityId==='B')).toMatchObject([{need:2,paid:1}]);
  expect(s.state.cities[0]!.grain).toBe(0);expect(s.state.balances.food).toBe(105);
  expect(replay(s).commits).toEqual(s.commits);
});

function massed():Script{
  const d=fixture();d.domains=['registry','war','economy','treaties'];
  const defenders=d.genesis.units[1]!,r=d.rosters![1]!;r.troopType='spear';
  const group=Array.from({length:20},(_,i)=>({...d.genesis.units[0]!,id:'u'+String(i).padStart(2,'0'),cityId:'C',troopCount:5,forceId:'one'}));
  d.genesis.units=[...group,defenders];d.rosters=[...group.map(u=>({...r,unitId:u.id,cohorts:[{...r.cohorts[0]!,id:'batch.'+u.id,troopCount:5}]})),r];
  const order:Intent={kind:'attack',seatId:'n',weekIndex:0,sequence:1,intentId:'coordinated',attackerUnitId:'u00',targetUnitId:defenders.id,forceId:'one'};
  d.intents=[order,order,{...order,attackerUnitId:'u19',forceId:'one',sequence:2,intentId:'spendAgain'}];return d;
}
test('G35: one coordinated field locks 20×5, uses one target carry, one reply, and one credit per eligible batch',()=>{
  const d=massed(),s=run(d,12);
  const hits=receipts(s,'battleResolved');expect(hits).toHaveLength(1);
  expect(hits[0]).toMatchObject({defenderTroopsAfter:90,defenderLoss:10,attackerLoss:5,defenderWounded:10,defenderDead:0});
  expect((hits[0]!.strikes as {loss:number}[]).map(x=>x.loss)).toEqual([1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0]);
  expect(receipts(s,'accepted')).toHaveLength(1);expect(receipts(s,'rejected')).toMatchObject([{id:'spendAgain',reason:'UNIT_BUSY'}]);
  expect(project(s,'n').remaining).toBe(4);expect(s.state.balances.people).toBe(200);
  expect(s.state.rosters.find(r=>r.unitId==='u02')!.cohorts[0]!.battleCount).toBe(1);
  expect(s.state.rosters.find(r=>r.unitId==='u03')!.cohorts[0]!.battleCount).toBe(0);
  expect(s.state.rosters.find(r=>r.unitId==='column')!.cohorts.every(c=>c.battleCount===1)).toBeTrue();
  expect(advanceBy(replay(run(d,10)),2,digest).commits).toEqual(s.commits);
  d.genesis.units.reverse();d.rosters!.reverse();d.intents.reverse();expect(run(d,12).commits).toEqual(s.commits);
});
test('a coordinated action cannot grant itself manual slots or an extra strike on a depleted target',()=>{
  const d=massed();d.intents=d.intents.slice(0,1);const command=d.intents[0]!;if(command.kind!=='attack')throw Error('fixture');
  command.sustain=true;const failed=run(d,12);expect(receipts(failed,'rejected')).toMatchObject([{reason:'INVALID_COORDINATION'}]);
  expect(project(failed,'n').remaining).toBe(5);command.sustain=false;
  d.genesis.units.at(-1)!.troopCount=d.rosters!.at(-1)!.cohorts[0]!.troopCount=1;
  const hit=receipts(run(d,12),'battleResolved')[0]!;
  expect(hit.strikes).toHaveLength(1);expect(hit.attackerLoss).toBe(0);expect(hit.defenderLoss).toBe(1);
});

test('a siege and a coordinated field contend for every supporting unit, in both initiative orders',()=>{
  for(const siegeFirst of [true,false]){
    const d=fixture(),g=d.genesis;
    g.borders!.push({id:'second',fromCityId:'E',toCityId:'B',distance:1});
    g.units.push({...g.units[1]!,id:'wing'});
    d.rosters!.push({...d.rosters![1]!,unitId:'wing',cohorts:[{...d.rosters![1]!.cohorts[0]!,id:'S2'}]});
    const siege=d.intents[0]!;if(siege.kind!=='act')throw Error('fixture');
    siege.args.unitId='wing';siege.sequence=siegeFirst?0:2;
    d.intents=[siege,d.intents[1]!,{weekIndex:1,seatId:'s',sequence:1,intentId:'strike',kind:'attack',
      attackerUnitId:'column',targetUnitId:'relief',forceId:'south.army'}];
    const s=run(d,19);
    expect(receipts(s,'accepted').filter(e=>e.seatId==='s').map(e=>e.id)).toEqual([siegeFirst?'besiege':'strike']);
    expect(receipts(s,'battleResolved')).toHaveLength(siegeFirst?0:1);
    expect(receipts(s,'cityTaken')).toHaveLength(siegeFirst?1:0);
    expect(s.state.rosters.find(r=>r.unitId==='wing')!.cohorts[0]!.battleCount).toBe(siegeFirst?0:1);
  }
});

test('a military ruler can see and withdraw stationed troops but cannot spend the occupied treasury',()=>{
  const d=fixture();d.intents=d.intents.slice(0,2).map(i=>({...i,weekIndex:0}));
  const march={kind:'act',domain:'war',action:'march',seatId:'s',weekIndex:1,sequence:0,intentId:'out',args:{unitId:'column',toCityId:'C'}} as const;
  d.intents.push(march,{...march,weekIndex:3,intentId:'back',args:{unitId:'column',toCityId:'E'}},
    {weekIndex:3,seatId:'s',sequence:1,intentId:'requisition',kind:'sendGrain',fromCityId:'C',toCityId:'E',amount:1});
  const before=run(d,26);expect(project(before,'s').units).toMatchObject([{id:'column',cityId:'C'}]);
  expect(project(before,'s').cities.map(c=>c.id)).toEqual(['E']);
  const close=advanceBy(replay(before),13,digest);
  expect(receipts(close,'marchOrdered').map(e=>e.toCityId)).toEqual(['C','E']);
  expect(receipts(close,'rejected')).toMatchObject([{id:'requisition'}]);
  expect(advanceBy(close,12,digest).state.units.find(x=>x.id==='column')!.cityId).toBe('E');
});
