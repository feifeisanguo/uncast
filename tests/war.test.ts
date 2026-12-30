import {describe,expect,test} from 'bun:test';
import {domainInputs} from '../engine/core/queries.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';
import type {Action,Context,Frame,Notice,Params} from '../protocol/domain.ts';
import type {Phase} from '../protocol/model.ts';
import {initControls} from '../engine/rules/conquest.ts';
import {verifyRosters} from '../engine/rules/roster.ts';
import {marching,war} from '../engine/rules/war.ts';
import {canonical} from '../engine/core/canonical.ts';

const rules=await loadRuleset('.','standard',digest);
// A --4-- B --4-- C. E has approaches to B and C; F is a second attacker.
function fixture(){
  const cities=['A','B','C','D','E','F'].map(id=>({id,ownerId:id==='E'?'east':id==='F'?'west':'north',
    capitalId:id,agriculture:0,commerce:0,grain:100,gold:10,cityMorale:60,citySecurity:70,alienation:0,shortage:false,cityDefense:5}));
  const units=['A','C','C','E','E','F'].map((cityId,i)=>({cityId,id:'u'+i,ownerId:cities.find(c=>c.id===cityId)!.ownerId,
    troopCount:i===0?20:100,morale:70,deserted:0,routed:0,rationLineId:'r'+i}));
  const world:Frame={worldId:'war',worldSeed:'test',randomProfile:'zero',weekIndex:0,letters:{},remaining:[],cities,units,
    roads:['AB','BC','AD','DC'].map((id,i)=>({id,from:id[0]!,to:id[1]!,cost:i<2?4:6,penalty:0,open:true})),
    borders:['BE','CE','CF'].map(id=>({id,fromCityId:id[0]!,toCityId:id[1]!})),controls:initControls(cities),
    seats:['north','east','west'].map(id=>({id,factionId:id,weeklyActionLimit:6,role:'ruler'})),
    rosters:units.map(u=>({unitId:u.id,troopType:'spear',dead:0,cohorts:[{id:'c'+u.id,status:'active',training:50,battleCount:1,troopCount:u.troopCount}]}))};
  const state=war.init(world),events:Notice[]=[];
  const ctx:Context={phase:'W0',actor:null,world,weekIndex:0,lockedIds:[],hungryIds:[],besiegedIds:[],orders:[],states:domainInputs('war',{},{gameplay:rules.gameplay},[]),events};
  let seq=0;
  function step(phase:Phase,o:Action|null=null){
    const result=war.apply(state,{...ctx,weekIndex:world.weekIndex,phase,actor:o?world.seats.find(x=>x.id===o.seatId)!:null,
      lockedIds:[...ctx.lockedIds,...marching(state)]},o);
    events.push(...result.events);return result;
  }
  function order(action:string,args:Params,seatId='north'){
    return step('W0',{action,args,domain:'war',kind:'act',intentId:'id'+(++seq),sequence:seq,weekIndex:world.weekIndex,seatId}).reject;
  }
  function week(){for(const phase of war.phases)step(phase);world.weekIndex++;}
  const logs=(kind:string)=>events.filter(e=>e.kind===kind).map(e=>e.data);
  return {world,state,ctx,step,order,week,logs};
}
const aid={unitId:'u0',targetUnitId:'u1'};
const siege={unitId:'u3',cityId:'C',method:'persuade',encirclement:60};
const opening={cityId:'C',factionId:'east',method:'persuade'};

