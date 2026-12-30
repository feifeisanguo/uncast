import {beforeAll,expect,test} from 'bun:test';
import type {Intent,Script,Unit} from '../protocol/model.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {advanceBy,createWorld,restore,save,type Session} from '../engine/core/kernel.ts';
import {canonical} from '../engine/core/canonical.ts';
import {effectiveStats,rosterOf,rosterTotals,strikeDamage,transferLoss,zeroCarry} from '../engine/rules/roster.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

let rules:CompiledRuleset;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);});
const run=(script:Script,steps:number)=>advanceBy(createWorld(script,rules,digest),steps,digest);
const resume=(s:Session)=>restore(JSON.parse(canonical(save(s,digest))),rules,digest);
const events=(s:Session,kind:string)=>s.commits.flatMap(c=>c.events).filter(e=>e.kind===kind).map(e=>e.data);
const unit=(s:Session,id:string)=>s.state.units.find(u=>u.id===id)!;
const roster=(s:Session,id:string)=>rosterOf(s.state.rosters,id);
const slot=(i:number)=>`u${String(i).padStart(2,'0')}`;
const order=(weekIndex:number,intentId:string,sequence=0)=>({weekIndex,intentId,sequence,seatId:'chief'});
const strike=(week:number,id:string,sequence=0):Intent=>({...order(week,'attack-'+id,sequence),kind:'attack',attackerUnitId:id,targetUnitId:'enemy'});

function fixture(strengths:number[]):Script{
  const units:Unit[]=strengths.map((troopCount,i)=>({id:slot(i),cityId:'A',ownerId:'north',rationLineId:`line${i}`,
    troopCount,morale:troopCount?70:0,deserted:0,routed:0}));
  units.push({id:'enemy',cityId:'B',ownerId:'south',rationLineId:'enemyLine',troopCount:100,morale:70,deserted:0,routed:0});
  const city={agriculture:0,commerce:0,grain:100,gold:200,cityMorale:100,citySecurity:80,alienation:0,shortage:false};
  return {domains:['registry'],facts:[],intents:[],genesis:{worldId:'registry',worldSeed:'trial',randomProfile:'zero',
    roads:[],borders:[{id:'AB',fromCityId:'A',toCityId:'B'}],units,seats:[{id:'chief',factionId:'north',weeklyActionLimit:9}],
    cities:[{...city,id:'A',capitalId:'A',ownerId:'north',populationPersons:50500,
      trainingSite:{ownerId:'north',technology:true,region:true,level:1,damaged:false}},
      {...city,id:'B',capitalId:'B',ownerId:'south'}]},
    rosters:units.map(u=>({unitId:u.id,troopType:'spear',dead:0,cohorts:u.troopCount?
      [{id:'batch-'+u.id,status:'active',troopCount:u.troopCount,training:50,battleCount:0}]:[]}))};
}

function muster():Script{
  const d=fixture([60,0,10]);
  d.genesis.units[0]!.morale=d.genesis.units[2]!.morale=20;
  Object.assign(d.rosters![0]!.cohorts[0]!,{training:80,battleCount:3});
  d.intents=[{...order(0,'first'),kind:'recruit',unitId:'u00',amount:40},
    {...order(1,'split'),kind:'act',domain:'registry',action:'split',args:{unitId:'u00',targetUnitId:'u01',amount:40}},
    {...order(2,'merge'),kind:'act',domain:'registry',action:'merge',args:{unitId:'u01',targetUnitId:'u00'}}];
  return d;
}

