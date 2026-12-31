import { expect, test } from 'bun:test';
import type { Action, Frame, Params } from '../protocol/domain.ts';
import type { EraData, EraGear, EraNode } from '../protocol/era.ts';
import type { ScenarioData } from '../protocol/plugin.ts';
import { specs } from '../protocol/domains/economy.ts';
import { initControls } from '../engine/rules/conquest.ts';
import { economy, eraEquipment, initializeEraWorks, type EconomyState } from '../engine/rules/economy.ts';
import { runModules, type HostFrame } from '../engine/core/modules.ts';

function fixture(enabled=true) {
  const nodes:EraNode[]=Array.from({length:6},(_,i)=>[1,2,3].map(level=>({id:`n${i}${level}`,name:`test${level}`,
    chain:`chain${i}`,requires:level===1?null:`n${i}${level-1}`,cost:50+50*level,rate:25}))).flat();
  const gear:EraGear[]=[
    {id:'boat',name:'舟',node:'n01',kind:'fleet',terrain:'water',cities:['a'],gold:180,training:4},
    {id:'hill',name:'山卒',node:'n11',kind:'special',terrain:'pass',cities:['a'],gold:160,training:4},
  ];
  const era:EraData={months:360,nodes,gear};
  const cities=['a','b','c'].map(id=>({id,ownerId:id==='c'?'y':'x',capitalId:id,agriculture:1,commerce:1,
    grain:10,gold:500,cityMorale:70,citySecurity:60,alienation:0,shortage:false,populationPersons:2000,
    trainingSite:{ownerId:id==='c'?'y':'x',technology:true,region:true,level:1,damaged:false}}));
  const units=['u','v','b1','foreign'].map((id,i)=>({id,cityId:i===2?'b':'a',ownerId:i===3?'y':'x',rationLineId:id,
    troopCount:100,morale:70,deserted:0,routed:0}));
  const seats:Frame['seats']=['x','y','m'].map(id=>({id,characterId:'p'+id,role:id==='m'?'minister':'ruler',
    factionId:id==='y'?'y':'x',weeklyActionLimit:8}));
  const world:HostFrame={worldId:'world',worldSeed:'seed',randomProfile:'zero',cities,units,seats,controls:initControls(cities),
    roads:['b','c'].map(from=>({id:'r'+from,from,to:'a',cost:1,penalty:0,open:true})),
    rosters:units.map(u=>({unitId:u.id,troopType:'spear',dead:0,cohorts:[{id:u.id,status:'active',training:40,battleCount:0,troopCount:100}]})),
    letters:{},remaining:seats.map(a=>({seatId:a.id,points:8})),weekIndex:0,domains:{}};
  const scenario:ScenarioData={id:'world',year:184,month:2,title:'trial',roads:[['a','b'],['a','c']],roadKinds:[['a','b','water'],['a','c','pass']],
    factions:['x','y'].map(id=>({id,name:id,leader:id,capital:id==='x'?'a':'c',politics:60,color:'#123456',brief:id,playable:true})),
    cities:cities.map((c,i)=>({...c,name:c.id,region:c.id,general:c.id,generalId:i+1,appearYear:180,
      trial:{...c,x:100,y:100,cityDefense:50,troopType:'spear',troops:100,morale:70,training:40,battleCount:0,recon:10,terrainPrep:10,commandPrep:10}}))};
  const state=economy.init(world);
  world.domains.economy=state;
  if (enabled) initializeEraWorks(state,world,scenario,era);
  const net={gold:1500,people:6400,food:30};
  let seq=0;
  function action(name:keyof typeof specs,args:Params,weekIndex=0,seatId='x'):Action {
    return {kind:'act',domain:'economy',action:name,args,weekIndex,seatId,intentId:`i${++seq}`,sequence:seq};
  }
  function run(phase:'W0'|'W5'|'M4'|'C2',weekIndex:number,orders:Action[]=[],lockedIds:string[]=[]) {
    return runModules(world,{phase,weekIndex,digest:()=>{throw Error('unexpected draw');},states:{},events:[],
      orders,lockedIds,hungryIds:[],besiegedIds:[]},net,orders.length?'orders':'auto');
  }
  function order(o:Action,reason?:string,locks:string[]=[]) {
    const before=structuredClone({world,net});
    const events=run(specs[o.action as keyof typeof specs].phase as 'M4'|'W0',o.weekIndex,[o],locks);
    if (reason) {
      expect(events).toMatchObject([{kind:'rejected',data:{reason}}]);
      expect({world,net}).toEqual(before);
    } else expect(events.at(-1)?.kind).toBe('accepted');
    return events;
  }
  function research(nodeId='n01',week=0) {
    order(action('study',{method:'original',nodeId},week));
    for (let i=week;i<week+4;i++) run('W5',i);
  }
  function view(index=0) {
    const zero={agriculture:0,commerce:0,recruit:0,cityDefense:0};
    const policy={manual:zero,develop:zero,defend:zero,attack:zero,transport:zero};
    return economy.view(world.domains.economy as EconomyState,seats[index]!,world,{policy}) as {tech:unknown[];works?:{
      nodes:(EraNode & {progress:number;unlocked:boolean;active:boolean})[];gear:EraGear[];equipped:{unitId:string;gearId:string}[]}};
  }
  return {world,net,era,scenario,order,action,research,run,view,get s(){return world.domains.economy as EconomyState;}};
}
const boat={cityId:'a',unitId:'u',gearId:'boat'};
const transfer={unitId:'u',targetUnitId:'v'};

