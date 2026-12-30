import {beforeAll,describe,expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {Script} from '../protocol/model.ts';
import type {Action} from '../protocol/domain.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {canonical} from '../engine/core/canonical.ts';
import {advanceBy,createWorld,project,restore,save,type Session} from '../engine/core/kernel.ts';
import {fightBattle} from '../engine/rules/battle.ts';
import {components,crossbowContact} from '../engine/rules/formation.ts';
import {canDeployEngine,commanderCapture,moveAlong,movementBudget,recoverCommand,resolveTechnique,retreat,
  spiritChange,tacticalOrder,tacticalPlan,type TacticalProfile} from '../engine/rules/tactics.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

let rules:CompiledRuleset;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);});
function script():Script{
  const d:Script=JSON.parse(readFileSync('scenarios/campaign.json','utf8'));
  d.domains=['tactics'];return d;
}
const run=(d:Script,n=12)=>advanceBy(createWorld(d,rules,digest),n,digest);
const log=(s:Session,kind:string)=>s.commits.flatMap(c=>c.events).filter(e=>e.kind===kind).map(e=>e.data);
const order=(operation:string,sequence=1,seatId='commander',weekIndex=0):Action=>({kind:'act',domain:'tactics',action:'order',
  intentId:`t.${sequence}`,seatId,sequence,weekIndex,args:{unitId:'garrison',targetUnitId:'raiders',operation}});
const cavalry={id:'cavalry',n:75,grade:'regular'} as const,bow={id:'crossbow',n:25,grade:'regular'} as const;
const engine={id:'engine',n:1,grade:'regular'} as const;
const mix=(n:number)=>[{...cavalry,n:100-n},{...bow,n}];

describe('BTL-005/006',()=>{
  test('G08: floor(625/100)=6, worst occupied terrain cost; one engine vetoes the whole stack',()=>{
    const path=Array(7).fill({terrain:'plain'}),m=moveAlong(mix(25),path);
    expect(m.points).toBe(6);expect(m.steps).toHaveLength(6);expect(m.remaining).toBe(0);expect(m.stop).toBe('insufficientMovement');
    expect(moveAlong([...mix(25),engine],[{terrain:'mountain'}])).toMatchObject({steps:[],stop:'impassable'});
    expect(canDeployEngine({terrain:'forest'})).toBe(false);
    expect(canDeployEngine({terrain:'forest',road:true})).toBe(true);
    expect(canDeployEngine({terrain:'mountain',road:true})).toBe(false);
  });
  test('strict thresholds, half point before floor, no charge on a failed step',()=>{
    expect([40,41,50].map(n=>movementBudget(mix(n)).points)).toEqual([5,4,4]);
    const forest=Array(3).fill({terrain:'forest'});
    expect(moveAlong(mix(50),forest).steps).toEqual([{spent:3,remaining:1}]);
    expect(moveAlong([cavalry],forest).steps).toHaveLength(2);
    expect(moveAlong([cavalry],forest,'snow').steps).toEqual([{spent:4,remaining:3}]);
    expect(moveAlong([cavalry],[{terrain:'river'}])).toMatchObject({stop:'impassable',remaining:7});
    expect(moveAlong([{...bow,id:'navy'}],[{terrain:'river',water:true},{terrain:'river'}])).toMatchObject({stop:'impassable',remaining:4});
    expect([30,31].map(n=>movementBudget([{id:'spear',n,grade:'recruit'},{id:'sword',n:100-n,grade:'regular'}]).points)).toEqual([4,3]);
    expect(()=>movementBudget([])).toThrow('EMPTY_UNIT');
  });
});

