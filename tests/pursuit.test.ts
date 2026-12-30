import {describe,expect,test} from 'bun:test';
import type {Cohort,Roster,Unit} from '../protocol/model.ts';
import {compare,deepFreeze} from '../engine/core/canonical.ts';
import {pursueExit} from '../engine/rules/pursuit.ts';
import {rosterTotals,verifyRoster} from '../engine/rules/roster.ts';

const active=(id:string,troopCount:number):Cohort=>({id,status:'active',troopCount,training:50,battleCount:2});
const unit=(troopCount:number):Unit=>({id:'D',cityId:'C',ownerId:'D',rationLineId:'L',troopCount,morale:0,deserted:0,routed:0});
const roster=(...cohorts:Cohort[]):Roster=>({unitId:'D',troopType:'spear',dead:0,cohorts});
const pursue=(u:Unit,r:Roster,loss:number)=>pursueExit(deepFreeze(u),deepFreeze(r),loss,'battle','A');

describe('BTL-011/014 W4 pursuit exit',()=>{
  test('G39: one 11-person hit, split across equal batches before death and capture',()=>{
    const a:Cohort={...active('a',50),troopType:'cavalry',training:80,battleCount:4};
    const b=active('b',50);
    const result=pursue(unit(100),roster(b,a),11);
    expect(pursue(unit(100),roster(a,b),11)).toEqual(result);
    expect(result).toMatchObject({unit:unitAfterExit(89),dead:3,wounded:6,captured:2,routed:89});
    expect(result.roster.dead).toBe(3);
    expect(rosterTotals(result.roster)).toEqual({active:0,wounded:6,captured:2,routed:89});
    verifyRoster(result.unit,result.roster);
    const {cohorts}=result.roster;
    expect(result.affected).toEqual(cohorts.map(c=>c.id).sort(compare));
    for(const parent of [a,b]){
      const rows=cohorts.filter(c=>c.training===parent.training);
      expect(rows).toHaveLength(3);
      const routed=rows.find(c=>c.status==='routed')!;
      const wound=rows.find(c=>c.status==='wounded')!;
      const captive=rows.find(c=>c.status==='captured')!;
      expect(routed).toMatchObject({id:parent.id,troopCount:parent===a?44:45});
      expect(wound).toMatchObject({troopCount:3,exitMorale:0});
      expect(captive.troopCount).toBe(1);
      expect(Object.hasOwn(captive,'exitMorale')).toBe(false);
      for(const child of [wound,captive]){
        expect(child.id.endsWith(':'+parent.id)).toBe(true);
        expect(child.troopType).toBe(parent.troopType);
        expect(child.battleCount).toBe(parent.battleCount);
      }
    }
    expect(()=>pursue(result.unit,result.roster,11)).toThrow('INVALID_PURSUIT_TARGET');
  });

  test('unequal batches: 8/3 hits, then 2/1 dead, then 2/0 captured from the remaining 6/2',()=>{
    const r=roster(active('a',75),active('b',25));
    const result=pursue(unit(100),r,11);
    const totalsFor=(id:string)=>rosterTotals({...result.roster,cohorts:result.roster.cohorts.filter(
      c=>c.id===id||c.id.endsWith(':'+id))});
    expect(totalsFor('a')).toEqual({active:0,routed:67,wounded:4,captured:2});
    expect(totalsFor('b')).toEqual({active:0,routed:22,wounded:2,captured:0});
    expect(result.roster.dead).toBe(3);
  });

  test('cap at active strength; death wins the 5-person tie, dead-only rows get no credit',()=>{
    const r=roster(active('e',1),active('c',1),active('a',1),active('d',1),active('b',1));
    const result=pursue(unit(5),r,100);
    expect(result).toEqual(pursue(unit(5),r,5));
    expect(result).toMatchObject({dead:2,wounded:2,captured:1,routed:0});
    expect(rosterTotals(result.roster)).toEqual({active:0,wounded:2,captured:1,routed:0});
    expect(result.affected).toHaveLength(3);
    expect(result.roster.cohorts.find(c=>c.status==='captured')!.id.endsWith(':c')).toBe(true);
  });

  test('zero loss still closes the window, preserving previous pools and totals',()=>{
    const old:Cohort={...active('old',4),status:'wounded',exitMorale:63};
    const prior:Cohort={...active('prior',2),status:'routed'};
    const r={...roster(old,active('a',9),prior),dead:7};
    const result=pursue({...unit(9),routed:2},r,0);
    expect(result).toMatchObject({dead:0,wounded:0,captured:0,routed:9,affected:[],unit:unitAfterExit(11)});
    expect(result.roster.dead).toBe(7);
    expect(rosterTotals(result.roster)).toEqual({active:0,wounded:4,captured:0,routed:11});
    expect(result.roster.cohorts).toContainEqual(old);
    expect(result.roster.cohorts).toContainEqual(prior);
  });

  test('only positive-loss batches contribute surviving IDs; existing children cannot be overwritten',()=>{
    const a=active('a',10),b=active('b',10);
    const first=pursue(unit(20),roster(a,b),1);
    const old={...first.roster.cohorts.find(c=>c.status==='wounded')!,exitMorale:42,battleCount:9};
    const result=pursue(unit(20),roster(b,old,a),1);
    expect(result).toEqual(pursue(unit(20),roster(a,old,b),1));
    expect(result.roster.cohorts).toContainEqual(old);
    const wound=result.roster.cohorts.find(c=>c.status==='wounded'&&c.id!==old.id)!;
    expect(wound).toMatchObject({troopCount:1,exitMorale:0,battleCount:2});
    expect(result.affected).toEqual([wound.id,'a'].sort(compare));
    expect(rosterTotals(result.roster)).toEqual({active:0,wounded:2,captured:0,routed:19});
  });

  test('reject a live fighting target, stale roster or invalid loss before transfer',()=>{
    const r=roster(active('a',10));
    expect(()=>pursue({...unit(10),morale:1},r,1)).toThrow('INVALID_PURSUIT_TARGET');
    expect(()=>pursue(unit(9),r,1)).toThrow('ROSTER_UNIT_SUM');
    for(const loss of [-1,1.5,NaN,Infinity])expect(()=>pursue(unit(10),r,loss)).toThrow('CASUALTY_ALLOCATION');
  });
});

function unitAfterExit(routed:number):Unit{return {...unit(0),routed};}
