import {beforeAll,expect,test} from 'bun:test';
import {advance,advanceBy,createWorld,restore,save,schedule} from '../engine/core/kernel.ts';
import {previewHunger,remainingHunger} from '../engine/rules/hunger.ts';
import type {Script} from '../protocol/model.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

let rules:CompiledRuleset;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);});
const base:Script=await Bun.file('scenarios/skirmish.json').json();
function scenario(morale:number,grain:number){
  const d=structuredClone(base);
  d.domains=['tactics'];
  for(const u of d.genesis.units){
    u.morale=morale;
    d.genesis.cities.find(c=>c.id===u.cityId)!.grain=grain;
  }
  return d;
}
const through=(d:Script,phase:'W3'|'W4'|'W6')=>advanceBy(createWorld(d,rules,digest),schedule.indexOf(phase)+1,digest);

test('BTL-009: W3 only previews; unpaid regulars at six route before either strike, no service credit',()=>{
  const d=scenario(6,0);
  d.facts.push({kind:'siege',cityId:'C',weekIndex:0,encirclement:60});
  const before=through(d,'W3');
  const preview=previewHunger(before.candidate!);
  expect(preview.map(r=>[r.unitId,r.due,r.applied,r.morale])).toEqual([['garrison',6,6,0],['raiders',6,6,0]]);
  expect(previewHunger(before.candidate!)).toEqual(preview);
  expect(before.candidate!.state.units.map(u=>u.morale)).toEqual([6,6]);
  const opening=advance(before,digest);
  expect(opening.state.units.map(u=>u.morale)).toEqual([6,6]);
  expect(opening.candidate!.events.filter(e=>e.kind==='hungerApplied').map(e=>e.data)).toEqual(preview);
  expect(opening.candidate!.state.units.map(u=>[u.morale,u.troopCount,u.routed])).toEqual([[0,0,100],[0,0,100]]);
  const sealed=advanceBy(opening,2,digest);
  expect(sealed.state.units).toEqual(opening.candidate!.state.units);
  expect(sealed.state.cities.find(c=>c.id==='C')).toMatchObject({shortage:true,cityMorale:70});
  expect(sealed.state.rosters.map(r=>[r.dead,r.cohorts[0]!.battleCount])).toEqual([[0,0],[0,0]]);
  expect(sealed.state.balances.people).toBe(200);
  expect(restore(save(sealed,digest),rules,digest).commits).toEqual(sealed.commits);
});

test('BTL-009: a starving attacker cannot withdraw first or trade hits with a funded defender',()=>{
  const d=scenario(6,0);
  d.genesis.cities.find(c=>c.id==='E')!.grain=3;
  d.intents.push({kind:'act',domain:'tactics',action:'order',intentId:'retire',weekIndex:0,sequence:1,
    seatId:'commander',args:{unitId:'garrison',targetUnitId:'raiders',operation:'withdraw'}});
  const week=through(d,'W6'),events=week.commits[0]!.events;
  expect(events.filter(e=>e.kind==='hungerApplied').map(e=>e.phase)).toEqual(['W4']);
  expect(events.filter(e=>e.kind==='unitExited').map(e=>e.data)).toMatchObject([{unitId:'garrison',routed:100}]);
  expect(events.some(e=>e.kind==='battleEnded'&&(e.data as {result:string}).result==='withdrawal')).toBe(false);
  expect(week.state.units.map(u=>[u.troopCount,u.morale])).toEqual([[0,0],[100,6]]);
});

test('WAR-003: three grain pays 3000 milli exactly; empty stores do not cancel either action',()=>{
  const d=scenario(6,3);
  // With tactics enabled a missing order means maintain, not an attack.
  for(const [seatId,unitId,targetUnitId] of [['commander','garrison','raiders'],['observer','raiders','garrison']] as const){
    d.intents.push({kind:'act',domain:'tactics',action:'order',intentId:'strike.'+unitId,seatId,weekIndex:0,sequence:1,
      args:{unitId,targetUnitId,operation:'attack'}});
  }
  const s=through(d,'W6');
  expect(s.commits[0]!.events.filter(e=>e.kind==='rejected')).toEqual([]);
  expect(s.state.cities.filter(c=>['C','E'].includes(c.id)).map(c=>[c.grain,c.shortage])).toEqual([[0,false],[0,false]]);
  expect(s.commits[0]!.events.filter(e=>e.kind==='hungerApplied')).toHaveLength(0);
  expect(s.state.units.map(u=>[u.troopCount,u.morale,u.routed])).toEqual([[91,6,0],[88,6,0]]);
});