describe('BTL-001/002/013/014/015: one host round',()=>{
  test('G21: manual and automatic hold give 0:10, distinct WAL; no state leakage',()=>{
    const a=script(),b=script();a.intents.push(order('hold'));
    b.intents.push({...order('hold'),action:'template',args:{unitId:'garrison',operation:'hold'}},
      {...order('hold',2),action:'mode',args:{mode:'auto'}});
    for(const d of [a,b])for(const week of [0,1])d.intents.push({...order('attack',3+week,'observer',week),
      args:{unitId:'raiders',targetUnitId:'garrison',operation:'attack'}});
    const manual=run(a),automatic=run(b);
    expect(manual.state.units.map(u=>u.troopCount)).toEqual([90,100]);
    expect(automatic.state.units).toEqual(manual.state.units);
    expect(automatic.state.rosters).toEqual(manual.state.rosters);
    expect(log(manual,'battleRound')).toHaveLength(1);
    expect(project(manual,'commander').remaining).toBe(1);
    const week2=advanceBy(automatic,7,digest);
    expect(project(week2,'commander').remaining).toBe(3);
    expect(week2.state.units.map(u=>u.troopCount)).toEqual([80,100]);
    expect(restore(JSON.parse(canonical(save(week2,digest))),rules,digest).state).toEqual(week2.state);
    const view=project(automatic,'observer').domains.tactics;
    expect(view).toMatchObject({templates:[],reports:[{attackerLoss:10,defenderLoss:0,result:'continues'}]});
    for(const secret of ['sortie0','morale','commandCost','cohorts','pendingBatchIds'])expect(canonical(view)).not.toContain(secret);
  });
  test('G30: one point buys X first wave before Y reply, but Y first if same wave',()=>{
    const x=order('hold',2),y=order('hold',1);y.args={unitId:'y',targetUnitId:'z',operation:'hold'};
    const first={battleId:'x',attackerUnitId:'garrison',targetUnitId:'raiders'};
    const reply={battleId:'y',attackerUnitId:'z',targetUnitId:'y'};
    for(const orders of [[x,y],[y,x]]){
      expect(orders.toSorted((a,b)=>tacticalOrder([first,reply],a,b)).slice(0,1)).toEqual([x]);
      expect(orders.toSorted((a,b)=>tacticalOrder([first,{...reply,attackerUnitId:'y',targetUnitId:'z'}],a,b)).slice(0,1)).toEqual([y]);
    }
  });
  test('reject missing lock, enemy seat, duplicate and undeclared technique without spending',()=>{
    const d=script();d.intents=[order('withdraw')];expect(log(run(d),'rejected')).toHaveLength(1);
    const s=script();s.genesis.seats[0]!.weeklyActionLimit=5;
    s.intents.push(order('hold'),order('withdraw',2),order('withdraw',3,'observer'),
      {...order('technique',4),args:{...order('technique').args,techniqueId:'missing'}});
    const result=run(s);expect(log(result,'rejected')).toHaveLength(3);
    expect(project(result,'commander').remaining).toBe(3);expect(project(result,'observer').remaining).toBe(3);
    expect(result.state.encounters).toHaveLength(1);expect(tacticalPlan(undefined,'a','b',0)).toEqual({});
  });
  test('active retreat pays once, zero morale routes all without a free strike',()=>{
    for(const morale of [15,70]){
      const d=script();d.genesis.units[0]!.morale=morale;d.intents.push(order('withdraw'));
      const draft=run(d,10);
      expect(tacticalPlan(draft.candidate!.state.domains.tactics,'garrison','raiders',0)).toEqual({withdraw:'garrison'});
      expect(tacticalPlan(draft.candidate!.state.domains.tactics,'garrison','raiders',1)).toEqual({});
      // Domain contract ends at the W4 handoff. The host owns publication.
      const result=draft.candidate!,u=result.state.units[0]!;
      expect(draft.state.units[0]!.morale).toBe(morale);
      expect(u).toMatchObject({morale:morale-15,troopCount:morale===15?0:100,routed:morale===15?100:0});
      expect(result.state.rosters[0]!.cohorts[0]!.status).toBe(morale===15?'routed':'active');
      expect(result.state.encounters).toHaveLength(0);
      const events=(kind:string)=>result.events.filter(e=>e.kind===kind);
      expect(events('battleRound')).toHaveLength(0);expect(events('battleResolved')).toHaveLength(0);
      expect(events('battleEnded')).toMatchObject([{data:{result:'withdrawal',unitId:'garrison'}}]);
      expect(events('unitExited')).toMatchObject([{data:{routed:morale===15?100:0}}]);
    }
  });
  test('defender approaches after the ranged shot, cavalry charge is not repeated next week',()=>{
    const d=script();d.genesis.borders![0]!.distance=2;d.rosters![0]!.troopType='crossbow';
    d.intents.push({...order('attack'),action:'template',args:{unitId:'garrison',operation:'attack'}},
      {...order('attack',1,'observer',1),args:{unitId:'raiders',targetUnitId:'garrison',operation:'attack',advance:1}});
    const s=run(d,19);expect(s.state.units[1]!.troopCount).toBe(76);
    expect(s.state.units[0]!.morale).toBe(61);expect(advanceBy(s,7,digest).state.units[0]!.morale).toBe(56);
  });
});