test('G44: first muster → split → merge has the same W4 grade and losses as the unsplit formation',()=>{
  const d=muster();d.intents.push(strike(3,'u00'));
  const first=run(d,12);
  expect(first.state.cities[0]).toMatchObject({populationPersons:50460,gold:160});
  expect(first.state.letters.A).toBe(2);
  expect(unit(first,'u00')).toMatchObject({troopCount:100,morale:32});
  expect(effectiveStats(roster(first,'u00'))).toEqual({troopCount:100,training:56,battleCount:1});
  const split=advanceBy(first,7,digest);
  for(const [id,n,old] of [['u00',60,36],['u01',40,24]] as const){
    expect(unit(split,id)).toMatchObject({troopCount:n,morale:32,rationLineId:'line0'});
    expect(roster(split,id).cohorts).toEqual(expect.arrayContaining([
      expect.objectContaining({troopCount:old,training:80,battleCount:3,rationLineId:'line0'}),
      expect.objectContaining({troopCount:n-old,training:20,battleCount:0,rationLineId:'line0'})]));
  }
  const merged=advanceBy(resume(split),7,digest);
  expect(unit(merged,'u00')).toMatchObject({troopCount:100,morale:32});
  expect(unit(merged,'u01')).toMatchObject({troopCount:0,morale:0});
  const combined=roster(merged,'u00');
  expect(combined.cohorts).toHaveLength(4);
  expect(combined.cohorts.reduce((n,c)=>n+c.troopCount*c.battleCount,0)).toBe(180);
  expect(effectiveStats(combined)).toEqual(effectiveStats(roster(first,'u00')));
  const done=advanceBy(merged,13,digest);
  const control=run({...d,intents:d.intents.filter(i=>i.kind!=='act')},39);
  for(const s of [done,control]){
    expect(events(s,'rejected')).toEqual([]);
    expect(events(s,'battleResolved')).toMatchObject([{attackerGradeBefore:'regular',defenderGradeBefore:'regular',
      attackerTroopsBefore:100,defenderLoss:10,attackerLoss:9,attackerDead:3,attackerWounded:6}]);
    expect(unit(s,'u00')).toMatchObject({troopCount:91,morale:32});
    expect(roster(s,'u00').cohorts.every(c=>c.battleCount===(c.training===80?4:1))).toBe(true);
    expect(s.state.balances.people).toBe(50670);
  }
  expect(done.commits).toEqual(run(d,39).commits);
});

test('G44 / BTL-019: retirement and next-month recall into another line preserve whole batches and frozen morale',()=>{
  const d=muster();
  d.intents.push({...order(3,'home'),kind:'act',domain:'registry',action:'retire',args:{unitId:'u00',amount:100}},
    {...order(4,'recall'),kind:'recruit',unitId:'u02',amount:100});
  const merged=run(d,26),retired=advanceBy(merged,13,digest);
  expect(unit(retired,'u00')).toMatchObject({troopCount:0,morale:0});
  expect(roster(retired,'u00').cohorts).toEqual([]);
  expect(retired.state.cities[0]).toMatchObject({populationPersons:50560,gold:160});
  expect(events(retired,'serviceMoved')).toMatchObject([{from:'active',to:'resident',persons:100}]);
  const recalled=advanceBy(resume(retired),12,digest);
  expect(events(recalled,'rejected')).toEqual([]);
  expect(events(recalled,'mustered')).toMatchObject([{persons:40,paid:40},{persons:100,paid:100}]);
  expect(recalled.state.cities[0]).toMatchObject({populationPersons:50460,gold:60});
  expect(recalled.state.letters.A).toBe(1);
  // floor((10×20 + 100×32)/110) = 30, not 47 from treating the veterans as fresh.
  expect(unit(recalled,'u02')).toMatchObject({troopCount:110,morale:30,rationLineId:'line2'});
  expect(roster(recalled,'u02').cohorts).toHaveLength(5);
  expect(roster(recalled,'u02').cohorts).toEqual(expect.arrayContaining(roster(merged,'u00').cohorts));
  expect(recalled.state.domains.registry).toMatchObject({retired:[]});
  expect(recalled.state.balances.people).toBe(50670);
  const retry=run({...d,intents:[...d.intents,...d.intents].reverse()},51);
  expect(recalled.commits).toEqual(retry.commits);
  expect(recalled.state).toEqual(retry.state);
});

