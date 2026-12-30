import {expect,test} from 'bun:test';
import type {Action,Context,Frame} from '../protocol/domain.ts';
import type {Roster,Unit} from '../protocol/model.ts';
import {canonical,deepFreeze} from '../engine/core/canonical.ts';
import {fulfillMuster,reserveMusters} from '../engine/rules/muster.ts';
import {effectiveStats,verifyRosters} from '../engine/rules/roster.ts';
import {startCare} from '../engine/rules/recovery.ts';
import {registry,recallVeterans,veteranMass,registryFeed,registryAttrition,recordDesertions} from '../engine/rules/registry.ts';

function fixture(strengths=[60,0]){
  const units:Unit[]=strengths.map((troopCount,i)=>({id:`u${i}`,troopCount,ownerId:'f',cityId:'C',rationLineId:`r${i}`,
    morale:troopCount?20:0,routed:0,deserted:0}));
  const rosters:Roster[]=units.map(u=>({unitId:u.id,troopType:'spear',dead:0,cohorts:u.troopCount?
    [{id:`b${u.id}`,status:'active',training:80,battleCount:3,troopCount:u.troopCount}]:[]}));
  const world:Frame={worldId:'test',worldSeed:'0',randomProfile:'zero',weekIndex:0,roads:[],units,rosters,
    seats:[{id:'s',factionId:'f',weeklyActionLimit:8}],remaining:[{seatId:'s',points:8}],letters:{C:3},
    controls:[{cityId:'C',militaryControlId:'f',administrationId:'f',legalOwnerId:'f',gateDurability:0,resistanceLeft:null}],
    cities:[{id:'C',ownerId:'f',capitalId:'C',agriculture:0,commerce:0,grain:30,gold:100,cityMorale:100,citySecurity:80,
      populationPersons:50000,shortage:false,alienation:0,trainingSite:{ownerId:'f',region:true,level:1,technology:true,damaged:false}}]};
  const ctx:Context={world,weekIndex:0,phase:'W0',lockedIds:[],besiegedIds:[],hungryIds:[],actor:world.seats[0]!,orders:[],events:[],states:{}};
  let state=registry.init(world);
  function act(action:string,args:Action['args'],intentId=action){
    const result=registry.apply(state,ctx,{intentId,kind:'act',domain:'registry',action,args,weekIndex:ctx.weekIndex,seatId:'s',sequence:0});
    state=result.state;verifyRosters(world.units,world.rosters);
    return result;
  }
  function recruit(amount:number,intentId:string,index=0){
    const u=world.units[index]!,r=world.rosters[index]!;
    const {locks}=reserveMusters(world,world.rosters,[{kind:'recruit',unitId:u.id,amount,seatId:'s',intentId,sequence:0,weekIndex:ctx.weekIndex}],world.letters,[]);
    const result=fulfillMuster(locks[0]!,world.cities[0]!,u,r,world.letters.C!,false)!;
    const added=veteranMass(state,u,r,amount,ctx.weekIndex);
    const recalled=recallVeterans(state,u,r,result.unit,result.roster,ctx.weekIndex);
    state=recalled.state as typeof state;
    world.units[index]=recalled.unit;world.rosters[index]=recalled.roster;world.cities[0]=result.city;world.letters.C=result.letters;
    verifyRosters(world.units,world.rosters);
    return added;
  }
  const people=()=>world.cities[0]!.populationPersons!+world.units.reduce((n,u)=>n+u.troopCount+u.routed+u.deserted,0)+
    world.rosters.reduce((n,r)=>n+r.dead+r.cohorts.filter(c=>c.status==='wounded'||c.status==='captured').reduce((a,c)=>a+c.troopCount,0),0);
  const battleMass=()=>world.rosters.flatMap(r=>r.cohorts).reduce((n,c)=>n+c.troopCount*c.battleCount,0);
  return {world,ctx,act,recruit,people,battleMass,get state(){return state;},set state(value){state=value;}};
}

