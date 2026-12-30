import {beforeAll,expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {Notice} from '../protocol/domain.ts';
import type {Script,Seat} from '../protocol/model.ts';
import {advanceBy,createWorld,project,projectEvents,restore,save} from '../engine/core/kernel.ts';
import {observe,visibleCities,visibleUnits} from '../engine/core/front.ts';
import {blankVisibility,capture,since} from '../engine/core/visibility.ts';
import {plan} from '../engine/ai/decide.ts';
import type {PoliticsState} from '../engine/rules/politics.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';

let rules:Awaited<ReturnType<typeof loadRuleset>>;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);});
const load=(name:string):Script=>JSON.parse(readFileSync(`scenarios/${name}.json`,'utf8'));
function script(){
  const d=load('campaign');d.domains=['politics'];d.intents=[];
  const seat=(id:string):Seat=>({id,characterId:'actor.'+id,factionId:'north',weeklyActionLimit:3});
  d.genesis.seats=[{...seat('lord'),role:'ruler'},{...seat('local'),role:'governor',cityId:'C'},
    {...seat('officer'),role:'general',cityId:'C'},{...seat('staff'),role:'minister'},seat('free'),
    {...seat('southSeat'),role:'ruler',factionId:'south'}];
  return d;
}
const start=()=>createWorld(script(),rules,digest);
const rows=(items:{id:string}[])=>items.map(x=>x.id);
const production:Notice={ledger:'material',kind:'produced',data:{cityId:'C',grain:90,gold:80}};
const combat:Notice={ledger:'material',kind:'battleRound',data:{attackerUnitId:'garrison',attackerLoss:3,
  defenderUnitId:'raiders',defenderLoss:12,defenderTroopsAfter:888}};
const loss:Notice={ledger:'information',kind:'lossObserved',data:{loss:15}};

test('ROLE-001: Genesis and W6 use the same city and unit grants for people and AI',()=>{
  const first=start();
  for(const s of [first,advanceBy(first,12,digest)]){
    for(const [id,cities,units] of [['lord',['A','B','C','D'],['garrison']],['local',['C'],['garrison']],
      ['officer',[],['garrison']],['staff',[],[]],['free',[],[]]] as const){
      const seat=s.state.seats.find(a=>a.id===id)!;
      const view=observe(s.state,{...seat,controller:'ai'},[]);
      expect(rows(visibleCities(s.state,seat))).toEqual([...cities]);
      expect(rows(visibleUnits(s.state,seat))).toEqual([...units]);
      expect(rows(view.cities)).toEqual([...cities]);expect(rows(view.units)).toEqual([...units]);
      expect(Object.keys(view.remainingOrders!)).toEqual([...cities]);
      expect(project(s,id).cities).toEqual(view.cities);
      expect(project(s,id).units).toEqual(view.units);
    }
  }
});

test('INF-001: changing unseen enemy numbers, identity and fortifications cannot change AI input or proposals',()=>{
  const a=start().state,b=structuredClone(a);
  Object.assign(b.units.find(x=>x.id==='raiders')!,{troopCount:888,id:'hidden'});
  b.cities.find(c=>c.id==='E')!.cityDefense=70;
  for(const seat of a.seats.filter(x=>x.factionId==='north')){
    const ai={...seat,controller:'ai' as const};
    const before=observe(a,ai,[]),after=observe(b,ai,[]);
    expect(before.contacts).toEqual([]);expect(after).toEqual(before);
    expect(plan({...after,domains:['politics']},null)).toEqual(plan({...before,domains:['politics']},null));
  }
});

test('ROLE-001 / VIEW-001: pending, owner, binding, frozen scope and suspension only narrow authority',()=>{
  const first=start().state;
  for(const reason of ['pending','city','legal','administration','military','scope','missing','limit','suspended','dismissed','replaced']){
    const w=structuredClone(first),p=w.domains.politics as PoliticsState;
    const seat=w.seats.find(x=>x.id==='local')!,old={...seat};
    const control=w.controls.find(c=>c.cityId==='C')!,auth=p.authority.find(a=>a.seatId===seat.id)!;
    switch(reason){
      case 'pending':w.pendingAccess=['C'];break;
      case 'city':w.cities.find(c=>c.id==='C')!.ownerId='south';break;
      case 'legal':control.legalOwnerId='south';break;
      case 'administration':control.administrationId='south';break;
      case 'military':control.militaryControlId='south';break;
      case 'scope':auth.cityIds=[];break;
      case 'missing':p.authority=[];break;
      case 'limit':auth.limit=0;break;
      case 'suspended':p.suspended.push({...auth});break;
      case 'dismissed':delete seat.role;break;
      case 'replaced':seat.characterId='replacement';break;
    }
    for(const caller of [seat,old]){
      expect(visibleCities(w,caller)).toEqual([]);expect(visibleUnits(w,caller)).toEqual([]);
      expect(observe(w,caller,[])).toMatchObject({cities:[],units:[],contacts:[],remainingOrders:{}});
    }
    expect(since(capture(blankVisibility(),w,[production,combat,loss],'W6'),seat,0)).toEqual([
      {seatId:seat.id,seq:1,weekIndex:0,phase:'W6',kind:'lossObserved',data:{loss:15}}]);
  }
});

