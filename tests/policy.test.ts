import { expect, test } from 'bun:test';
import { domainInputs } from '../engine/core/queries.ts';
import type { Action, Context, Frame, Notice } from '../protocol/domain.ts';
import type { City, Intent } from '../protocol/model.ts';
import { specs } from '../protocol/domains/economy.ts';
import { initControls } from '../engine/rules/conquest.ts';
import { economy } from '../engine/rules/economy.ts';
import { reserveMusters } from '../engine/rules/muster.ts';
import { plannedProduction } from '../engine/rules/policy.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';
const rates=(await loadRuleset('.','standard',digest)).gameplay!.policy!;

function fixture() {
  const city:City={id:'X',ownerId:'old',capitalId:'X',agriculture:50,commerce:25,cityDefense:40,
    cityMorale:60,citySecurity:80,alienation:0,shortage:false,populationPersons:50500,grain:11,gold:100};
  const world:Frame={worldId:'world',worldSeed:'seed',randomProfile:'zero',weekIndex:0,cities:[city],roads:[],
    controls:initControls([city]),letters:{X:3},remaining:[{seatId:'a',points:1}],
    seats:[{id:'a',role:'governor',cityId:'X',factionId:'old',weeklyActionLimit:3},
      {id:'b',role:'ruler',factionId:'new',weeklyActionLimit:6},{id:'m',role:'minister',factionId:'old',weeklyActionLimit:3}],
    units:[{id:'u',cityId:'X',ownerId:'old',rationLineId:'u',troopCount:300,morale:80,deserted:0,routed:0}],
    rosters:[{unitId:'u',troopType:'spear',dead:0,cohorts:[{id:'c',status:'active',troopCount:300,training:80,battleCount:3}]}]};
  world.controls[0]!.gateDurability=317;
  const state=economy.init(world);
  const ctx:Context={world,phase:'M4',weekIndex:0,actor:null,states:{},orders:[],events:[],lockedIds:[],besiegedIds:[],hungryIds:[]};
  let sequence=0;
  function order(policy:string,seatId='a',weekIndex=ctx.weekIndex):Action {
    return {kind:'act',action:'policy',domain:'economy',seatId,weekIndex,intentId:'i'+(++sequence),sequence,args:{cityId:'X',policy}};
  }
  function apply(o:Action|null) {
    return economy.apply(state,{...ctx,actor:world.seats.find(s=>s.id===o?.seatId)??null},o);
  }
  function reserve(...amounts:number[]) {
    const intents:Intent[]=amounts.map((amount,i)=>({kind:'recruit',unitId:'u',seatId:'a',weekIndex:ctx.weekIndex,
      intentId:'r'+i,sequence:i,amount}));
    return reserveMusters({...world,domains:{economy:state}},world.rosters,intents,world.letters,[],rates);
  }
  return {city,world,state,ctx,order,apply,reserve,plan:()=>plannedProduction(city,state,8,rates)};
}

for (const [policy,grain,gold,cap,defensePermille] of [
  ['develop',120,60,54,1000],['attack',100,45,78,900],['defend',100,50,66,1300],
  ['transport',90,55,60,1000],['manual',100,50,60,1000],
] as const) test(`ECO-001/002: ${policy} applies once before weekly deposits and reservations`,()=>{
  const f=fixture(),o=f.order(policy);
  expect(f.apply(o).reject).toBeUndefined();
  expect(f.apply(o).events).toEqual([]);
  expect(f.apply(null).reject).toBeUndefined();
  expect(f.plan()).toEqual({cityId:'X',grain:Array(4).fill(grain),gold:Array(4).fill(gold)});
  expect(economy.view(f.state,f.world.seats[0]!,f.world,{policy:rates})).toMatchObject({policies:[{cityId:'X',policy,defensePermille}]});
  expect(f.world.controls[0]!.gateDurability).toBe(317);
  expect(f.reserve(cap-1,2)).toMatchObject({locks:[{amount:cap-1}],rejected:[{id:'r1',reason:'CAP_EXCEEDED'}]});
  expect(f.reserve(cap).locks).toHaveLength(1);
  expect(f.world.letters.X).toBe(2);
  expect(f.world.remaining[0]!.points).toBe(1);
  expect(f.city).toMatchObject({grain:11,gold:100,populationPersons:50500});
});

test('ECO-001: closed enum, scope, execution window and local letter failures are free and preserve the plan',()=>{
  const f=fixture();
  expect(specs.policy).toEqual({phase:'M4',wal:0,fields:{cityId:'city',policy:['develop','attack','defend','transport','manual']}});
  expect(f.apply(f.order('attack')).reject).toBeUndefined();
  const forged=f.order('develop');
  forged.args.ratePermille=1400;
  expect(f.apply(forged).reject).toBe('invalidPolicy');
  expect(f.apply(f.order('constructor')).reject).toBe('invalidPolicy');
  expect(f.apply(f.order('develop','m')).reject).toBe('outOfScope');
  expect(f.apply(f.order('develop','a',4)).reject).toBe('orderNotEffective');
  f.ctx.phase='W0';
  expect(f.apply(f.order('develop')).reject).toBe('outOfScope');
  f.ctx.phase='M4';
  f.world.controls[0]!.militaryControlId='new';
  expect(f.apply(f.order('develop')).reject).toBe('outOfScope');
  f.world.controls[0]!.militaryControlId='old';
  expect(f.world.letters.X).toBe(2);
  f.world.letters={X:0,Y:3};
  expect(f.apply(f.order('develop')).reject).toBe('quotaShort');
  expect(f.world.letters).toEqual({X:0,Y:3});
  expect(f.plan().gold).toEqual([45,45,45,45]);
});

