import {beforeAll,expect,test} from 'bun:test';
import type {Script} from '../protocol/model.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {advance,createWorld,schedule} from '../engine/core/kernel.ts';
import {Room} from '../engine/core/room.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

let rules:CompiledRuleset;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);});
const base:Script=await Bun.file('scenarios/initiative.json').json();
const north='northSeat',south='southSeat';
function scenario(first:'A'|'B'|'tie'='B'){
  const d=structuredClone(base);d.domains=['tactics'];d.intents=[];
  d.genesis.initiative![0]!.commandPrep=first==='A'?5:first==='tie'?4:3;
  return d;
}
function submit(room:Room,seatId:string,windowId:string,orders:unknown[]){
  expect(room.receive(seatId,{op:'submit',id:'send.'+windowId,windowId,orders},room.checkpoint().journal.now)).toMatchObject({status:'locked'});
}
function start(d:Script,reverse=false){
  const room=Room.create(d,rules,digest,0,{durationMs:10});room.tick(10);
  for(const seat of reverse?[south,north]:[north,south])submit(room,seat,'W0.0',seat===north?[{...base.intents[0]!,weekIndex:0}]:[]);
  return room;
}
function wave(room:Room,id:string,...seats:string[]){
  const {journal}=room.checkpoint();
  expect(room.paused).toBeFalse();
  expect(journal.window.windowId).toBe(id);
  expect(journal.window.slots.map(s=>s.seatId)).toEqual(seats);
}
function tactic(unitId:string,targetUnitId:string,seatId:string,operation:'attack'|'withdraw'|'hold',sequence=1,weekIndex=0){
  return {kind:'act',domain:'tactics',action:'order',intentId:`play.${unitId}.${weekIndex}`,seatId,
    weekIndex,sequence,args:{unitId,targetUnitId,operation}} as const;
}
function play(room:Room,seatId:string,operation:'attack'|'withdraw'|'hold'){
  const {world,journal}=room.checkpoint();
  const [unitId,targetUnitId]=seatId===north?['A','B']:['B','A'];
  submit(room,seatId,journal.window.windowId,[tactic(unitId,targetUnitId,seatId,operation,1,world.state.weekIndex)]);
}
function settle(d:Script,reverse=false){
  const script=reverse?{...d,intents:d.intents.toReversed()}:d;
  let result=createWorld(script,rules,digest);
  for(let i=0;i<=schedule.indexOf('W6');i++)result=advance(result,digest,reverse?'reverse':'forward');
  return result;
}
const counts=(room:Room)=>room.checkpoint().world.state.units.map(u=>u.troopCount);
const points=(room:Room)=>room.checkpoint().world.state.remaining.map(r=>r.points);

test('NET-001 / AI-002: both human deadlines maintain, without strikes or tactical charges',()=>{
  const room=start(scenario());wave(room,'W4.0.1',south);room.tick(room.deadline!);
  wave(room,'W4.0.2',north);room.tick(room.deadline!);wave(room,'W0.1');
  expect(counts(room)).toEqual([1000,1000]);expect(points(room)).toEqual([2,3]);
  const {world,journal}=room.close(),events=world.commits[0]!.events;
  expect(journal.facts.filter(f=>f.kind==='basicOrderFilled').map(f=>f.seatId)).toEqual([south,north]);
  expect(events.filter(e=>e.kind==='basicOrderFilled').map(e=>e.data)).toMatchObject([
    {unitId:'B',kind:'maintain',weeklyCost:0},{unitId:'A',kind:'maintain',weeklyCost:0}]);
  expect(events.filter(e=>e.kind==='battleRound').map(e=>e.data)).toMatchObject([{attackerLoss:0,defenderLoss:0}]);
});