test('VIEW-001: succession restarts from public history; no inherited receipt, military report or private seq',()=>{
  const w=structuredClone(start().state),seat=w.seats.find(x=>x.id==='officer')!,old={...seat};
  const week=capture(blankVisibility(),w,[production,combat,loss],'W6');
  expect(since(week,old,0)).toMatchObject([{seq:1,kind:'battleRound',data:{unitId:'garrison',loss:3}},{seq:2,kind:'lossObserved'}]);
  seat.characterId='replacement';
  const receipt:Notice={kind:'accepted',ledger:'authority',data:{id:'previous',seatId:seat.id,remaining:1}};
  const month=capture(week,w,[combat,receipt,production,loss],'C6');
  expect(since(month,old,0)).toEqual([]);
  expect(since(month,seat,0)).toEqual([1,2].map(seq=>({seatId:seat.id,seq,phase:seq===1?'W6':'C6',weekIndex:0,kind:'lossObserved',data:{loss:15}})));
});

test('INF-001: an obeyed command grants one remote unit, never the treasury, including replay',()=>{
  const d=script();d.genesis.seats.find(x=>x.id==='officer')!.cityId='B';
  d.intents=[{kind:'act',domain:'politics',action:'command',intentId:'send',seatId:'lord',weekIndex:0,sequence:0,
    args:{targetSeatId:'officer',orderId:'order',unitId:'garrison'}},
    {kind:'act',domain:'politics',action:'answer',intentId:'reply',seatId:'officer',weekIndex:0,sequence:0,args:{orderId:'order',response:'obey'}}];
  const genesis=createWorld(d,rules,digest);expect(project(genesis,'officer').units).toEqual([]);
  const week=advanceBy(genesis,12,digest),replayed=restore(save(week,digest),rules,digest);
  expect(replayed.commits).toEqual(week.commits);
  for(const s of [week,replayed]){
    const seat=s.state.seats.find(a=>a.id==='officer')!;
    expect(rows(visibleUnits(s.state,seat))).toEqual(['garrison']);
    expect(rows(observe(s.state,seat,[]).units)).toEqual(['garrison']);
    expect(projectEvents(s,seat.id).some(e=>(e as Notice).kind==='produced')).toBeFalse();
    expect(project(s,seat.id).cities).toEqual([]);expect(rows(project(s,seat.id).units)).toEqual(['garrison']);
  }
});

test('INF-001: military assignment does not disclose payments or survive imprisonment or pending control',()=>{
  const w=structuredClone(start().state),seat=w.seats.find(a=>a.id==='officer')!;
  const rest:Notice={kind:'rested',ledger:'material',data:{unitId:'garrison',paid:123,morale:80}};
  const week=capture(blankVisibility(),w,[production,rest],'W6');
  expect(since(week,seat,0)).toEqual([{seatId:seat.id,seq:1,weekIndex:0,phase:'W6',kind:'rested',data:{unitId:'garrison',morale:80}}]);
  w.pendingAccess=['C'];expect(visibleUnits(w,seat)).toEqual([]);
  w.pendingAccess=[];
  const p=w.domains.politics as PoliticsState;
  p.suspended.push({...p.authority.find(x=>x.seatId===seat.id)!});
  expect(visibleUnits(w,seat)).toEqual([]);expect(observe(w,seat,[]).units).toEqual([]);
  expect(since(capture(week,w,[combat,rest,loss],'W6'),seat,1)).toEqual([
    {seatId:seat.id,seq:2,weekIndex:0,phase:'W6',kind:'lossObserved',data:{loss:15}}]);
});

test('legacy: unbound scripts retain faction scope and frontier AI still issues a ranged attack',()=>{
  const s=createWorld(load('campaign'),rules,digest);
  expect(rows(project(s,'commander').cities)).toEqual(['A','B','C','D']);
  expect(rows(project(s,'commander').units)).toEqual(['garrison']);
  const frontier=advanceBy(createWorld(load('frontier'),rules,digest),12,digest);
  expect(frontier.commits[0]!.events.some(e=>e.kind==='aiOrder'&&(e.data as {kind:string}).kind==='attack')).toBeTrue();
});