describe('WAR-002/003: physical route and one supply store',()=>{
  test('ETA, partial edge, closure, reroute, no teleport or second debit',()=>{
    const {state,world,order,week,logs}=fixture();
    expect(marching(undefined)).toEqual([]);
    expect(order('march',{unitId:'u0',toCityId:'C'})).toBeUndefined();
    expect(order('reinforce',aid)).toBe('unitLocked');
    week();expect(marching(state)).toEqual(['u0']);expect(state.transits[0]).toMatchObject({etaWeekIndex:2,supplyCityId:'A'});
    world.roads[0]!.open=false;
    week();expect(state.transits[0]).toMatchObject({nodeId:'A',edgeId:'AD',edgeLeft:2,etaWeekIndex:3});
    world.roads[2]!.open=false;
    week();expect(state.transits[0]).toMatchObject({nodeId:'A',etaWeekIndex:null,supplyCityId:'A'});
    expect(logs('routeLost')).toHaveLength(1);
    world.roads[0]!.open=true;
    week();expect(world.units[0]!.cityId).toBe('B');expect(state.transits[0]!.supplyCityId).toBe('B');
    week();expect(world.units[0]!.cityId).toBe('C');expect(marching(state)).toEqual([]);
    expect(world.cities.map(x=>x.grain)).toEqual([100,100,100,100,100,100]);
  });
  test('military control, scoped authority, disjoint locks and ungranted passage',()=>{
    const {world,ctx,order,state}=fixture();
    const args={unitId:'u0',toCityId:'C'};
    expect(order('march',args,'east')).toBe('outOfScope');
    ctx.lockedIds=['u0'];expect(order('march',args)).toBe('unitLocked');ctx.lockedIds=[];
    world.controls[1]!.militaryControlId='east';world.roads[2]!.open=false;
    expect(order('march',args)).toBe('routeLost');expect(marching(state)).toEqual([]);
    expect(order('march',{...args,toCityId:'E'})).toBe('routeLost');
    expect(order('reinforce',{...aid,targetUnitId:'u3'})).toBe('invalidReinforcement');
    world.rosters[1]!.troopType='cavalry';expect(order('reinforce',aid)).toBe('invalidReinforcement');
  });
  test('borrowed transit changes position, not ownership or access to allied stocks',()=>{
    const {world,ctx,state,order,week}=fixture();
    world.controls[1]!.militaryControlId='east';
    ctx.states=domainInputs('war',{treaties:{declarations:[],agreements:[{beneficiary:'north',revokedAt:null,
      terms:{actionType:'passage',obligorId:'east',startWeekIndex:0,endWeekIndex:1}}]}},{gameplay:rules.gameplay},[]);
    expect(order('march',{unitId:'u0',toCityId:'C'})).toBeUndefined();week();week();
    expect(state.transits[0]).toMatchObject({nodeId:'B',supplyCityId:'A'});expect(world.units[0]!.cityId).toBe('A');
    week();expect(state.transits[0]!.etaWeekIndex).toBeNull();expect(world.units[0]!.cityId).not.toBe('C');
  });
});
describe('WAR-004: W3 admission',()=>{
  test('no early entry, active cohorts move once, wounded do not move, locked receiver gets no extra turn',()=>{
    const {world,state,ctx,order,week,step,logs}=fixture();
    world.rosters[0]!.cohorts.push({id:'hurt',status:'wounded',training:90,battleCount:2,troopCount:3});
    ctx.lockedIds=['u1'];expect(order('reinforce',aid)).toBeUndefined();week();week();
    expect(world.units[1]!.troopCount).toBe(100);expect(world.units[0]!.cityId).toBe('B');
    step('W1');expect(world.units[1]!.troopCount).toBe(100);step('W3');step('W3');
    expect(world.units.slice(0,2).map(u=>u.troopCount)).toEqual([0,120]);
    expect(world.rosters[0]!.cohorts.map(c=>c.id)).toEqual(['hurt']);
    expect(world.rosters[1]!.cohorts.map(c=>c.id)).toEqual(['cu0','cu1']);
    verifyRosters(world.units,world.rosters);expect(marching(state)).toEqual([]);
    expect(logs('forceAdmitted')).toHaveLength(1);expect(logs('contactRequested')).toHaveLength(0);
  });
  test('two pickets stop the relief column before the city, one request and zero damage in war',()=>{
    const {world,state,order,week,logs}=fixture();
    order('reinforce',aid);week();week();
    for(const unitId of ['u4','u3'])expect(order('intercept',{unitId,targetUnitId:'u0'},'east')).toBeUndefined();
    week();expect(logs('contactRequested')).toEqual([{attackerUnitId:'u3',targetUnitId:'u0',battleId:canonical(['war',2,'u0','u3'])}]);
    expect(world.units[0]!.cityId).toBe('B');expect(world.units.slice(0,2).map(u=>u.troopCount)).toEqual([20,100]);
    expect(marching(state)).toEqual(['u0']);expect(logs('forceAdmitted')).toHaveLength(0);
  });
  test('W2 receipt is read once; a continuing W4 lock suspends the route until release',()=>{
    const {world,state,ctx,order,week,logs,step}=fixture();
    order('reinforce',aid);week();step('W1');
    ctx.events=[{kind:'fed',ledger:'material',data:{cityId:'B',shares:[{id:'u0',paidMilli:500,needMilli:600}]}}];
    step('W2');step('W2');step('W3');expect(logs('supplySettled')).toEqual([{unitId:'u0',cityId:'B',paidMilli:500,shortfallMilli:100,routeLost:false}]);
    ctx.events=[];world.weekIndex++;
    ctx.states=domainInputs('war',{},{gameplay:rules.gameplay,encounters:[{attackerUnitId:'u3',targetUnitId:'u0'}]},[]);week();
    expect(state.transits[0]).toMatchObject({nodeId:'B',etaWeekIndex:null});
    expect(world.units[1]!.troopCount).toBe(100);expect(logs('contactRequested')).toEqual([]);
    ctx.states=domainInputs('war',{},{gameplay:rules.gameplay},[]);week();expect(world.units[1]!.troopCount).toBe(120);
    expect(logs('forceAdmitted')).toHaveLength(1);
  });
  test('evade uses real formation speed; below the guarantee does not imply combat',()=>{
    for(const fast of [false,true]){
      const {world,order,week,logs}=fixture();
      if(fast)world.rosters[0]!.troopType='cavalry';
      order('march',{unitId:'u0',toCityId:'C',policy:'evade'});week();
      order('intercept',{unitId:'u3',targetUnitId:'u0'},'east');week();
      expect(logs(fast?'contactEvaded':'missingEncounterRule')).toHaveLength(1);
      expect(logs('contactRequested')).toEqual([]);
    }
  });
});