test('G44: 60 × 20 + 40 × 50 → 32; proportional split and merge preserve 180 person-battles',()=>{
  const f=fixture(),{world:w}=f;
  expect(f.recruit(40,'first')).toBe(2000n);
  expect(w.units[0]!.morale).toBe(32);
  expect(effectiveStats(w.rosters[0]!)).toEqual({troopCount:100,training:56,battleCount:1});
  f.ctx.weekIndex=1;
  expect(f.act('split',{unitId:'u0',targetUnitId:'u1',amount:40}).reject).toBeUndefined();
  expect(w.units.map(u=>[u.troopCount,u.morale,u.rationLineId])).toEqual([[60,32,'r0'],[40,32,'r0']]);
  expect(w.rosters.map(r=>r.cohorts.find(c=>c.training===80)!.troopCount)).toEqual([36,24]);
  expect(w.rosters.flatMap(r=>r.cohorts.map(c=>c.id))).not.toContain('bu0');
  expect(f.act('merge',{unitId:'u1',targetUnitId:'u0'}).reject).toBe('unitLocked');
  f.ctx.weekIndex=2;
  expect(f.act('merge',{unitId:'u1',targetUnitId:'u0'}).reject).toBeUndefined();
  expect(w.units.map(u=>[u.troopCount,u.morale])).toEqual([[100,32],[0,0]]);
  expect([f.people(),w.cities[0]!.gold,f.battleMass()]).toEqual([50060,60,180]);
});

test('BTL-016: allocate equal remainders by batch ID and destinations by unit ID; never touch wounds',()=>{
  const run=(ids:string[])=>{
    const f=fixture([10,0,0]),{world:w}=f;
    const c=w.rosters[0]!.cohorts[0]!;
    w.rosters[0]!.cohorts=[{...c,id:'b',troopCount:5},{...c,id:'a',troopCount:5,training:10},{...c,id:'w',status:'wounded',troopCount:1,exitMorale:7}];
    for(const targetUnitId of ids)expect(f.act('split',{unitId:'u0',targetUnitId,amount:1},targetUnitId).reject).toBeUndefined();
    expect(w.rosters[0]!.cohorts.find(b=>b.id==='w')?.exitMorale).toBe(7);
    expect(w.rosters.slice(1).map(r=>r.cohorts[0]!.training)).toEqual([10,80]);
    expect([f.people(),f.battleMass()]).toEqual([50011,33]);
    return canonical(w);
  };
  expect(run(['u2','u1'])).toBe(run(['u1','u2']));
});

test('BTL-016: merge floors once, rejects a third type and keeps source lines',()=>{
  const f=fixture([1,1,1,1]),{world:w}=f;
  w.units[1]!.morale=21;w.units[2]!.morale=22;
  w.rosters[1]!.troopType='cavalry';w.rosters[3]!.troopType='crossbow';
  for(const id of ['u1','u2'])expect(f.act('merge',{unitId:id,targetUnitId:'u0'},id).reject).toBeUndefined();
  expect(w.units[0]!.morale).toBe(21);
  const before=canonical(w);
  expect(f.act('merge',{unitId:'u3',targetUnitId:'u0'}).reject).toBe('tooManyTroopTypes');
  expect(canonical(w)).toBe(before);
  expect(w.rosters[0]!.cohorts).toContainEqual(expect.objectContaining({id:'bu1',troopType:'cavalry',rationLineId:'r1'}));
});

test('BTL-019: old residents are not a second population, cannot reset morale/history, pay exactly once',()=>{
  const f=fixture([10,20]),{world:w}=f;
  const order={unitId:'u0',amount:10};
  expect(f.act('retire',order).events[0]?.data).toMatchObject({from:'active',to:'resident',persons:10});
  f.state=registry.apply(f.state,{...f.ctx,actor:null},null).state;
  expect(f.act('retire',order).events).toEqual([]);
  expect(f.act('retire',order,'again').reject).toBe('invalidSplit');
  expect([f.people(),w.cities[0]!.populationPersons,w.cities[0]!.gold]).toEqual([50030,50010,100]);
  const u=w.units[1]!,r=w.rosters[1]!;
  expect(veteranMass(f.state,u,r,10,0)).toBe(500n);
  expect(veteranMass(f.state,{...u,cityId:'D'},r,10,4)).toBe(500n);
  expect(veteranMass(f.state,u,{...r,troopType:'cavalry'},10,4)).toBe(500n);
  f.ctx.weekIndex=4;
  expect(f.recruit(10,'again',1)).toBe(200n);
  expect(w.rosters[1]!.cohorts).toContainEqual(expect.objectContaining({id:'bu0',rationLineId:'r0',training:80,battleCount:3,troopCount:10}));
  expect([f.people(),f.battleMass(),w.units[1]!.morale,w.cities[0]!.populationPersons,w.cities[0]!.gold,w.letters.C]).toEqual([50030,90,20,50000,90,2]);
  expect(f.state.retired).toHaveLength(0);
  expect(veteranMass(f.state,w.units[1]!,w.rosters[1]!,1,4)).toBe(50n);
});

