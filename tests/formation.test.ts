import {describe,expect,test} from 'bun:test';
import type {Cohort,Roster,TroopType,Unit} from '../protocol/model.ts';
import {deepFreeze} from '../engine/core/canonical.ts';
import {fightBattle,fightRound,startEncounter,type BattleFight} from '../engine/rules/battle.ts';
import {applyAttritionToRoster,hasActiveTroopType,transferLoss,troopTypeOf,verifyRoster} from '../engine/rules/roster.ts';

const batch=(id:string,troopCount:number,troopType?:TroopType,training=50):Cohort=>({
  id,status:'active',troopCount,training,battleCount:0,...(troopType?{troopType}:{}),
});
const unit=(id:string,cohorts:Cohort[]):Unit=>({id,ownerId:id,cityId:id,rationLineId:id,
  troopCount:cohorts.reduce((n,c)=>c.status==='active'?n+c.troopCount:n,0),morale:70,routed:0,deserted:0});
const fight=(a:Cohort[],d=[batch('d',100)]):BattleFight=>({
  battleId:'field',attacker:unit('A',a),defender:unit('D',d),
  attackerRoster:{unitId:'A',troopType:'spear',dead:0,cohorts:a},
  defenderRoster:{unitId:'D',troopType:'spear',dead:0,cohorts:d},
  coefficients:{baseDamagePermille:100,deadPermille:300,woundedPermille:700},
});
const round=(f:BattleFight)=>fightRound(deepFreeze(f),startEncounter('field','A','D'));
const count=(r:Roster,type:TroopType,status:Cohort['status']='active')=>r.cohorts
  .filter(c=>c.status===status&&troopTypeOf(r,c)===type).reduce((n,c)=>n+c.troopCount,0);
const attack=[batch('s',70),batch('c',30,'cavalry')];

describe('BTL-004/008/010/011: mixed border strikes',()=>{
  test('5700:5300 → 6:5 casualties, 2:1 deaths, 4:4 wounds, then only 44 cavalry and 45 halberds reply',()=>{
    const d=[batch('dc',50,'cavalry'),batch('dh',50,'halberd')];
    const first=round(fight(attack,d)),{outcome:o,encounter:e}=first;
    expect(round(fight(attack.toReversed(),d.toReversed()))).toEqual(first);
    expect(o).toMatchObject({defenderLoss:11,defenderDead:3,defenderWounded:8,attackerLoss:10});
    expect([count(o.defender,'cavalry'),count(o.defender,'halberd')]).toEqual([44,45]);
    expect([count(o.defender,'cavalry','wounded'),count(o.defender,'halberd','wounded')]).toEqual([4,4]);
    expect(e.attackCarry).toEqual({numerator:'0',denominator:'1'});
    // Reply: (44 + 45 × (0.7 × 1.2 + 0.3)) / 10 = 9.53.
    expect(e.replyCarry).toEqual({numerator:'-47',denominator:'100'});
    expect(o.defender.cohorts.every(c=>c.battleCount===0)).toBe(true);
    expect(fightBattle(fight(attack,d)).defender.cohorts.every(c=>c.battleCount===1)).toBe(true);
  });
  test('8550:2650 → 11.2, not 9+3; exact carry survives replay',()=>{
    const f=fight(attack,[batch('dc',75,'cavalry'),batch('dh',25,'halberd')]);
    const {outcome:o,encounter:e}=round(f);
    expect(o.defenderLoss).toBe(11);
    expect([count(o.defender,'cavalry'),count(o.defender,'halberd')]).toEqual([67,22]);
    expect(e.attackCarry).toEqual({numerator:'1',denominator:'5'});
    const next={...f,attacker:o.attackerUnit,defender:o.defenderUnit,attackerRoster:o.attacker,defenderRoster:o.defender};
    expect(fightRound(next,JSON.parse(JSON.stringify(e)))).toEqual(fightRound(next,e));
  });
  test('grade per type, not per batch or whole army: 500/80 + 500/110 = 475/44',()=>{
    const d=[batch('d1',50,'halberd',20),batch('d2',25,'spear',50),batch('d3',25,undefined,90)];
    const {outcome:o,encounter:e}=round(fight([batch('a',100)],d));
    expect(o.defenderLoss).toBe(11);
    expect(e.attackCarry).toEqual({numerator:'-9',denominator:'44'});
    expect(o.defender.cohorts.filter(c=>c.status==='active').map(c=>c.troopCount)).toEqual([44,22,23]);
  });
  test('forest and mountain defend both ways, street defends only the original defender',()=>{
    const f=fight([batch('a',100)]);
    for(const terrain of ['forest','mountain'] as const){
      expect(fightBattle({...f,terrain})).toMatchObject({defenderLoss:8,attackerLoss:8});
    }
    expect(fightBattle({...f,terrain:'street'})).toMatchObject({defenderLoss:8,attackerLoss:9});
    expect(fightBattle(f)).toEqual(fightBattle({...f,terrain:'plain',distance:1}));
  });
  test('cap before reallocation; child wounds and partially routed batches retain their type',()=>{
    const f=fight(attack,[batch('one',1,'halberd'),batch('nine',9,'cavalry')]);
    const result=transferLoss(f.defender,f.defenderRoster,5,'b',300,700,1,new Map([['halberd',99n],['cavalry',1n]]));
    expect(result).toMatchObject({dead:2,wounded:3});
    expect(count(result.roster,'cavalry')).toBe(5);
    expect(count(result.roster,'halberd','wounded')).toBe(1);
    const after={...result.unit,troopCount:3,routed:2};
    const routed=applyAttritionToRoster(result.unit,after,result.roster);
    expect(count(routed,'cavalry','routed')).toBe(2);
    verifyRoster(after,routed);
  });
  test('default is a fallback, not a phantom third component; three actual types are rejected',()=>{
    const f=fight([...attack,batch('h',1,'halberd')]);
    expect(()=>round(f)).toThrow('TOO_MANY_TROOP_TYPES');
    expect(hasActiveTroopType(f.attackerRoster,'spear')).toBe(true);
    const old:Cohort={...batch('old',90,'crossbow'),status:'wounded'};
    const withOld=fight([...attack,old]);
    expect(hasActiveTroopType(withOld.attackerRoster,'crossbow')).toBe(false);
    expect(fightBattle({...withOld,distance:2}).defenderLoss).toBe(0);
  });
});