describe('WAR-005/006/007: siege is not a second battle resolver',()=>{
  test('four assault methods, tunnel only breaches on week three, no gate reset or occupation',()=>{
    for(const method of ['assault','flood','fire','tunnel']){
      const {world,order,week,logs,state}=fixture();
      const args:Params={unitId:'u3',cityId:'C',method};
      if(method!=='assault')expect(order('siege',args,'east')).toBe('missingSiegeConfig');
      if(method==='tunnel')args.tunnelWeeks=3;
      if(method==='fire')args.initialEffect='igniteStores';
      if(method==='flood')args.initialEffect='breachLevee';
      expect(order('siege',args,'east')).toBeUndefined();
      if(method==='tunnel'){week();week();expect(logs('assaultPrepared')).toEqual([]);expect(logs('contactRequested')).toEqual([]);}
      week();expect(logs('assaultPrepared')).toHaveLength(1);expect(logs('contactRequested')).toHaveLength(1);
      expect(world.controls[2]!.gateDurability).toBe(100);expect(state.sieges).toEqual([]);
      expect(logs('occupationProposed')).toEqual([]);expect(logs('siegeSet')).toEqual([]);
    }
  });
  test('missing or malformed selection fails closed; the gate cannot use a disabled method either',()=>{
    const {ctx,state,order}=fixture(),before=canonical(state);
    ctx.states={};
    expect(()=>order('siege',siege,'east')).toThrow('MISSING_HOOK:W0.siege');
    ctx.states={siege:{methods:['tunnel'],tunnelWeeks:[1]}};
    expect(()=>order('siege',siege,'east')).toThrow('INVALID_SIEGE');
    ctx.states={siege:{methods:['blockade'],tunnelWeeks:[3]}};
    expect(order('siege',siege,'east')).toBe('methodDisabled');
    expect(order('openGate',opening)).toBe('methodDisabled');
    expect(order('siege',{...siege,method:'blockade',encirclement:59},'east')).toBe('undefinedSiegeBand');
    expect(canonical(state)).toBe(before);
  });
  test('explicit trial bands, pause/resume, encirclement and actual shortage required',()=>{
    const {order,week,ctx,state,logs}=fixture();
    expect(order('siege',{...siege,encirclement:59},'east')).toBe('undefinedSiegeBand');
    const weeks=[];
    for(const encirclement of [39,40,59,60,79,80,59,60,39]){
      ctx.hungryIds=encirclement===80?['u1']:[];
      expect(order('siege',{...siege,method:'feint',experimentalBands:true,encirclement},'east')).toBeUndefined();
      week();weeks.push(state.sieges[0]?.siegeWeeks??null);
      expect(state.sieges[0]?.canForceSurrender??false).toBe(encirclement===80);
    }
    expect(weeks).toEqual([null,null,null,1,2,3,3,4,null]);expect(logs('occupationProposed')).toEqual([]);
    expect(logs('siegeSet')).toHaveLength(9);
  });
  test('one insider opening over persuasion; controller remains exclusively core-owned',()=>{
    for(const reverse of [true,false]){
      const {world,order,week,logs}=fixture();
      expect(order('openGate',opening,'east')).toBe('outOfScope');
      const methods=['persuade','insider'];if(reverse)methods.reverse();
      for(const method of methods){
        order('siege',{...siege,method,unitId:method==='insider'?'u4':'u3'},'east');
        order('openGate',{...opening,method});
      }
      week();week();expect(logs('gateOpened')).toHaveLength(1);
      expect(logs('occupationProposed')).toEqual([{cityId:'C',factionId:'east',priority:2}]);
      expect(world.controls[2]!.militaryControlId).toBe('north');
    }
  });
  test('disputed city, attacker routed after W4, and no consent never grant control',()=>{
    for(const reason of ['dispute','routed','noConsent']){
      const {order,step,world,logs}=fixture();order('siege',siege,'east');
      if(reason!=='noConsent')order('openGate',opening);
      if(reason==='dispute'){
        order('siege',{...siege,unitId:'u5'},'west');order('openGate',{...opening,factionId:'west'});
      }
      step('W1');step('W3');step('W4');if(reason==='routed')world.units[3]!.troopCount=0;
      step('W5');expect(logs('cityContested')).toHaveLength(Number(reason==='dispute'));
      expect(logs('occupationProposed')).toEqual([]);
    }
  });
});