test('WAR-008: partial ration, combat and idle units share a siege pool but never a morale debit',()=>{
  for(const registry of [false,true]){
    const d=scenario(70,2);
    if(registry)d.domains!.push('registry');
    d.genesis.cities.find(c=>c.id==='E')!.grain=3;
    d.genesis.units.push({...d.genesis.units[0]!,id:'reserve',rationLineId:'z'});
    const r=d.rosters![0]!;
    r.cohorts[0]!.training=0;
    d.rosters!.push({...r,unitId:'reserve',cohorts:[{...r.cohorts[0]!,id:'reserve-main',training:70}]});
    d.facts.push({kind:'siege',cityId:'C',weekIndex:0,encirclement:60});
    const round=through(d,'W4');
    expect(round.candidate!.hunger).toEqual([{weekIndex:0,unitId:'garrison',needMilli:3000,paidMilli:2000,due:9,applied:9,morale:61}]);
    expect(round.candidate!.state.units.map(u=>u.morale)).toEqual([61,70,70]);
    const week=advanceBy(round,2,digest);
    expect(week.state.units.map(u=>u.morale)).toEqual([61,70,65]);
    expect(week.state.units.map(u=>u.deserted)).toEqual([4,0,4]);
    expect(week.state.cities.find(c=>c.id==='C')!.cityMorale).toBe(68);
    expect(week.state.balances.people).toBe(300);
  }
});

test('legacy skirmish: W5 uses pre-credit quality once, including the recruit drag and veteran mitigation',()=>{
  const d=scenario(70,0);
  delete d.domains;
  Object.assign(d.rosters![0]!.cohorts[0]!,{training:0,battleCount:1});
  d.rosters![1]!.cohorts[0]!.training=70;
  const round=through(d,'W4');
  expect(round.candidate!.state.units.map(u=>u.morale)).toEqual([70,70]);
  expect(round.candidate!.state.rosters[0]!.cohorts[0]!.battleCount).toBe(2);
  expect(advanceBy(round,2,digest).state.units.map(u=>u.morale)).toEqual([61,65]);
  const low=scenario(6,0);delete low.domains;
  expect(through(low,'W6').state.units.map(u=>u.routed)).toEqual([91,88]);
});

test('WAR-003: a sustained battle gets fresh receipts each week, no extra debit on restore or retry',()=>{
  const d=scenario(70,3),order=d.intents[0]!;
  if(order.kind!=='attack')throw Error('fixture');
  order.sustain=true;
  const first=through(d,'W6');
  expect(first.state.units.map(u=>u.morale)).toEqual([70,70]);
  const next=advanceBy(restore(save(first,digest),rules,digest),14,digest);
  expect(next.commits.map(c=>c.events.filter(e=>e.kind==='hungerApplied').map(e=>e.data))).toMatchObject([
    [],[{weekIndex:1,morale:64},{weekIndex:1,morale:64}],[{weekIndex:2,morale:58},{weekIndex:2,morale:58}],
  ]);
  expect(next.state.units.map(u=>u.morale)).toEqual([58,58]);
  d.intents.push({...order});d.genesis.units.reverse();d.rosters!.reverse();
  expect(advanceBy(createWorld(d,rules,digest),next.steps,digest).commits).toEqual(next.commits);
});

test('WAR-008 G14: five already paid in the same group leaves one, unrelated losses do not count',()=>{
  const d=scenario(70,0),u=d.genesis.units[0]!;
  const receipt={weekIndex:0,unitId:u.id,needMilli:3000,paidMilli:0,due:6,applied:5,morale:65};
  expect(remainingHunger(0,[receipt],d.rosters!,6)({...u,morale:57})).toBe(1);
  expect(remainingHunger(0,[{...receipt,applied:6}],d.rosters!,6)(u)).toBe(0);
  expect(()=>remainingHunger(1,[receipt],d.rosters!,6)).toThrow('INVALID_HUNGER_RECEIPT');
  expect(()=>remainingHunger(0,[receipt,receipt],d.rosters!,6)).toThrow('INVALID_HUNGER_RECEIPT');
});