test('BTL-007/009/014: morale groups, forced contact, withdrawal and capture cutoffs',()=>{
  expect(spiritChange(80,[bow],{hungry:true,pressure:true,flanked:true})).toBe(66);
  expect(spiritChange(80,[{...bow,grade:'recruit'}],{hungry:true})).toBe(71);
  expect(spiritChange(6,[bow],{hungry:true,victory:true})).toBe(0);
  expect(retreat(15,50,[bow])).toEqual({morale:0,baggage:35,baggageLost:15,routing:true});
  const ids=['a','b','a'];expect(commanderCapture(80,ids,true,'zero')).toEqual({capturePermille:560,captured:true});
  expect([559,560].map(n=>commanderCapture(80,ids,true,'full',n).captured)).toEqual([true,false]);
  expect(()=>commanderCapture(80,ids,true,'low')).toThrow('REGISTERED_ROLL_REQUIRED');
  expect(commanderCapture(80,ids,false,'low').captured).toBe(false);
  const parts=[{...bow,n:70,grade:'elite' as const,cohorts:[]},{...bow,n:30,id:'spear' as const,cohorts:[]}];
  expect(crossbowContact(parts,{terrain:'forest',distance:2},{forcedMelee:true,home:true,charged:true})).toMatchObject({fit:900,penalty:2});
});

test('BTL-008/010: registered damage atom spends once; aptitude affects only the attacking column',()=>{
  const d=script(),r=d.rosters![0]!,parts=components(r);
  const p:TacticalProfile={unitId:r.unitId,command:39,aptitude:{spear:'A'},techniques:[
    {id:'sample',slot:2,troopType:'spear',distance:1,atom:'damage',commandCost:40,powerPermille:1500}]};
  expect(recoverCommand({...p,leadership:85,home:true,formation:true})).toBe(62);
  expect(resolveTechnique(p,'sample',parts,1)).toBe('INSUFFICIENT_COMMAND');
  expect(resolveTechnique({...p,command:40},'sample',parts,1)).toEqual({command:0,commandCost:40,powerPermille:1500});
  const f={battleId:'b',attacker:d.genesis.units[0]!,defender:d.genesis.units[1]!,attackerRoster:r,defenderRoster:d.rosters![1]!,
    coefficients:{baseDamagePermille:100,deadPermille:300,woundedPermille:700}};
  expect(fightBattle({...f,tactical:{distance:1,attacker:{aptitude:p.aptitude,powerPermille:1500,commandCost:40},defender:{hold:true}}})).toMatchObject({defenderLoss:20,attackerLoss:0,attackerCommandSpent:40});
  expect(fightBattle(f)).toMatchObject({defenderLoss:12,attackerLoss:9});
});
