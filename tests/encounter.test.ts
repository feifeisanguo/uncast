import {describe,expect,test} from 'bun:test';
import type {Cohort,Roster,Unit} from '../protocol/model.ts';
import {canonical,deepFreeze} from '../engine/core/canonical.ts';
import {fightBattle,fightRound,finishEncounter,startEncounter,type BattleFight,type BattleOutcome} from '../engine/rules/battle.ts';
import {applyAttritionToRoster,gradeOf,strikeDamage,verifyRosters} from '../engine/rules/roster.ts';

const active=(id:string,troopCount:number):Cohort=>({id,status:'active',troopCount,training:50,battleCount:1});
const unit=(id:string,troopCount:number,morale:number):Unit=>({id,cityId:id,ownerId:id,rationLineId:id,troopCount,morale,deserted:0,routed:0});
const roster=(unitId:string,n:number):Roster=>({unitId,troopType:'spear',dead:0,cohorts:[active(unitId+'-main',n)]});
const fight=(a:number,d:number):BattleFight=>({battleId:'skirmish',attacker:unit('A',a,61),defender:unit('D',d,72),
  attackerRoster:roster('A',a),defenderRoster:roster('D',d),coefficients:{baseDamagePermille:100,deadPermille:300,woundedPermille:700}});
const start=()=>startEncounter('skirmish','A','D');
const next=(f:BattleFight,o:BattleOutcome):BattleFight=>({...f,attacker:o.attackerUnit,defender:o.defenderUnit,attackerRoster:o.attacker,defenderRoster:o.defender});
const fraction=(numerator:string,denominator:string)=>({numerator,denominator});

describe('BTL-001/010/013 persistent W4 rounds',()=>{
  test('four against four: independent pools, JSON replay, and reply with surviving strength',()=>{
    const f=deepFreeze(fight(4,4)),initial=deepFreeze(start());
    const first=fightRound(f,initial);
    expect(first.encounter).toEqual({...initial,round:1,attackCarry:fraction('2','5'),replyCarry:fraction('2','5')});
    expect(first.outcome).toMatchObject({defenderLoss:0,attackerLoss:0});
    const saved=canonical(first.encounter),week2=deepFreeze(next(f,first.outcome));
    const second=fightRound(week2,deepFreeze(first.encounter));
    expect(fightRound(week2,JSON.parse(saved))).toEqual(second);
    expect(second.outcome).toMatchObject({defenderLoss:1,attackerLoss:1,attackerTroopsAfter:3,defenderTroopsAfter:3});
    expect(second.encounter).toMatchObject({round:2,attackCarry:fraction('-1','5'),replyCarry:fraction('-3','10')});
    expect(initial.round).toBe(0);
    expect(()=>fightRound({...week2,battleId:'other'},first.encounter)).toThrow('ENCOUNTER_MISMATCH');
    expect(()=>fightRound(week2,startEncounter('skirmish','D','A'))).toThrow('ENCOUNTER_MISMATCH');
  });
  test('half rounds up once, then a smaller hit leaves a negative fraction, never a refund',()=>{
    const f=fight(5,10),first=fightRound(f,start());
    expect(first.outcome).toMatchObject({defenderLoss:1,attackerLoss:1});
    expect(first.encounter.attackCarry).toEqual(fraction('-1','2'));
    const second=fightRound(next(f,first.outcome),first.encounter);
    expect(second.outcome).toMatchObject({defenderLoss:0,defenderTroopsAfter:9});
    expect(second.encounter.attackCarry).toEqual(fraction('-1','10'));
  });
  test('twenty neutral five-person hits alternate 1/0; an empty strike preserves -1/2',()=>{
    const f=fight(5,100);
    let carry=start().attackCarry,total=0;
    for(let i=0;i<20;i++){
      const hit=strikeDamage(f.attackerRoster,f.defenderRoster,61,72,100,carry);
      expect(hit.loss).toBe(i%2===0?1:0);
      carry=hit.carry;total+=hit.loss;
      if(i===0)expect(strikeDamage(f.attackerRoster,f.defenderRoster,61,72,100,carry,0)).toEqual({loss:0,carry:fraction('-1','2')});
    }
    expect(total).toBe(10);expect(carry).toEqual(fraction('0','1'));
  });
  test('fractions add across a changed defense panel without intermediate rounding',()=>{
    const f=fight(4,4);f.defender.morale=80;
    const first=fightRound(f,start());
    expect(first.encounter).toMatchObject({attackCarry:fraction('8','23'),replyCarry:fraction('23','50')});
    const week2=next(f,first.outcome);week2.defender={...week2.defender,morale:79};
    const second=fightRound(week2,first.encounter);
    expect(second.encounter).toMatchObject({attackCarry:fraction('-29','115'),replyCarry:fraction('-6','25')});
  });
  test('overkill clears the target pool, skips the reply and credits the surviving wound',()=>{
    const f=fight(101,3),{outcome:o,encounter:e}=fightRound(f,start());
    expect(o).toMatchObject({defenderLoss:3,defenderDead:1,defenderWounded:2,defenderTroopsAfter:0,attackerLoss:0});
    expect(e.attackCarry).toEqual(fraction('0','1'));
    expect(o.defender.cohorts).toMatchObject([{status:'wounded',battleCount:1,exitMorale:72}]);
    const closed=finishEncounter(e,[o.attacker,o.defender]);
    expect(closed.map(r=>r.cohorts[0]!.battleCount)).toEqual([2,2]);
    expect(()=>fightRound(next(f,o),e)).toThrow('NO_ACTIVE_TROOPS');
  });
  test('round 30 is the last; zero actual losses earn no credit',()=>{
    let f=fight(1,1),e=start();f.coefficients.baseDamagePermille=1;
    for(let i=1;i<=30;i++){
      const result=fightRound(f,e);e=result.encounter;f=next(f,result.outcome);
      expect(e.round).toBe(i);
    }
    expect(e).toMatchObject({attackCarry:fraction('0','1'),replyCarry:fraction('0','1')});
    expect(()=>fightRound(f,e)).toThrow('ENCOUNTER_ROUND_LIMIT');
    expect(finishEncounter(e,[f.attackerRoster,f.defenderRoster])).toEqual([roster('A',1),roster('D',1)]);
  });
});