describe('BTL-003/007/009: crossbow contact and actual contributors',()=>{
  test('70 spears + 30 bows at distance 2 → 3.6; neither idle attackers nor untouched targets earn credit',()=>{
    const f={...fight([batch('s',70),batch('x',30,'crossbow')],[batch('d',99),batch('h',1,'halberd')]),distance:2 as const};
    const {encounter:e}=round(f),o=fightBattle(f);
    expect(o).toMatchObject({defenderLoss:4,defenderDead:1,defenderWounded:3,attackerLoss:0,attackerUnit:{morale:70}});
    expect(e.attackCarry).toEqual({numerator:'-2',denominator:'5'});
    expect(o.attacker.cohorts.map(c=>c.battleCount)).toEqual([0,1]);
    expect(o.defender.cohorts.map(c=>c.battleCount)).toEqual([1,0,1]);
    expect(e.pendingBatchIds).not.toContain('s');
    expect(e.pendingBatchIds).not.toContain('h');
  });
  test('single loss breaks ties by component before batch; ranged nonparticipants get no credit',()=>{
    const d=[batch('a',10,'halberd'),batch('y',5,'cavalry'),batch('z',5,'cavalry')];
    const f=fight([batch('x',5,'crossbow')],d);
    const o=fightBattle({...f,distance:2});
    expect(o.defenderLoss).toBe(1);
    expect(o.defender.cohorts.map(c=>[c.troopCount,c.battleCount])).toEqual([[10,0],[4,1],[5,0],[1,1]]);
    expect(o.defender.cohorts.at(-1)).toMatchObject({troopType:'cavalry',status:'wounded'});
  });
  test('a ranged reply uses only the remaining bows; a shot without any bows preserves carry',()=>{
    const f={...fight([batch('x',100,'crossbow')],[batch('d',80),batch('dx',20,'crossbow')]),distance:2 as const};
    const {outcome:o,encounter:e}=round(f);
    expect(count(o.defender,'crossbow')).toBe(18);
    expect(o.attackerLoss).toBe(2);
    expect(e.replyCarry).toEqual({numerator:'4',denominator:'25'});
    const miss=fightRound({...fight(attack),distance:2},{...startEncounter('field','A','D'),replyCarry:e.replyCarry});
    expect(miss.encounter.replyCarry).toEqual(e.replyCarry);
    expect(miss.encounter.pendingBatchIds).toEqual([]);
  });
  test('adjacent fit applies only to bows; guard threshold inclusive, cavalry is not a guard',()=>{
    const adjacent=(n:number,type:TroopType)=>fightBattle(fight([batch('g',n,type),batch('x',100-n,'crossbow')]));
    for(const type of ['spear','halberd'] as const){
      // Against spears, halberds also receive their own counter bonus.
      expect(adjacent(30,type)).toMatchObject({defenderLoss:type==='spear'?9:10,attackerUnit:{morale:68}});
    }
    expect(adjacent(29,'spear')).toMatchObject({defenderLoss:8,attackerUnit:{morale:65}});
    expect(adjacent(30,'cavalry')).toMatchObject({defenderLoss:8,attackerUnit:{morale:65}});
    const f=fight([batch('x',100,'crossbow')]);
    expect(fightBattle(f)).toMatchObject({defenderLoss:7,attackerUnit:{morale:65}});
    expect(fightBattle({...f,terrain:'forest'})).toMatchObject({defenderLoss:7,attackerUnit:{morale:66}});
    expect(fightBattle({...f,attacker:{...f.attacker,morale:5}})).toMatchObject({defenderLoss:0,attackerLoss:0,attackerUnit:{morale:0}});
  });
});
