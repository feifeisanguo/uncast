import {beforeAll,expect,test} from 'bun:test';
import {canonical,compare} from '../engine/core/canonical.ts';
import {advance,advanceBy,createWorld,projectEvents,restore,save,type Session} from '../engine/core/kernel.ts';
import {battleFacts} from '../engine/domain/battle-facts.ts';
import type {BattleOutcome} from '../engine/rules/battle.ts';
import type {EconomyState} from '../engine/rules/economy.ts';
import type {Params} from '../protocol/domain.ts';
import type {Intent,Script} from '../protocol/model.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

let rules:Awaited<ReturnType<typeof loadRuleset>>,base:Script;
beforeAll(async()=>{
  rules=await loadRuleset('.','standard',digest);
  base=await Bun.file('scenarios/recapture.json').json();
});
const id=(i:number)=>'u'+String(i).padStart(2,'0');
function field(sizes:number[],target:number):Script {
  const d=structuredClone(base),g=d.genesis;
  d.domains=['registry','war','economy','treaties'];
  g.seats.push({id:'watch',characterId:'watcher',role:'minister',factionId:'north',weeklyActionLimit:2});
  g.units=[...sizes.map((troopCount,i)=>({...g.units[0]!,id:id(i),cityId:'C',troopCount})),{...g.units[1]!,troopCount:target}];
  d.rosters=g.units.map(u=>({...d.rosters![0]!,unitId:u.id,
    cohorts:[{...d.rosters![0]!.cohorts[0]!,id:'batch.'+u.id,troopCount:u.troopCount}]}));
  const attack:Intent={kind:'attack',seatId:'n',weekIndex:0,sequence:1,intentId:'field',attackerUnitId:id(0),
    targetUnitId:'column',...(sizes.length>1?{forceId:'north.army'}:{})};
  d.intents=[attack,{...attack}];
  return d;
}
const run=(d:Script,steps=12)=>advanceBy(createWorld(d,rules,digest),steps,digest);
const replay=(s:Session)=>restore(JSON.parse(canonical(save(s,digest))),rules,digest);
const rows=(s:Session,seat:string)=>projectEvents(s,seat) as {seq:number;kind:string;data:Params}[];
const reports=(s:Session,seat:string,kind:string)=>rows(s,seat).filter(r=>r.kind===kind).map(r=>r.data);
const contributions=(s:Session,seat='n')=>reports(s,seat,'battleContribution').sort((a,b)=>compare(String(a.unitId),String(b.unitId)));
const losses=(s:Session)=>(s.state.domains.economy as EconomyState).losses;
function outcome(s:Session){
  const battles=s.commits.flatMap(c=>c.events).filter(e=>e.kind==='battleResolved'||e.kind==='battleRound');
  expect(battles).toHaveLength(1);
  return battles[0]!.data as BattleOutcome;
}

test('BTL-015: 4+4 vs 4, only the second strike contributes; personal loss reports remain intact',()=>{
  const d=field([4,4],4),before=run(d,11),s=advance(before,digest);
  expect(projectEvents(before,'n')).toEqual([]);
  const hit=outcome(s),facts=battleFacts(hit);
  expect(facts.contributions).toEqual([
    {unitId:'column',loss:0,dead:0,wounded:0},
    {unitId:'u00',loss:0,dead:0,wounded:0},
    {unitId:'u01',loss:1,dead:0,wounded:1}]);
  expect(contributions(s)).toEqual([{unitId:'u00',round:1,contributed:false},{unitId:'u01',round:1,contributed:true}]);
  expect(reports(s,'n','battleResolved')).toEqual([{unitId:'u00',loss:0,round:1,dead:0,wounded:0,troopCount:4}]);
  expect(reports(s,'s','battleResolved')).toEqual([{unitId:'column',loss:1,round:1,dead:0,wounded:1,troopCount:3}]);
  expect(contributions(s,'s')).toEqual([{unitId:'column',round:1,contributed:false}]);
  expect(s.state.rosters.map(r=>[r.unitId,r.cohorts.map(c=>c.battleCount)])).toEqual([
    ['column',[1,1]],['u00',[0]],['u01',[1]]]);
  expect(losses(s)).toEqual([{unitId:'u00',amount:0},{unitId:'column',amount:1}]);
  expect(s.state.balances.people).toBe(12);
  expect(advance(replay(before),digest,'reverse').commits).toEqual(s.commits);
  expect(replay(s).state.visibility).toEqual(s.state.visibility);
});

