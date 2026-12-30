import {beforeAll,describe,expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import type {Roster,Script,Unit} from '../protocol/model.ts';
import {advanceBy,createWorld,project,save,restore} from '../engine/core/kernel.ts';
import {canonical} from '../engine/core/canonical.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset,parsePluginJson} from '../simulator/loader.ts';
import {gradeOf,receiveLoss,effectiveStats,rosterTotals,verifyRoster} from '../engine/rules/roster.ts';
import {fightBattle} from '../engine/rules/battle.ts';
import {parseScript} from '../protocol/validate.ts';
let rules:CompiledRuleset;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);});
const script=(name:string):Script=>parseScript(parsePluginJson(readFileSync(`scenarios/${name}.json`,'utf8')));
const run=(s:Script,n=39)=>advanceBy(createWorld(s,rules,digest),n,digest);
const unit=(troops=100,morale=70):Unit=>({id:'u',cityId:'C',ownerId:'north',rationLineId:'u',troopCount:troops,morale,deserted:0,routed:0});
const roster=(cohorts:Roster['cohorts'],dead=0):Roster=>({unitId:'u',troopType:'spear',dead,cohorts});
describe('W4 homogeneous skirmish and cohort history',()=>{
  test('quality uses active weighted training and battle count; elite requires both thresholds',()=>{
    expect(gradeOf(roster([{id:'a',status:'active',troopCount:10,training:80,battleCount:0},{id:'b',status:'wounded',troopCount:100,training:100,battleCount:20}]))).toBe('veteran');
    expect(gradeOf(roster([{id:'a',status:'active',troopCount:10,training:49,battleCount:1}]))).toBe('regular');
    expect(gradeOf(roster([{id:'a',status:'active',troopCount:10,training:39,battleCount:0}]))).toBe('recruit');
    expect(gradeOf(roster([{id:'a',status:'active',troopCount:10,training:90,battleCount:3}]))).toBe('elite');
    expect(gradeOf(roster([{id:'a',status:'active',troopCount:10,training:89,battleCount:30}]))).toBe('veteran');
    expect(effectiveStats(roster([{id:'a',status:'active',troopCount:3,training:50,battleCount:1},{id:'b',status:'active',troopCount:2,training:60,battleCount:2}]))).toEqual({troopCount:5,training:54,battleCount:1});
  });
  test('only the cohort receiving a loss receives credit; wounded keeps the batch',()=>{
    const u=unit(20);const r=roster([
      {id:'a',status:'active',troopCount:10,training:50,battleCount:1},
      {id:'b',status:'active',troopCount:10,training:50,battleCount:1},
    ]);
    const out=receiveLoss(u,r,1,'battle',300,700);expect(out.unit.troopCount).toBe(19);expect(out.dead).toBe(0);expect(out.wounded).toBe(1);
    expect(out.roster).toEqual({unitId:'u',troopType:'spear',dead:0,cohorts:[
      {id:'a',status:'active',troopCount:9,training:50,battleCount:2},
      {id:'b',status:'active',troopCount:10,training:50,battleCount:1},
      {id:'a.wbattle',status:'wounded',troopCount:1,training:50,battleCount:2},
    ]});
    expect(effectiveStats(out.roster)).toEqual({troopCount:19,training:50,battleCount:1});
    expect(out.roster.cohorts.filter(c=>c.status==='active').reduce((n,c)=>n+c.troopCount*c.battleCount,0)).toBe(28);
    expect(gradeOf(out.roster)).toBe('regular');verifyRoster(out.unit,out.roster);
    expect(()=>receiveLoss(u,r,0,'x',300,700)).toThrow('CASUALTY_ALLOCATION');
  });
  test('counter, ordered first strike, retaliation and integer panels',()=>{
    const a=unit();const d:Unit={...unit(),id:'d',ownerId:'south'};
    const ar=roster([{id:'a',status:'active',troopCount:100,training:50,battleCount:0}]);
    const dr:Roster={unitId:'d',troopType:'cavalry',dead:0,cohorts:[{id:'d',status:'active',troopCount:100,training:50,battleCount:0}]};
    const out=fightBattle({battleId:'b',attacker:a,attackerRoster:ar,defender:d,defenderRoster:dr,coefficients:{baseDamagePermille:100,deadPermille:300,woundedPermille:700}});
    expect([out.defenderLoss,out.defenderDead,out.defenderWounded,out.attackerLoss,out.attackerDead,out.attackerWounded]).toEqual([12,4,8,9,3,6]);
    expect([out.attackerTroopsAfter,out.defenderTroopsAfter]).toEqual([91,88]);
    expect([out.attackerGradeBefore,out.attackerGradeAfter,out.defenderGradeAfter]).toEqual(['regular','regular','regular']);
    for(const [u,r] of [[out.attackerUnit,out.attacker],[out.defenderUnit,out.defender]] as const){
      verifyRoster(u,r);expect(rosterTotals(r).active).toBe(u.troopCount);expect(u.troopCount+r.dead+rosterTotals(r).wounded).toBe(100);
      expect(r.cohorts.find(c=>c.status==='active')!.battleCount).toBe(1); // receive+cause cannot double-credit
    }
  });
  test('W0 rejects unauthorized, non-adjacent, rosterless and busy attacks',()=>{
    const wrong=script('skirmish');(wrong.intents[0] as Extract<Script['intents'][number],{kind:'attack'}>).seatId='observer';
    expect(run(wrong,12).commits[0]!.events.find(e=>e.kind==='rejected')!.data).toEqual({id:'sortie0',reason:'NOT_AUTHORIZED'});
    const noBorder=script('skirmish');noBorder.genesis.borders=[];const ns=run(noBorder,12);
    expect(ns.commits[0]!.events.find(e=>e.kind==='rejected')!.data).toEqual({id:'sortie0',reason:'NOT_ADJACENT'});
    const noRoster=script('skirmish');noRoster.rosters=noRoster.rosters!.filter(r=>r.unitId!=='raiders');expect(run(noRoster,12).commits[0]!.events.some(e=>e.kind==='rejected'&&(e.data as {reason:string}).reason==='ARMY_NOT_READY')).toBe(true);
    const busy=script('skirmish');busy.intents.push({...busy.intents[0]!,intentId:'sortie1',sequence:1});const b=run(busy,12);
    expect(b.commits[0]!.events.filter(e=>e.kind==='attacked')).toHaveLength(1);expect(b.commits[0]!.events.some(e=>e.kind==='rejected'&&(e.data as {reason:string}).reason==='UNIT_BUSY')).toBe(true);
  });
  test('two linked weeks turn surviving active cohorts veteran without duplicating wounded history',()=>{
    const s=run(script('veteran'));expect(s.state.rosters).toHaveLength(2);
    const report=s.commits.flatMap(c=>c.events).filter(e=>e.kind==='battleResolved').map(e=>e.data as {defenderLoss:number;attackerLoss:number;attackerGradeAfter:string;defenderGradeAfter:string});
    expect(report.map(r=>[r.defenderLoss,r.attackerLoss,r.attackerGradeAfter,r.defenderGradeAfter])).toEqual([[12,9,'regular','regular'],[11,8,'veteran','veteran']]);
    for(const u of s.state.units){const r=s.state.rosters.find(r=>r.unitId===u.id)!;verifyRoster(u,r);expect(r.dead+rosterTotals(r).active+rosterTotals(r).wounded).toBe(100);}
    expect(s.state.units.map(u=>u.troopCount)).toEqual([83,77]);
    expect(s.state.rosters.map(r=>r.dead)).toEqual([5,7]);
    expect(s.state.balances.people).toBe(200);
    expect(s.state.rosters[1]!.cohorts.map(c=>c.battleCount)).toEqual([2,1,2]);
  });
  test('W5 rout moves the surviving active cohort and keeps wounded in place',()=>{
    const d=script('skirmish');for(const u of d.genesis.units)u.morale=6;
    const s=run(d);for(const u of s.state.units){expect(u.troopCount).toBe(0);expect(u.routed).toBeGreaterThan(0);const r=s.state.rosters.find(x=>x.unitId===u.id)!;verifyRoster(u,r);}
    expect(s.state.units.map(u=>u.routed)).toEqual([91,88]);expect(s.state.balances.people).toBe(200);
    expect(s.state.rosters.map(r=>r.cohorts.filter(c=>c.status==='routed').reduce((n,c)=>n+c.troopCount,0))).toEqual([91,88]);
  });
  test('siege attrition removes deserters and reroutes the remainder on the same cohorts',()=>{
    const d=script('skirmish');for(const u of d.genesis.units)u.morale=6;
    d.facts.push({kind:'siege',cityId:'C',weekIndex:0,encirclement:60});
    const s=run(d);const garrison=s.state.units.find(u=>u.id==='garrison')!;
    const r=s.state.rosters.find(r=>r.unitId==='garrison')!;
    expect(garrison).toMatchObject({troopCount:0,deserted:4,routed:87,morale:0});
    expect(r.cohorts.filter(c=>c.status==='wounded').reduce((n,c)=>n+c.troopCount,0)).toBe(6);
    expect(r.cohorts.find(c=>c.id==='garrison-main')).toMatchObject({status:'routed',troopCount:87});
    verifyRoster(garrison,r);expect(s.state.balances.people).toBe(200);
  });
  test('damage caps at defending headcount and annihilation prevents a reply',()=>{
    const d=script('skirmish');d.genesis.units[1]!.troopCount=3;d.rosters![1]!.cohorts[0]!.troopCount=3;
    const s=run(d,12);expect(s.state.units.map(u=>u.troopCount)).toEqual([100,0]);
    expect(s.state.balances.people).toBe(103);expect(s.state.rosters[1]!.dead).toBe(1);
  });
  test('veteran panel changes the strike but its new credit does not boost the same battle',()=>{
    const d=script('skirmish');d.rosters![1]!.cohorts[0]!.battleCount=2;
    const s=run(d,12);expect(s.state.rosters[1]!.cohorts[0]!.battleCount).toBe(3);
    expect(s.state.units.map(u=>u.troopCount)).toEqual([90,89]);
    expect(gradeOf(s.state.rosters[1]!)).toBe('veteran');
    expect(s.genesisHash).not.toBe(run(script('skirmish'),0).genesisHash);
    const old={...save(s,digest),version:'d4.1'};
    expect(()=>restore(old,rules,digest)).toThrow('RULESET_MISMATCH');
  });
  test('battle inputs permute canonically, battle commit replays and mid-month projection exposes only own roster',()=>{
    const d=script('skirmish');for(const u of d.genesis.units)u.morale=6;const ref=run(d);
    d.rosters!.reverse();for(const r of d.rosters!)r.cohorts.reverse();const result=run(d);expect(result.commits).toEqual(ref.commits);
    const view=project(result,'observer');expect(view.units.map(u=>u.id)).toEqual(['raiders']);
    const near=run(script('skirmish'),30);const restored=restore(JSON.parse(canonical(save(near,digest))),rules,digest);expect(restored.commits).toEqual(near.commits);
  });
  test('roster schema and semantics fail closed for unverifiable people',()=>{
    const d=script('skirmish');d.rosters![0]!.cohorts[0]!.troopCount=99;expect(()=>parseScript(d)).toThrow(/semantic/);
    const bad=script('skirmish');bad.rosters!.push({...bad.rosters![0]!,cohorts:[{id:'other',status:'active',troopCount:1,training:0,battleCount:0}]});expect(()=>parseScript(bad)).toThrow(/duplicate roster/);
    const wrong=script('skirmish');wrong.genesis.roads![0]!.to='E';expect(()=>parseScript(wrong)).toThrow(/semantic/);
  });
});