test('ECO-014: original study uses a faction slot, a real predecessor and one advance per W5',()=>{
  const f=fixture(),study=(nodeId:string,seat='x',week=0)=>f.action('study',{nodeId,method:'original'},week,seat);
  expect(f.view().works!.nodes).toHaveLength(18);
  f.order(study('n02'),'prerequisiteLocked');
  f.order(study('n01','m'),'outOfScope');
  f.order(f.action('techNode',{chainId:'new',nodeId:'new',baseCost:100,studyPerWeek:10,minLagWeeks:12,rollbackPermille:400,restudyPermille:600}),'eraTechLocked');
  f.order(f.action('study',{method:'imitate',nodeId:'n01',sourceFactionId:'y'}),'studyUnavailable');
  f.order(study('n01'));
  f.order(study('n11'),'studyUnavailable');
  f.order(study('n11','y'));
  const row=()=>f.view().works!.nodes.find(n=>n.id==='n01');
  expect(row()).toMatchObject({progress:0,active:true,unlocked:false});
  f.run('W5',0); f.run('W5',0);
  expect(row()?.progress).toBe(25);
  f.run('W5',1); f.run('W5',2);
  expect(row()?.progress).toBe(75);
  f.order(f.action('equip',boat,3),'siteUnavailable');
  f.run('W5',3);
  expect(row()).toMatchObject({progress:100,active:false,unlocked:true});
  expect(f.view(1).works!.nodes.find(n=>n.id==='n01')?.progress).toBe(0);
  f.order(study('n02','x',4));
  f.order(study('n11','x',8),'studyUnavailable');
  expect(f.view(2).works).toBeUndefined();
  expect(f.view(2).tech).toEqual([]);
});

test('ECO-013 / WAR-001: whitelist, real open route, posting, office, facility, roster and lock are separate gates',()=>{
  const f=fixture(); f.research();
  const reject=(reason:string)=>f.order(f.action('equip',boat,4),reason);
  f.order(f.action('equip',{...boat,unitId:'b1',cityId:'b'},4),'siteUnavailable');
  f.order(f.action('equip',{...boat,unitId:'b1'},4),'outOfScope');
  f.order(f.action('equip',{...boat,unitId:'foreign'},4),'outOfScope');
  f.order(f.action('equip',boat,4,'m'),'outOfScope');
  f.order(f.action('equip',boat,4),'unitLocked',['u']);
  f.world.roads[0]!.open=false; reject('siteUnavailable'); f.world.roads[0]!.open=true;
  const site=f.world.cities[0]!.trainingSite!;
  site.damaged=true; reject('siteUnavailable'); site.damaged=false;
  for (const key of ['legalOwnerId','militaryControlId','administrationId'] as const) {
    f.world.controls[0]![key]='y'; reject('outOfScope'); f.world.controls[0]![key]='x';
  }
  f.world.units[0]!.troopCount=0; reject('armyNotReady');
  f.world.units[0]!.troopCount=99; reject('armyNotReady');
  f.world.units[0]!.troopCount=100; delete f.world.seats[0]!.characterId;
  reject('outOfScope'); expect(f.view().works).toBeUndefined();
});