for(const first of ['A','B'] as const){
  const [one,two]=first==='A'?[north,south] as const:[south,north] as const;
  test(`BTL-001: ${first} wins initiative, next round reverses strike order`,()=>{
    const room=start(scenario(first));
    wave(room,'W4.0.1',one);play(room,one,'attack');wave(room,'W4.0.2',two);play(room,two,'attack');
    expect(counts(room)).toEqual(first==='A'?[910,900]:[900,910]);
    room.tick(room.deadline!);wave(room,'W4.1.1',two);play(room,two,'attack');wave(room,'W4.1.2',one);play(room,one,'attack');
    expect(counts(room)).toEqual(first==='A'?[820,818]:[818,820]);room.close();
  });
  test(`BTL-014: withdrawal after ${first}'s strike preserves the hit and charges each acting seat once`,()=>{
    const room=start(scenario(first));play(room,one,'attack');wave(room,'W4.0.2',two);
    expect(room.checkpoint().world.commits).toHaveLength(0);
    play(room,two,'withdraw');wave(room,'W0.1');
    expect(counts(room)).toEqual(first==='A'?[1000,900]:[900,1000]);expect(points(room)).toEqual([1,2]);
    const {world}=room.close(),victim=first==='A'?'B':'A';
    expect(world.state.encounters).toEqual([]);
    const receipts=world.commits[0]!.events.filter(e=>e.kind==='accepted'&&(e.data as {action?:string}).action==='order');
    expect(receipts.map(e=>e.phase)).toEqual(['W4','W4']);
    expect(world.state.units.find(u=>u.id===victim)?.morale).toBe(45);
    expect(world.commits[0]!.events.filter(e=>e.kind==='battleRound').map(e=>e.data)).toMatchObject([
      first==='A'?{attackerLoss:0,defenderLoss:100}:{attackerLoss:100,defenderLoss:0}]);
    expect(world.commits[0]!.events.filter(e=>e.kind==='unitExited').map(e=>e.data)).toMatchObject([{unitId:victim,reason:'withdrawal'}]);
  });
  test(`BTL-002: ${first} withdraws first, no opposing slot or charge`,()=>{
    const room=start(scenario(first));wave(room,'W4.0.1',one);play(room,one,'withdraw');wave(room,'W0.1');
    expect(counts(room)).toEqual([1000,1000]);expect(points(room)).toEqual(first==='A'?[1,3]:[2,2]);
    const {world}=room.close();expect(world.state.encounters).toEqual([]);
    expect(world.commits[0]!.events.filter(e=>e.kind==='basicOrderFilled'||e.kind==='battleRound')).toEqual([]);
    expect(world.commits[0]!.events.filter(e=>e.kind==='battleEnded').map(e=>e.data)).toMatchObject([{unitId:first,result:'withdrawal'}]);
  });
  test(`BTL-001: ${first} kills the last soldier, but holding leaves a reply window`,()=>{
    const d=scenario(first),i=first==='A'?1:0;
    d.genesis.units[i]!.troopCount=d.rosters![i]!.cohorts[0]!.troopCount=1;
    const room=start(d);wave(room,'W4.0.1',one);play(room,one,'attack');wave(room,'W0.1');
    expect(counts(room)).toEqual(first==='A'?[1000,0]:[0,1000]);
    expect(points(room)).toEqual(first==='A'?[1,3]:[2,2]);room.close();
    const held=start(d);play(held,one,'hold');wave(held,'W4.0.2',two);held.close();
  });
}

test('BTL-002 / AI-002: NO_WAL rejects a lethal strike, maintains and leaves the reply available',()=>{
  const d=scenario('A');d.genesis.seats[0]!.weeklyActionLimit=1;
  d.genesis.units[1]!.troopCount=d.rosters![1]!.cohorts[0]!.troopCount=1;
  const room=start(d);wave(room,'W4.0.1',north);play(room,north,'attack');wave(room,'W4.0.2',south);
  play(room,south,'hold');wave(room,'W0.1');expect(counts(room)).toEqual([1000,1]);expect(points(room)).toEqual([0,2]);
  const events=room.close().world.commits[0]!.events;
  expect(events.filter(e=>e.kind==='rejected').map(e=>e.data)).toMatchObject([{seatId:north,reason:'NO_WAL'}]);
  expect(events.filter(e=>e.kind==='basicOrderFilled').map(e=>e.data)).toMatchObject([{unitId:'A',kind:'maintain',weeklyCost:0}]);
});