test('G44 / BTL-019: ten veterans return at 20, retain their batch ID and still draw last on the original line',()=>{
  const d=fixture([10,30]);
  d.genesis.units[0]!.morale=d.genesis.units[1]!.morale=20;
  d.genesis.units[0]!.rationLineId='z';
  Object.assign(d.rosters![0]!.cohorts[0]!,{training:80,battleCount:3});
  // Four weeks at one grain, two on recall, then one to expose the ration order.
  d.genesis.cities[0]!.grain=7;
  d.intents=[{...order(0,'home'),kind:'act',domain:'registry',action:'retire',args:{unitId:'u00',amount:10}},
    {...order(4,'return'),kind:'recruit',unitId:'u01',amount:10}];
  d.facts=[{kind:'siege',weekIndex:5,cityId:'A',encirclement:60}];
  const retired=run(d,39),recalled=advanceBy(resume(retired),12,digest);
  const batch={id:'batch-u00',troopCount:10,training:80,battleCount:3,rationLineId:'z',troopType:'spear',status:'active'} as const;
  expect(retired.state.domains.registry).toMatchObject({retired:[{morale:20,batch}]});
  expect(retired.state.cities[0]).toMatchObject({populationPersons:50510,gold:200});
  expect(recalled.state.cities[0]).toMatchObject({populationPersons:50500,gold:190});
  expect(unit(recalled,'u01')).toMatchObject({troopCount:40,morale:20,rationLineId:'line1'});
  expect(roster(recalled,'u01').cohorts).toContainEqual(batch);
  const siege=advanceBy(resume(recalled),7,digest);
  // The host's 30 get 900 milli first. Only the returning ten are exposed: 0.4 → 0, not 1.6 → 2.
  expect(events(siege,'fed').at(-2)).toMatchObject({cityId:'A',need:2,paid:1,hungryLines:['z'],
    shares:[{id:'u01',needMilli:1200,paidMilli:1000,hungry:true}]});
  expect(unit(siege,'u01')).toMatchObject({troopCount:40,morale:14,deserted:0});
  expect(siege.commits).toEqual(run(d,58).commits);
});

// W0 needs one WAL per transfer. The original slot keeps the last share.
function detachments(size:5|10){
  const ids=Array.from({length:100/size},(_,i)=>slot(i));
  const d=fixture(ids.map((_,i)=>i===0?100:0));
  ids.slice(1).forEach((targetUnitId,i)=>d.intents.push({...order(Math.floor(i/9),'split-'+targetUnitId,i),
    kind:'act',domain:'registry',action:'split',args:{unitId:'u00',targetUnitId,amount:size}}));
  return {d,ids};
}

test('G35 / ECO-005 / WAR-008: ten real detachments share a single unpaid line and four deserters',()=>{
  const {d,ids}=detachments(10);
  d.genesis.cities[0]!.grain=3;
  d.facts.push({weekIndex:1,kind:'siege',cityId:'A',encirclement:60});
  const split=run(d,12);
  expect(events(split,'rosterReformed')).toHaveLength(9);
  for(const id of ids)expect(unit(split,id)).toMatchObject({troopCount:10,morale:70,rationLineId:'line0'});
  expect(events(split,'fed')[0]).toMatchObject({cityId:'A',need:3,paid:3,hungryLines:[]});
  const siege=advanceBy(resume(split),7,digest);
  expect(events(siege,'fed').at(-2)).toMatchObject({cityId:'A',need:3,paid:0,hungryLines:['line0'],
    shares:ids.map(id=>({id,needMilli:300,paidMilli:0,hungry:true}))});
  expect(siege.state.cities[0]).toMatchObject({shortage:true,grain:0,cityMorale:98,populationPersons:50500});
  const defenders=ids.map(id=>unit(siege,id));
  expect(defenders.map(u=>u.deserted)).toEqual([1,1,1,1,0,0,0,0,0,0]);
  expect(defenders.reduce((n,u)=>n+u.troopCount,0)).toBe(96);
  for(const u of defenders){
    expect(u).toMatchObject({morale:64,routed:0});
    expect(roster(siege,u.id).cohorts).toMatchObject([{troopCount:10-u.deserted,training:50,battleCount:0,status:'active'}]);
  }
  expect(siege.state.domains.registry).toMatchObject({deserters:ids.slice(0,4).map(unitId=>({unitId,weekIndex:1,
    batch:{rationLineId:'line0',troopCount:1,training:50,battleCount:0}}))});
  expect(siege.state.balances.people).toBe(50700);
  expect(siege.commits).toEqual(run({...d,intents:d.intents.toReversed()},19).commits);
});

