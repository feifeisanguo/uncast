import {beforeAll,describe,expect,test} from 'bun:test';
import type {City,Cohort,Script,TroopType} from '../protocol/model.ts';
import {createWorld,advanceBy,project,save,restore} from '../engine/core/kernel.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';

let standard:Awaited<ReturnType<typeof loadRuleset>>;
beforeAll(async()=>{standard=await loadRuleset('.','standard',digest);});
const firstSeal=12,monthSeal=39;
const run=(script:Script,steps=firstSeal,rules=standard)=>advanceBy(createWorld(script,rules,digest),steps,digest);
const active=(id:string,troopType:TroopType,troopCount:number):Cohort=>({id,troopType,troopCount,status:'active',training:50,battleCount:0});

// Fresh skirmish input per run; stock both fronts so W5 hunger cannot mask W4 losses.
function skirmish():Script {
  const city=(id:string):City=>({id,ownerId:id==='E'?'south':'north',capitalId:id==='E'?'E':'A',
    agriculture:0,commerce:0,grain:0,gold:0,cityMorale:70,citySecurity:70,alienation:0,shortage:false});
  return {
    genesis:{worldId:'skirmish',worldSeed:'trial-01',randomProfile:'zero',
      cities:[{...city('A'),agriculture:50,commerce:25,grain:20},city('B'),
        {...city('C'),grain:100,alienation:19},city('D'),{...city('E'),grain:100}],
      roads:[
        {id:'AB',from:'A',to:'B',cost:1,penalty:40,open:true},
        {id:'BC',from:'B',to:'C',cost:1,penalty:0,open:true},
        {id:'AD',from:'A',to:'D',cost:2,penalty:30,open:true},
        {id:'DC',from:'D',to:'C',cost:2,penalty:0,open:true},
      ],
      units:[
        {id:'garrison',cityId:'C',ownerId:'north',rationLineId:'original',troopCount:100,morale:70,deserted:0,routed:0},
        {id:'raiders',cityId:'E',ownerId:'south',rationLineId:'raiders',troopCount:100,morale:70,deserted:0,routed:0},
      ],
      seats:[
        {id:'commander',factionId:'north',weeklyActionLimit:3},
        {id:'observer',factionId:'south',weeklyActionLimit:3},
      ],
      borders:[{id:'CE',fromCityId:'C',toCityId:'E',terrain:'plain',distance:1}],
    },
    facts:[],intents:[{intentId:'sortie0',seatId:'commander',weekIndex:0,sequence:0,kind:'attack',attackerUnitId:'garrison',targetUnitId:'raiders'}],
    rosters:[
      {unitId:'garrison',troopType:'spear',dead:0,cohorts:[active('garrison-main','spear',100)]},
      {unitId:'raiders',troopType:'cavalry',dead:0,cohorts:[active('raiders-main','cavalry',100)]},
    ],
  };
}

function mixed(distance:1|2):Script {
  const d=skirmish(),attacker=d.rosters![0]!,defender=d.rosters![1]!;
  d.genesis.borders![0]!.distance=distance;
  attacker.cohorts=[active('p1','spear',40),active('p2','spear',30),
    ...(distance===1?[active('c1','cavalry',30)]:[active('x1','crossbow',15),active('x2','crossbow',15)])];
  if(distance===1){
    defender.cohorts=[active('c2','cavalry',25),active('c3','cavalry',25),active('h1','halberd',50)];
  }else{
    defender.troopType='spear';
    defender.cohorts=[active('p3','spear',50),active('p4','spear',50)];
  }
  return d;
}

describe('D4.4 BTL-010 mixed formations through W4',()=>{
  // Plain, regular, neutral morale: 5.7 + 5.3 = 11; at range two only the 30 crossbows contribute 3.6.
  for(const [distance,loss] of [[1,11],[2,4]] as const){
    test(`distance ${distance}: first hit costs ${loss}, independent of batch order`,()=>{
      const d=mixed(distance),ref=run(d);
      const battles=ref.commits[0]!.events.filter(e=>e.kind==='battleResolved');
      expect(battles).toHaveLength(1);
      for(const r of d.rosters!)r.cohorts.reverse();
      d.rosters!.reverse();d.genesis.units.reverse();
      const reversed=run(d);
      expect(reversed.commits).toEqual(ref.commits);
      expect(reversed.state.rosters).toEqual(ref.state.rosters);
      expect(battles[0]!.phase).toBe('W4');
      expect((battles[0]!.data as {defenderLoss:number}).defenderLoss).toBe(loss);
      expect(project(ref,'observer').units).toMatchObject([{id:'raiders',troopCount:100-loss}]);
    });
  }
});