test('CLOCK-001: ties share one window and pre-hit armies, independent of submission, restore and replay order',()=>{
  function run(reverse:boolean){
    let room=start(scenario('tie'),reverse);wave(room,'W4.0.1',north,south);
    play(room,reverse?south:north,'attack');wave(room,'W4.0.1',north,south);
    expect(room.checkpoint().world.commits).toHaveLength(0);
    if(reverse)room=Room.restore(room.close(),rules,digest);
    play(room,reverse?north:south,'attack');wave(room,'W0.1');
    expect(counts(room)).toEqual([900,900]);expect(points(room)).toEqual([1,2]);
    return room.close().world;
  }
  const direct=run(false),reversed=run(true);
  expect(reversed.commits).toEqual(direct.commits);
  const script=structuredClone(direct.script);script.genesis.initiative!.reverse();
  expect(settle(script,true).commits).toEqual(direct.commits);
});

test('G30: one shared WAL goes to the earlier wave, then to the lower sequence within a wave',()=>{
  for(const sameWave of [false,true]){
    const d=scenario('A'),g=d.genesis;
    for(const [i,id] of ['C','D'].entries()){
      const r=d.rosters![i]!;
      g.units.push({...g.units[i]!,id,rationLineId:id});
      d.rosters!.push({...r,unitId:id,cohorts:[{...r.cohorts[0]!,id:id+'.main'}]});
      g.initiative!.push({...g.initiative![i]!,unitId:id});
    }
    if(!sameWave)g.initiative![2]!.commandPrep=3;
    d.intents=[{...base.intents[0]!,weekIndex:0},
      {kind:'attack',intentId:'second',attackerUnitId:'C',targetUnitId:'D',seatId:north,sequence:1,weekIndex:0,sustain:true},
      tactic('A','B',north,'attack',2),tactic('C','D',north,'attack',1)];
    const result=settle(d);
    expect(result.state.units.map(u=>u.troopCount)).toEqual(sameWave?[1000,1000,1000,900]:[1000,900,1000,1000]);
    expect(result.state.remaining.map(r=>r.points)).toEqual([0,3]);
    expect(result.commits[0]!.events.filter(e=>e.kind==='rejected').map(e=>e.data)).toMatchObject([
      {id:sameWave?'play.A.0':'play.C.0',reason:'NO_WAL'}]);
    expect(settle(d,true).commits).toEqual(result.commits);
  }
});

test('INTENT-001: a pre-submitted reply to a withdrawing first mover never spends WAL',()=>{
  const d=scenario();d.intents=[{...base.intents[0]!,weekIndex:0},tactic('A','B',north,'attack'),tactic('B','A',south,'withdraw')];
  const result=settle(d);
  expect(result.state.remaining.map(r=>r.points)).toEqual([2,2]);
  expect(result.state.units.map(u=>u.troopCount)).toEqual([1000,1000]);
  expect(result.commits[0]!.events.filter(e=>e.kind==='rejected').map(e=>e.data)).toMatchObject([{id:'play.A.0',reason:'BATTLE_ENDED'}]);
  expect(settle(d,true).commits).toEqual(result.commits);
});

test('BTL-009: losing high morale before the strike changes whether a reply survives',()=>{
  for(const paid of [false,true]){
    const d=scenario();d.genesis.units[1]!.morale=80;d.genesis.cities[1]!.grain=paid?30:29;
    d.genesis.units[0]!.troopCount=d.rosters![0]!.cohorts[0]!.troopCount=101;
    const room=start(d);wave(room,'W4.0.1',south);play(room,south,'attack');
    if(!paid){wave(room,'W4.0.2',north);play(room,north,'hold');}
    wave(room,'W0.1');expect(counts(room)).toEqual([paid?0:1,1000]);
    expect(room.close().world.state.units[1]!.morale).toBe(paid?80:74);
  }
});

test('BTL-009: W2 arrears routing either side at six morale suppress both windows',()=>{
  for(const i of [0,1]){
    const d=scenario();d.genesis.units[i]!.morale=6;d.genesis.cities[i]!.grain=0;
    const room=start(d);wave(room,'W0.1');expect(points(room)).toEqual([2,3]);
    const {world}=room.close();expect(world.state.units[i]).toMatchObject({morale:0,troopCount:0,routed:1000});
    expect(world.commits[0]!.events.filter(e=>e.kind==='hungerApplied')).toHaveLength(1);
  }
});
