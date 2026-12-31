import {expect,test} from 'bun:test';
import {briefing} from '../engine/core/briefing.ts';
import {advanceBy,createWorld,enqueue,restore,save,type Session} from '../engine/core/kernel.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {digest} from '../simulator/cli.ts';
import {createCommons} from '../simulator/commons.ts';
import {desk,type Catalog,type Window} from '../simulator/dynasty/orders.ts';
import {loadRuleset} from '../simulator/loader.ts';
import type {CampaignResponse,Choice,Front,PickOrder} from '../web/campaign.ts';

const yellow='f609',rules=await loadRuleset('.','yellow',digest);
const {atlas,units}=chronicle(rules,[]);
const catalog:Catalog={atlas,names:new Map(units.map(u=>[u.id,u.name])),gameplay:rules.gameplay!};
const opening:Window={phase:'W0',windowId:'W0.0',deadline:0,locked:false};
function scenario(){
  return chronicle(rules,atlas.factions.filter(f=>f.playable).map(f=>f.id)).script;
}
function orders(s:Session,map=atlas){return desk(briefing(s,yellow),{...catalog,atlas:map},opening);}
function between(choices:Choice[],city:string,target:string){
  return choices.filter(c=>c.city===city&&c.target===target&&['调运','行军'].includes(c.group));
}
const route=['c4','c7','c17','c19'];

test('ROUTE-001: weighted open roads, reversed declaration and travel, no path',()=>{
  const script=scenario(),roads=script.genesis.roads;
  const first=roads.find(r=>r.id==='road.c4.c7')!;
  first.cost=4;
  const choices=orders(createWorld(script,rules,digest)).choices;
  for(const [from,to,path] of [['c4','c19',route],['c19','c4',route.toReversed()]] as const){
    const trips=between(choices,from,to);
    expect(trips).toHaveLength(3);
    for(const c of trips)expect(c.itinerary).toEqual({cities:path,weeks:6});
  }
  expect(between(choices,'c6','c17')[0]!.itinerary).toEqual({cities:['c6','c7','c17'],weeks:2});
  roads.reverse();script.genesis.cities.reverse();script.genesis.units.reverse();
  expect(orders(createWorld(script,rules,digest)).choices).toEqual(choices);
  first.open=false;
  const cut=createWorld(script,rules,digest);
  expect(briefing(cut,yellow).quote('c4','c19')).toBeUndefined();
  expect(between(orders(cut).choices,'c4','c19')).toEqual([]);
});

test('VIEW-001: a hidden winning hop is neither disclosed nor replaced by a visible detour',()=>{
  const s=createWorld(scenario(),rules,digest);
  const pending={...s,state:{...s.state,pendingAccess:['c7']}};
  const b=briefing(pending,yellow);
  expect(b.view.cities.some(x=>x.id==='c7')).toBeFalse();
  expect(b.quote('c7','c17')).toBeUndefined();
  expect(b.quote('c6','c6')).toBeUndefined();
  expect(b.quote('c6','c10')).toBeUndefined();
  expect(b.quote('c6','c17')).toEqual({}); // c8 is also two hops, but loses the tie
  expect(()=>briefing(s,'neutral')).toThrow('NOT_AUTHORIZED');
  const noRoad={...atlas,roads:atlas.roads.filter(edge=>!edge.includes('c7')||!edge.includes('c17'))};
  expect(noRoad.roads).toHaveLength(atlas.roads.length-1);
  const noCity={...atlas,cities:atlas.cities.filter(x=>x.id!=='c7')};
  for(const [source,d] of Object.entries({pending:orders(pending),road:orders(s,noRoad),city:orders(s,noCity)})){
    const hidden=between(d.choices,'c4','c19');
    expect(hidden).toHaveLength(3);
    for(const c of hidden){
      expect(Object.hasOwn(c,'itinerary'),`${source}: ${JSON.stringify(c)}`).toBeFalse();
      expect(JSON.stringify(c)).not.toContain('c7');
      expect(c.hint).not.toMatch(/\d+ 周/);
    }
    expect(between(d.choices,'c6','c17').some(c=>c.itinerary)).toBeFalse();
    expect(between(d.choices,'c6','c8')[0]!.itinerary).toEqual({cities:['c6','c8'],weeks:1});
  }
});

test('VIEW-001: passage is not city access; a domestic tie still wins',()=>{
  const s=createWorld(scenario(),rules,digest);
  // A current f132 passage makes c17 -> c18 -> c21 cheaper, but c18 is not administered.
  const passage={beneficiary:yellow,revokedAt:null,terms:{actionType:'passage',obligorId:'f132',startWeekIndex:0,endWeekIndex:3}};
  const treaties={...s.state.domains.treaties as object,agreements:[passage]};
  const granted={...s,state:{...s.state,domains:{...s.state.domains,treaties}}};
  const b=briefing(granted,yellow);
  expect(b.view.cities.some(c=>c.id==='c18')).toBeFalse();
  expect(b.route('c17','c21')).toBe(2);
  expect(b.quote('c17','c21')).toEqual({});
  expect(b.quote('c17','c20')).toEqual({itinerary:{cities:['c17','c19','c20'],weeks:2}});
  const trips=between(orders(granted).choices,'c17','c21');
  expect(trips).toHaveLength(2);
  for(const c of trips){
    expect(Object.hasOwn(c,'itinerary')).toBeFalse();
    expect(JSON.stringify(c)).not.toMatch(/c18|f132|\d+ 周/);
  }
});