test('G35 / BTL-010 operator only: 20 distinct five-person rosters share carry against one shrinking target',()=>{
  const {d,ids}=detachments(5);
  const split=resume(run(d,26));
  expect(events(split,'rosterReformed')).toHaveLength(19);
  const {baseDamagePermille,deadPermille,woundedPermille}=rules.coefficients;
  // Local arithmetic on committed rosters only. No extra battle, command, reply or service credit.
  let target=unit(split,'enemy'),defense=roster(split,'enemy'),carry=zeroCarry();
  const losses:number[]=[];
  for(const id of ids){
    const attacker=unit(split,id);
    expect(attacker).toMatchObject({troopCount:5,morale:70,rationLineId:'line0',ownerId:'north'});
    const hit=strikeDamage(roster(split,id),defense,attacker.morale,target.morale,baseDamagePermille!,carry);
    losses.push(hit.loss);carry=hit.carry;
    if(hit.loss){
      const moved=transferLoss(target,defense,hit.loss,'vector',deadPermille!,woundedPermille!);
      target=moved.unit;defense=moved.roster;
    }
  }
  expect(losses).toEqual([1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0]);
  expect(carry).toEqual(zeroCarry());
  expect(target.troopCount).toBe(90);
  expect(rosterTotals(defense)).toEqual({active:90,wounded:10,routed:0,captured:0});
  expect(unit(split,'enemy').troopCount).toBe(100);
});

test('G35 / WAR-004: twenty attack intents on one target lock one pair; nineteen are refused without WAL',()=>{
  const {d,ids}=detachments(5);
  ids.forEach((id,i)=>d.intents.push(strike(3,id,i)));
  const done=advanceBy(resume(run(d,26)),7,digest);
  expect(events(done,'fieldLocked')).toEqual([{participants:['u00','enemy']}]);
  expect(events(done,'rejected')).toEqual(ids.slice(1).map(id=>({id:'attack-'+id,reason:'UNIT_BUSY'})));
  expect(events(done,'battleResolved')).toMatchObject([{attackerUnitId:'u00',attackerTroopsBefore:5,defenderLoss:1}]);
  expect(unit(done,'enemy').troopCount).toBe(99);
  expect(done.state.remaining).toEqual([{seatId:'chief',points:8}]);
  expect(done.commits).toEqual(run({...d,intents:d.intents.toReversed()},33).commits);
});

test('G35 / BTL-016 → W4: twenty detachments recombine for one legal neutral strike, ten losses',()=>{
  const {d,ids}=detachments(5);
  ids.slice(1).forEach((unitId,i)=>d.intents.push({...order(3+Math.floor(i/9),'join-'+unitId,i),
    kind:'act',domain:'registry',action:'merge',args:{unitId,targetUnitId:'u00'}}));
  d.intents.push(strike(6,'u00'));
  const merged=advanceBy(resume(run(d,26)),32,digest);
  expect(events(merged,'rosterReformed')).toHaveLength(38);
  expect(unit(merged,'u00')).toMatchObject({troopCount:100,morale:70});
  expect(roster(merged,'u00').cohorts).toHaveLength(20);
  const done=advanceBy(merged,7,digest);
  expect(events(done,'rejected')).toEqual([]);
  expect(events(done,'battleResolved')).toMatchObject([{attackerTroopsBefore:100,attackerGradeBefore:'regular',
    defenderLoss:10,defenderDead:3,defenderWounded:7}]);
  expect(unit(done,'enemy').troopCount).toBe(90);
  expect(done.state.balances.people).toBe(50700);
  expect(done.commits).toEqual(run(d,65).commits);
});