test('VIEW-001: same defender result conceals the number of attackers, observer and reconnect get no hidden seq',()=>{
  const single=run(field([8],4)),pair=run(field([4,4],4));
  expect(contributions(single)).toEqual([{unitId:'u00',round:1,contributed:true}]);
  expect(projectEvents(pair,'s')).toEqual(projectEvents(single,'s'));
  expect(projectEvents(pair,'watch')).toEqual(projectEvents(single,'watch'));
  expect(pair.state.visibility.public).toEqual(single.state.visibility.public);
  expect(rows(pair,'watch').filter(r=>r.kind.startsWith('battle'))).toEqual([]);
  expect(canonical(projectEvents(pair,'s'))).not.toContain('u0');
  expect(canonical(projectEvents(pair,'n'))).not.toContain('column');
  const restored=replay(pair);
  for(const seat of ['n','s','watch']){
    const stream=rows(pair,seat);
    expect(stream.map(r=>r.seq)).toEqual(stream.map((_,i)=>i+1));
    expect(projectEvents(restored,seat,1)).toEqual(stream.slice(1));
  }
});

test('INF-001: an officer commanded to lead only the support sees no lead or enemy receipt',()=>{
  const d=field([4,4],4);
  d.domains!.push('politics');
  d.genesis.seats.push({id:'officer',characterId:'general',role:'general',cityId:'B',factionId:'north',weeklyActionLimit:3});
  d.intents.push({kind:'act',domain:'politics',action:'command',intentId:'send',seatId:'n',weekIndex:0,sequence:0,
    args:{targetSeatId:'officer',orderId:'order',unitId:'u01'}},
    {kind:'act',domain:'politics',action:'answer',intentId:'reply',seatId:'officer',weekIndex:0,sequence:0,
      args:{orderId:'order',response:'obey'}});
  const s=run(d);
  expect(rows(s,'officer').filter(r=>r.kind.startsWith('battle'))).toMatchObject([
    {kind:'battleContribution',data:{unitId:'u01',round:1,contributed:true}}]);
  expect(projectEvents(replay(s),'officer')).toEqual(projectEvents(s,'officer'));
});

test('BTL-010: a sustained single pair uses this round’s result, not prior credits or fractional carry',()=>{
  const d=field([4],4);
  for(const order of d.intents)if(order.kind==='attack')order.sustain=true;
  const s=run(d,19);
  expect(contributions(s)).toEqual([{unitId:'u00',round:1,contributed:false},{unitId:'u00',round:2,contributed:true}]);
  expect(reports(s,'n','battleRound')).toEqual([{unitId:'u00',round:1,loss:0,dead:0,wounded:0,troopCount:4},
    {unitId:'u00',round:2,loss:1,dead:0,wounded:1,troopCount:3}]);
  expect(losses(s).map(l=>l.amount)).toEqual([0,0,1,1]);
  expect(advanceBy(replay(run(d)),7,digest).commits).toEqual(s.commits);
});

test('G35: 20×5 share ten effective hits; the one reply and defender total are booked only once',()=>{
  const d=field(Array(20).fill(5),100),s=run(d),hit=outcome(s);
  const facts=battleFacts(hit);
  expect(facts.losses).toEqual([{unitId:'u00',loss:5,dead:2,wounded:3,troopCount:0},
    {unitId:'column',loss:10,dead:0,wounded:10,troopCount:90}]);
  expect(contributions(s)).toEqual(Array.from({length:20},(_,i)=>({unitId:id(i),round:1,contributed:i%2===0})));
  expect(contributions(s,'s')).toEqual([{unitId:'column',round:1,contributed:true}]);
  expect(losses(s)).toEqual([{unitId:'u00',amount:5},{unitId:'column',amount:10}]);
  expect(s.state.balances.people).toBe(200);
  expect(battleFacts({...hit,strikes:hit.strikes!.toReversed(),supportRosters:hit.supportRosters!.toReversed()})).toEqual(facts);
  d.genesis.units.reverse();d.genesis.seats.reverse();d.rosters!.reverse();d.intents.reverse();
  const reversed=advanceBy(replay(run(d,10)),2,digest);
  expect(reversed.commits).toEqual(s.commits);
  expect(reversed.state.visibility).toEqual(s.state.visibility);
});

test('BTL-003: no credit for zero damage or a support slot skipped after the last defender fell',()=>{
  const zero=run(field([2,2],4));
  expect(contributions(zero)).toEqual([{unitId:'u00',round:1,contributed:false},{unitId:'u01',round:1,contributed:false}]);
  expect(zero.state.rosters.every(r=>r.cohorts.every(c=>c.battleCount===0))).toBeTrue();
  const short=run(field([5,5,5],1));
  expect(contributions(short)).toEqual([{unitId:'u00',round:1,contributed:true}]);
  expect(losses(short)).toEqual([{unitId:'u00',amount:0},{unitId:'column',amount:1}]);
  expect(short.state.rosters.filter(r=>['u01','u02'].includes(r.unitId)).map(r=>r.cohorts[0]!.battleCount)).toEqual([0,0]);
});