test('yellow W0: real march, reinforcement and grain follow the quote; speed changes ETA, not cost',()=>{
  const start=createWorld(scenario(),rules,digest),d=orders(start);
  const march=between(d.choices,'c6','c41').find(c=>c.name==='移驻')!;
  const aid=between(d.choices,'c4','c19').find(c=>c.name==='增援赵弘')!;
  const grain=between(d.choices,'c4','c19').find(c=>c.name==='运粮')!;
  expect(march.itinerary).toEqual({cities:['c6','c7','c17','c19','c20','c21','c41'],weeks:6});
  expect(aid.itinerary).toEqual({cities:route,weeks:3});
  expect(grain.itinerary).toEqual(aid.itinerary);
  const intents=d.compile([{id:march.id},{id:aid.id},{id:grain.id,amount:10}]);
  expect(intents).toMatchObject([
    {kind:'act',domain:'war',action:'march',args:{unitId:'army.c6',toCityId:'c41'}},
    {kind:'act',domain:'war',action:'reinforce',args:{unitId:'army.c4',targetUnitId:'army.c19'}},
    {kind:'sendGrain',fromCityId:'c4',toCityId:'c19',amount:10},
  ]);
  const first=advanceBy(enqueue(start,intents,digest),12,digest);
  expect(first.state.shipments[0]).toMatchObject({nodeId:'c7',dueWeekIndex:3});
  expect(first.state.units.find(u=>u.id==='army.c6')!.cityId).toBe('c6');
  const archive=save(first,digest);
  expect(JSON.stringify(archive)).not.toContain('itinerary');
  const second=advanceBy(restore(archive,rules,digest),7,digest);
  expect(second.state.shipments[0]!.nodeId).toBe('c17');
  expect(second.state.units.find(u=>u.id==='army.c6')!.cityId).toBe('c20');
  expect(second.state.units.find(u=>u.id==='army.c19')).toMatchObject({troopCount:5550});
  const third=advanceBy(second,7,digest);
  expect(third.state.units.find(u=>u.id==='army.c6')!.cityId).toBe('c41');
  expect(third.state.shipments[0]!.nodeId).toBe('c19');
  const fourth=advanceBy(third,7,digest);
  expect(fourth.state.shipments).toHaveLength(0);
  expect(fourth.commits[3]!.events.find(e=>e.kind==='delivered')?.data).toMatchObject({amount:10,toCityId:'c19'});
});

test('campaign JSON: display-only quotes, old picks, forged field refusal and lock retry',async()=>{
  const api=createCommons(),base='http://localhost:9000';
  let cookie='';
  async function post(data:unknown,status=200){
    const body=JSON.stringify(data);
    const response=await api(new Request(base+'/api/campaign',{method:'POST',body,headers:{
      origin:base,cookie,'content-type':'application/json','content-length':String(new TextEncoder().encode(body).length),
    }}),base,9000);
    expect(response.status).toBe(status);
    cookie=response.headers.get('set-cookie')?.split(';')[0]??cookie;
    return await response.json() as CampaignResponse;
  }
  const month=(await post({op:'create',name:'甲',seat:yellow,multiplayer:false})).table!.game!;
  const lock=(v:Front,orders:PickOrder[])=>({op:'lock',window:v.window,orders});
  expect(month.choices.every(c=>!Object.hasOwn(c,'itinerary'))).toBeTrue();
  const week=(await post(lock(month,[]))).table!.game!;
  expect(week.window).toBe('W0.0');
  for(const c of week.choices){
    if(!['行军','调运'].includes(c.group)){
      expect(Object.hasOwn(c,'itinerary')).toBeFalse();continue;
    }
    const {cities,weeks}=c.itinerary!;
    expect(cities[0]).toBe(c.city);expect(cities.at(-1)).toBe(c.target);
    expect(weeks).toBe(cities.length-1); // yellow declares unit-cost roads
    for(const [i,id] of cities.entries()){
      expect(week.cities.find(x=>x.id===id)?.details).toBeDefined();
      if(i)expect(atlas.roads.some(edge=>edge.includes(cities[i-1]!)&&edge.includes(id))).toBeTrue();
    }
  }
  const trips=between(week.choices,'c4','c19');
  expect(trips).toHaveLength(3);
  for(const c of trips)expect(c.itinerary).toEqual({cities:route,weeks:3});
  const id=trips.find(c=>c.name==='运粮')!.id;
  await post({op:'lock',window:week.window,orders:[{id,amount:10,itinerary:trips[0]!.itinerary}]},400);
  expect((await post({op:'view'})).table!.game).toEqual(week);
  const request=lock(week,[{id,amount:10}]);
  let next=(await post(request)).table!.game!;
  expect((await post(request)).table!.game).toEqual(next);
  while(next.phase==='battle')next=(await post(lock(next,[]))).table!.game!;
  expect(next.reports.some(r=>r.text.includes('南皮 → 小沛，发运 10 粮'))).toBeTrue();
});