describe('BTL-003/011 W6 survivor credit',()=>{
  test('wound IDs are stable across input permutations and disjoint from other rosters',()=>{
    const f=fight(40,40);
    f.defenderRoster.cohorts=[active('secret-a',20),{...active('secret-b',20),training:60}];
    const other=roster('other',1);other.cohorts=[active('secret-a.wskirmish',1)];
    const o=fightBattle(f);
    verifyRosters([o.attackerUnit,o.defenderUnit,unit('other',1,60)],[o.attacker,o.defender,other]);
    const wounds=o.defender.cohorts.filter(c=>c.status==='wounded');
    expect(wounds).toHaveLength(2);
    f.defenderRoster.cohorts.reverse();
    expect(fightBattle(f).defender.cohorts.filter(c=>c.status==='wounded')).toEqual(wounds);
    expect(canonical(o.attacker)).not.toContain('secret-');
  });
  test('only the tied loss winner, its wound and positive contributors earn credit after W5 rout',()=>{
    const f=fight(5,4);
    f.attackerRoster.cohorts=[active('x',2),active('y',3)];
    f.defenderRoster.cohorts=[active('b',2),active('a',2),{...active('old',3),status:'wounded',exitMorale:42}];
    const {outcome:o,encounter:e}=fightRound(deepFreeze(f),start());
    const reversed={...f,defenderRoster:{...f.defenderRoster,cohorts:[...f.defenderRoster.cohorts].reverse()}};
    expect(fightRound(reversed,start()).encounter).toEqual(e);
    expect(o).toMatchObject({defenderLoss:1,attackerLoss:0});
    expect(o.defender.cohorts.every(c=>c.battleCount===1)).toBe(true);
    const after={...o.defenderUnit,morale:0,deserted:1,routed:2,troopCount:0};
    const routed=applyAttritionToRoster(o.defenderUnit,after,o.defender);
    const input=deepFreeze([roster('other',10),routed,o.attacker]);
    const closed=finishEncounter(deepFreeze(e),input);
    expect(closed[0]).toEqual(input[0]);
    expect(closed[1]!.cohorts).toMatchObject([
      {id:'b',status:'routed',troopCount:1,battleCount:1},{id:'a',status:'routed',troopCount:1,battleCount:2},
      {id:'old',status:'wounded',battleCount:1,exitMorale:42},{status:'wounded',battleCount:2,exitMorale:72},
    ]);
    expect(closed[2]!.cohorts.map(c=>c.battleCount)).toEqual([2,2]);
    verifyRosters([unit('other',10,60),after,o.attackerUnit],closed);
  });
  test('one credit per battle, not per week; legacy one-round play settles immediately',()=>{
    const f=fight(100,100),legacy=fightBattle(f);
    const first=fightRound(f,start()),second=fightRound(next(f,first.outcome),first.encounter);
    expect(legacy).toMatchObject({defenderLoss:10,attackerLoss:9,attackerGradeAfter:'veteran',defenderGradeAfter:'veteran'});
    expect(legacy.attacker.cohorts[1]).toMatchObject({battleCount:2,exitMorale:61});
    expect(legacy.defender.cohorts[1]).toMatchObject({battleCount:2,exitMorale:72});
    expect(first.outcome).toMatchObject({attackerGradeAfter:'regular',defenderGradeAfter:'regular'});
    const {outcome:o,encounter:e}=second;
    expect(o).toMatchObject({attackerTroopsAfter:83,defenderTroopsAfter:81,attackerLoss:8,defenderLoss:9});
    const input=deepFreeze([o.attacker,o.defender]);
    expect(input.flatMap(r=>r.cohorts.map(c=>c.battleCount))).toEqual([1,1,1,1,1,1]);
    const closed=finishEncounter(e,input);
    verifyRosters([o.attackerUnit,o.defenderUnit],closed);
    expect(closed.map(gradeOf)).toEqual(['veteran','veteran']);
    expect(closed.flatMap(r=>r.cohorts.map(c=>c.battleCount))).toEqual([2,2,2,2,2,2]);
    const wounds=closed.flatMap(r=>r.cohorts.filter(c=>c.status==='wounded'));
    expect(new Set(wounds.map(c=>c.id)).size).toBe(4);
    expect(wounds.every(c=>c.id.startsWith('@'))).toBe(true);
    expect(wounds.map(c=>c.exitMorale)).toEqual([61,61,72,72]);
    const later=fightBattle({...next(f,o),battleId:'later',attackerRoster:closed[0]!,defenderRoster:closed[1]!});
    expect(later.attacker.cohorts.map(c=>c.battleCount)).toEqual([3,2,2,3]);
  });
});