test('BTL-019: chronological recall splits old batches, then fills only the shortfall with recruits',()=>{
  const f=fixture([10,10,10]),{world:w}=f;
  w.units[1]!.morale=11;
  f.act('retire',{unitId:'u1',amount:10},'old');
  f.ctx.weekIndex=1;f.act('retire',{unitId:'u0',amount:10},'newer');
  f.ctx.weekIndex=4;
  deepFreeze(f.state);
  expect(f.recruit(12,'partial',2)).toBe(150n);
  expect(f.state.retired[0]?.batch.troopCount).toBe(8);
  expect(f.recruit(11,'rest',2)).toBe(310n);
  expect([f.battleMass(),f.people(),w.cities[0]!.gold]).toEqual([90,50030,77]);
  expect(w.rosters[2]!.cohorts.filter(c=>c.battleCount===0).map(c=>c.troopCount)).toEqual([3]);
});

test('WAR-008 → BTL-019: 4 missing, 96 routed; only documented arrivals can enter care at zero morale',()=>{
  const f=fixture([100]),{world:w}=f;
  const before=w.units[0]!,roster=w.rosters[0]!;
  before.deserted=7;before.morale=6;
  const bill=registryFeed(w.units,w.rosters,0,10);
  const out=registryAttrition(f.state,w.units,w.rosters,bill,true,40,6,0);
  f.state=out.state as typeof f.state;w.units=out.units;w.rosters=out.rosters;
  expect(w.units[0]).toMatchObject({troopCount:0,deserted:11,routed:96,morale:0});
  expect(recordDesertions(f.state,before,out.units[0]!,roster,out.rosters[0]!,0)).toEqual(f.state);
  f.ctx.weekIndex=1;
  const args={unitId:'u0',amount:4,cityId:'C'};
  expect(f.act('identifyDeserters',{...args,amount:5}).reject).toBe('unknownDeserters');
  expect(f.act('identifyDeserters',args).reject).toBeUndefined();
  expect(f.act('identifyDeserters',args,'replay').reject).toBe('unknownDeserters');
  expect(w.units[0]).toMatchObject({troopCount:0,deserted:7,routed:100});
  expect(startCare(w.units[0]!,w.rosters[0]!,'care').map(o=>o.exitMorale)).toEqual([0,0]);
  expect([f.people(),f.battleMass(),w.cities[0]!.populationPersons,w.cities[0]!.gold]).toEqual([50107,300,50000,100]);
});

test('ECO-005: merged unit has one receipt; only the 50 unpaid soldiers on r1 can desert',()=>{
  const f=fixture([50,50]),{world:w}=f;
  f.act('merge',{unitId:'u1',targetUnitId:'u0'});
  const bill=registryFeed(w.units,w.rosters,1,20);
  expect(bill.shares).toEqual([{id:'u0',needMilli:2000,paidMilli:1000,hungry:true}]);
  expect(bill.hungryLines).toEqual(['r1']);
  const result=registryAttrition(f.state,w.units,w.rosters,bill,true,40,6,0);
  expect(result.units[0]).toMatchObject({troopCount:98,deserted:2,morale:14});
  expect(result.rosters[0]!.cohorts.map(c=>[c.id,c.troopCount])).toEqual([['bu0',50],['bu1',48]]);
});

test('BTL-016/019: denial leaves the isolated world and registry untouched',()=>{
  const f=fixture(),{ctx,world:w}=f;
  for(const change of [()=>ctx.lockedIds=['u1'],()=>ctx.lockedIds=['u0'],()=>{ctx.lockedIds=[];ctx.besiegedIds=['C'];},
    ()=>{ctx.besiegedIds=[];w.cities[0]!.trainingSite!.damaged=true;},()=>{w.cities[0]!.trainingSite!.damaged=false;w.controls[0]!.militaryControlId='enemy';},
    ()=>{w.controls[0]!.militaryControlId='f';ctx.actor={...w.seats[0]!,role:'governor',cityId:'D'};}]){
    change();const before=canonical([w,f.state]);
    expect(f.act('split',{unitId:'u0',targetUnitId:'u1',amount:5}).reject).toBeDefined();
    expect(canonical([w,f.state])).toBe(before);
  }
  expect(registry.view(f.state,{...w.seats[0]!,factionId:'enemy'},w)).toEqual([]);
});