test('G31: C1 transfer gap rejects both proposals, including a premature new grant; W0 never reopens M4',()=>{
  for (const previous of ['manual','develop']) {
    const f=fixture();
    if (previous==='develop') expect(f.apply(f.order(previous)).reject).toBeUndefined();
    f.apply(null);
    f.city.ownerId='new';
    f.world.controls=initControls([f.city]);
    f.ctx.weekIndex=f.world.weekIndex=4;
    f.ctx.states=domainInputs('economy',{},{pendingAccess:['X']},[]);
    const letters=f.world.letters.X;
    expect(f.apply(f.order('develop')).reject).toBe('outOfScope');
    expect(f.apply(f.order('transport','b')).reject).toBe('outOfScope');
    f.state.grants.push({cityId:'X',seatId:'b'});
    expect(f.apply(f.order('transport','b')).reject).toBe('outOfScope');
    expect(f.apply(null).reject).toBeUndefined();
    expect(f.world.letters.X).toBe(letters);
    expect(f.plan().grain).toEqual(previous==='manual'?[100,100,100,100]:[120,120,120,120]);
    f.ctx.phase='W0';
    f.ctx.states=domainInputs('economy',{},{pendingAccess:[]},[]);
    f.apply(null);
    f.ctx.phase='M4';
    expect(f.apply(f.order('transport','b')).reject).toBe('phaseClosed');
    f.ctx.weekIndex=f.world.weekIndex=8;
    expect(f.apply(f.order('transport','b')).reject).toBeUndefined();
    expect(f.plan().grain).toEqual([90,90,90,90]);
  }
});

test('ECO-002: W0 efficiency affects only recruitment, once; isolation blocks new commands',()=>{
  const f=fixture();
  function govern(week:number,efficiency:number) {
    f.ctx.phase='W0';
    f.ctx.weekIndex=f.world.weekIndex=week;
    f.ctx.events=[{ledger:'authority',kind:'governed',data:{cityId:'X',efficiency}}];
    expect(f.apply(null).reject).toBeUndefined();
    f.ctx.events=[];
    f.ctx.phase='M4';
    f.ctx.weekIndex=f.world.weekIndex=week+1;
  }
  govern(3,745);
  expect(f.apply(f.order('attack')).reject).toBeUndefined();
  expect(f.reserve(58,1).rejected).toEqual([{id:'r1',reason:'CAP_EXCEEDED'}]);
  expect(f.plan().gold).toEqual([45,45,45,45]);
  // 60 × 1.3 × 0.455 = 35.49. Prematurely rounding the rate to 592 would admit 36.
  govern(7,455);
  expect(f.reserve(35,1).rejected).toEqual([{id:'r1',reason:'CAP_EXCEEDED'}]);
  govern(11,250);
  expect(f.apply(f.order('develop')).reject).toBe('CITY_ISOLATED');
  expect(f.reserve(1).locks).toHaveLength(0);
  expect(f.world.letters.X).toBe(2);
});

test('ECO-004/012: round the month once, only core W2 posts; repeated observation balances at C2',()=>{
  const f=fixture();
  f.city.agriculture=11;
  f.city.commerce=1;
  expect(plannedProduction(f.city,undefined,5)).toEqual({cityId:'X',grain:[13,13,13,16],gold:[1,1,1,2]});
  expect(()=>plannedProduction(f.city,{policies:[{cityId:'X',policy:'custom'}]},5)).toThrow('invalidPolicy');
  expect(()=>plannedProduction(f.city,{policies:[...f.state.policies,...f.state.policies]},5)).toThrow('invalidPolicy');
  expect(f.apply(f.order('transport')).reject).toBeUndefined();
  f.apply(null);
  const plan=plannedProduction(f.city,f.state,5,rates);
  expect(plan).toEqual({cityId:'X',grain:[12,12,12,14],gold:[1,1,1,3]});
  for (let week=0;week<4;week++) {
    const grain=plan.grain[week]!,gold=plan.gold[week]!;
    f.city.grain+=grain;
    f.city.gold+=gold;
    const receipt:Notice={kind:'produced',ledger:'material',data:{cityId:'X',grain,gold}};
    Object.assign(f.ctx,{phase:'W2',weekIndex:week,events:[receipt,receipt]});
    expect(f.apply(null).reject).toBeUndefined();
    expect(f.apply(null).events).toEqual([]);
  }
  f.ctx.phase='C2';
  expect(f.apply(null).reject).toBeUndefined();
  expect(f.city).toMatchObject({grain:61,gold:106});
  expect(f.state.vouchers).toHaveLength(4);
});