function muster():Script {
  const d=skirmish(),g=d.genesis;
  const city=g.cities.find(c=>c.id==='C')!;
  city.populationPersons=50500;city.cityMorale=60;city.gold=1000;city.cityDefense=40;
  g.units[0]!.troopCount=300;
  d.rosters![0]!.cohorts[0]!.troopCount=300;
  g.seats[0]={...g.seats[0]!,controller:'human',role:'governor',cityId:'C',characterId:'prefect'};
  d.intents=[{kind:'recruit',intentId:'levy',seatId:'commander',weekIndex:0,sequence:0,unitId:'garrison',amount:55}];
  return d;
}

describe('D4.4 ECO-002 / BTL-016 / ROLE-001',()=>{
  test('G29: M4 reserves 55; W0 transfers them once for 55 gold and one city order',()=>{
    const reserved=run(muster(),5);
    expect(reserved.commits).toHaveLength(0);
    const before=project(reserved,'commander');
    expect(before.cities.find(c=>c.id==='C')).toMatchObject({populationPersons:50500,gold:1000});
    expect(before.units[0]!.troopCount).toBe(300);
    const s=advanceBy(reserved,firstSeal-5,digest),view=project(s,'commander');
    expect(view.cities.find(c=>c.id==='C')).toMatchObject({populationPersons:50445,gold:945});
    expect(view.units[0]!.troopCount).toBe(355);
    const roster=s.state.rosters.find(r=>r.unitId==='garrison')!;
    expect(roster.cohorts.filter(c=>c.status==='active').reduce((n,c)=>n+c.troopCount,0)).toBe(355);
    const events=s.commits[0]!.events;
    expect(events.filter(e=>e.kind==='musterReserved')).toMatchObject([
      {phase:'M4',data:{unitId:'garrison',persons:55,lockedGold:55,lockedOrders:1}},
    ]);
    expect(events.filter(e=>e.kind==='mustered')).toMatchObject([{phase:'W0',data:{unitId:'garrison'}}]);
    expect(view.remaining).toBe(3);
  });
  test('a governor cannot recruit in another city of the same faction',()=>{
    const d=muster();d.genesis.seats[0]!.cityId='B';
    const s=run(d),view=project(s,'commander');
    expect(s.commits[0]!.events.filter(e=>e.kind==='rejected')).toMatchObject([
      {phase:'M4',data:{id:'levy',reason:'NOT_AUTHORIZED'}},
    ]);
    // Audit balances in the authoritative candidate's published snapshot, not a foreign city's private view.
    expect(s.state.cities.find(c=>c.id==='C')).toMatchObject({populationPersons:50500,gold:1000});
    expect(s.state.units.find(u=>u.id==='garrison')!.troopCount).toBe(300);
    expect(view.cities.map(c=>c.id)).toEqual(['B']);
    expect(view.units).toHaveLength(0);
    expect(view.remaining).toBe(3);
  });
});

describe('D4.4 AI-001 / SAVE-001',()=>{
  test('an unscripted AI governor acts; independent runs and mid-week recovery agree',()=>{
    const d=muster();d.genesis.seats[0]!.controller='ai';d.intents=[];
    const ref=run(d,monthSeal),again=run(d,monthSeal);
    const checkpoint=save(run(d,6),digest);
    const resumed=advanceBy(restore(checkpoint,standard,digest),monthSeal-6,digest);
    expect(save(again,digest)).toEqual(save(ref,digest));
    expect(save(resumed,digest)).toEqual(save(ref,digest));
    expect(project(ref,'commander').units[0]!.troopCount).toBeGreaterThan(300);
  });
  test('an otherwise valid human script cannot speak for an AI seat at Genesis',()=>{
    const d=muster();
    expect(()=>createWorld(d,standard,digest)).not.toThrow();
    d.genesis.seats[0]!.controller='ai';
    expect(()=>{createWorld(d,standard,digest);}).toThrow();
  });
  test('L2 chronicled preserves cities and troops but its archive is bound to its preset',async()=>{
    const chronicled=await loadRuleset('.','chronicled',digest);
    const a=run(mixed(1),monthSeal),b=run(mixed(1),monthSeal,chronicled);
    expect(b.state.cities).toEqual(a.state.cities);
    expect(b.state.units).toEqual(a.state.units);
    expect(b.state.rosters).toEqual(a.state.rosters);
    const archive=save(b,digest);
    expect(restore(archive,chronicled,digest).commits).toEqual(b.commits);
    expect(()=>restore(archive,standard,digest)).toThrow('RULESET_MISMATCH');
    expect(()=>restore(save(a,digest),chronicled,digest)).toThrow('RULESET_MISMATCH');
  });
});