test('ECO-006/012: reservations and a rejected batch leave no issue, WAL, treasury or ledger delta',()=>{
  const f=fixture(); f.research();
  f.order(f.action('quote',{cityId:'a',wallet:'cityGold',chargeId:'q',purpose:'supply',baseGold:321},4));
  f.order(f.action('equip',boat,4),'insufficientAvailable');
  f.order(f.action('cancel',{chargeId:'q'},4));
  const before=structuredClone(f.world);
  const orders=[boat,boat].map(args=>({...f.action('equip',args,4),batchId:'both'}));
  expect(f.run('W0',4,orders).map(e=>e.kind)).toEqual(['rejected','rejected']);
  expect(f.world).toEqual(before);
  expect(f.net.gold).toBe(1500);
  f.order(f.action('equip',boat,4));
  expect(f.net.gold).toBe(1320);
  expect(f.world.cities[0]!.gold).toBe(320);
  expect(f.s.book.find(a=>a.id==='city:a')?.gold).toBe(320);
  expect(f.world.remaining[0]!.points).toBe(7);
  f.run('C2',7);
});

test('W0 / W5: independent specialization, single movable fleet, no copied people, no resurrection',()=>{
  const f=fixture(); f.research(); f.research('n11',4);
  const original=structuredClone(f.world.rosters);
  f.order(f.action('equip',boat,8));
  f.order(f.action('equip',{...boat,gearId:'hill'},8));
  f.order(f.action('equip',boat,8),'alreadyEquipped');
  const copy=eraEquipment(f.s,'u');
  expect(copy.fleet?.id).toBe('boat'); expect(copy.special?.id).toBe('hill');
  expect(Object.isFrozen(copy.fleet?.cities)).toBe(true);
  f.view().works!.gear[0]!.cities.length=0;
  expect(eraEquipment(f.s,'u').fleet?.cities).toEqual(['a']);
  expect(f.view(1).works!.equipped).toEqual([]);
  f.order(f.action('transferFleet',transfer,8),'unitLocked',['v']);
  for (const targetUnitId of ['foreign','b1']) f.order(f.action('transferFleet',{...transfer,targetUnitId},8),'outOfScope');
  f.order(f.action('transferFleet',transfer,8));
  f.order(f.action('transferFleet',transfer,8),'missingFleet');
  expect(f.world.remaining[0]!.points).toBe(5);
  expect(f.view().works!.equipped).toEqual([{unitId:'u',gearId:'hill'},{unitId:'v',gearId:'boat'}]);
  expect(f.world.rosters).toEqual(original);
  expect(f.net.gold).toBe(1160);
  f.world.units[1]!.troopCount=0;
  expect(f.run('W5',8).filter(e=>e.kind==='gearLost')).toHaveLength(1);
  f.world.units[1]!.troopCount=100;
  f.run('W5',9);
  expect(eraEquipment(f.s,'v')).toEqual({});
  expect(eraEquipment(f.s,'u').special?.id).toBe('hill');
  expect(f.net.gold).toBe(1160);
  f.run('C2',11);
});

test('legacy economy has no works; invalid and repeated installations cannot overwrite a campaign',()=>{
  const f=fixture(false);
  expect(f.view()).not.toHaveProperty('works');
  expect(eraEquipment(undefined,'u')).toEqual({});
  f.order(f.action('equip',boat),'eraDisabled');
  const bad=structuredClone(f.era); bad.nodes[1]!.requires='n11';
  expect(()=>initializeEraWorks(f.s,f.world,f.scenario,bad)).toThrow('invalidTechDag');
  expect(f.s.tech).toEqual([]);
  initializeEraWorks(f.s,f.world,f.scenario,f.era);
  expect(()=>initializeEraWorks(f.s,f.world,f.scenario,f.era)).toThrow('eraAlreadyInitialized');
});