test('WAR-011: one scope per theater/month; same opening, three writeback filters',()=>{
  for(const writeback of ['mirror','story','full']){
    const {order,world,week,logs,state}=fixture(),before=canonical(world);
    const binding={campaignId:'c1',source:'mainline',theaterId:'C',writeback};
    expect(order('bindCampaign',binding,'east')).toBeUndefined();
    expect(order('bindCampaign',{...binding,campaignId:'c2'},'west')).toBe('campaignLimit');
    expect(order('siege',siege,'east')).toBeUndefined();
    expect(order('openGate',{...opening,campaignId:'c1'})).toBeUndefined();week();
    expect(state.campaigns[0]!.outcome).toMatchObject(opening);
    expect(logs('campaignStory')).toHaveLength(Number(writeback==='story'));
    for(const key of ['siegeSet','gateOpened','occupationProposed'])expect(logs(key)).toHaveLength(Number(writeback==='full'));
    expect(canonical({...world,weekIndex:0})).toBe(before);
    expect(order('endCampaign',{campaignId:'c1'},'east')).toBeUndefined();
    expect(order('bindCampaign',{...binding,campaignId:'c2'},'east')).toBe('campaignLimit');
    world.weekIndex=4;expect(order('bindCampaign',{...binding,campaignId:'c2'},'east')).toBeUndefined();
  }
});
