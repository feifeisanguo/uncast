import {beforeAll, describe, expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {Script, Intent} from '../protocol/model.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {advance,advanceBy,createWorld,project,restore,save,type Session} from '../engine/core/kernel.ts';
import {canonical} from '../engine/core/canonical.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';
let rules:CompiledRuleset;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);});
const load=(name='campaign'):Script=>JSON.parse(readFileSync(`scenarios/${name}.json`,'utf8'));
const run=(data:Script,n=39)=>advanceBy(createWorld(data,rules,digest),n,digest);
const logs=(s:Session,kind:string)=>s.commits.flatMap(c=>c.events).filter(e=>e.kind===kind);
const roundTrip=(s:Session)=>restore(JSON.parse(canonical(save(s,digest))),rules,digest);
function order(kind:'recover'|'rest'|'hold',weekIndex=0,sequence=0):Extract<Intent,{unitId:string}>{
  return {kind,unitId:'garrison',seatId:'commander',intentId:`${kind}.${weekIndex}.${sequence}`,weekIndex,sequence};
}
function wounded(){
  const d=load();d.intents=[order('recover')];
  const u=d.genesis.units[0]!;u.troopCount=1;u.morale=10;
  d.rosters![0]!.cohorts=[{id:'line',status:'active',training:50,battleCount:1,troopCount:1},
    {id:'a',status:'wounded',training:50,battleCount:1,troopCount:1,exitMorale:11},
    {id:'b',status:'wounded',training:50,battleCount:1,troopCount:1,exitMorale:12}];
  return d;
}

describe('d4.3: persistent battle in weekly and monthly transactions',()=>{
  test('BTL-010: carry and delayed credit cross C6; no action or transfer before commit',()=>{
    const d=load(),s=run(d);const e=s.state.encounters[0]!;
    // 100/100 → 91/88 → 83/77 → 77/67 → 71/58. Attacks total 42.12, replies 29.
    expect(s.state.units.map(u=>u.troopCount)).toEqual([71,58]);
    expect(e.round).toBe(4);expect(e.attackCarry).toEqual({numerator:'3',denominator:'25'});
    expect(e.replyCarry).toEqual({numerator:'0',denominator:'1'});
    expect(logs(s,'accepted')).toHaveLength(1);expect(logs(s,'battleRound')).toHaveLength(4);
    expect(s.state.rosters.flatMap(r=>r.cohorts).every(c=>c.battleCount===0)).toBe(true);
    expect(canonical(project(s,'observer'))).not.toContain('pendingBatchIds');
    expect(canonical(project(s,'observer'))).not.toContain('garrison');
    const reload=roundTrip(s),end=advanceBy(reload,3*39,digest);
    expect(end.commits).toEqual(run(d,4*39).commits);
    expect(logs(end,'battleEnded')).toHaveLength(1);expect(end.state.encounters).toHaveLength(0);
    expect(end.state.rosters.flatMap(r=>r.cohorts).every(c=>c.battleCount===1)).toBe(true);
    expect(end.state.balances.people).toBe(200);
    const broken=structuredClone(save(s,digest));broken.state.encounters[0]!.attackCarry.numerator='5';
    expect(()=>restore(broken,rules,digest)).toThrow('ARCHIVE_MISMATCH');
    expect(()=>restore({...broken,version:'d4.2'},rules,digest)).toThrow('RULESET_MISMATCH');
  });
  test('ongoing attacks lock units, participants cannot double spend or start care',()=>{
    const d=load();d.intents.push({...d.intents[0]!,weekIndex:1,intentId:'repeat'},order('recover',1,2),order('hold',1,3));
    const s=run(d,19);expect(logs(s,'rejected')).toHaveLength(3);expect(project(s,'commander').remaining).toBe(3);
    expect(s.state.encounters[0]!.round).toBe(2);expect(s.state.careOrders).toHaveLength(0);
  });
  test('30-round ceiling, no free 31st, and unhurt units get no experience',()=>{
    const d=load();for(const r of d.rosters!){r.troopType='spear';r.cohorts[0]!.troopCount=1;}
    d.genesis.units.forEach(u=>{u.troopCount=1;});
    // 1‰ base, i.e. 30/1000 < 1/2; recompile a test-only content variant, no runtime mutation.
    const packs=rules.orderedPlugins.map(id=>{
      const dir='plugins/'+id+'/';const manifest=JSON.parse(readFileSync(dir+'manifest.json','utf8'));
      const files:Record<string,unknown>={};
      for(const x of Object.values(manifest.modules) as {entry:string}[])files[x.entry]=JSON.parse(readFileSync(dir+x.entry,'utf8'));
      if(id==='skirmish')(files['coefficients.json'] as {baseDamagePermille:number}).baseDamagePermille=1;
      return {manifest,files};
    });
    const variant=compileRuleset(packs,{id:'test',plugins:[...rules.orderedPlugins],bindings:{...rules.bindings}},digest);
    const s=advanceBy(createWorld(d,variant,digest),39*8,digest);
    expect(logs(s,'battleRound')).toHaveLength(30);expect(logs(s,'battleEnded')[0]!.data).toMatchObject({round:30,result:'stalemate'});
    expect(s.state.encounters).toEqual([]);expect(s.state.rosters.map(r=>r.cohorts[0]!.battleCount)).toEqual([0,0]);
  });
  test('W5 rout closes a sustained engagement only in W6; failed seal preserves previous head',()=>{
    const d=load();d.genesis.units[0]!.morale=6;d.genesis.cities[2]!.grain=0;
    const s=run(d,11);expect(s.state.units[0]!.troopCount).toBe(100);expect(s.commits).toHaveLength(0);
    expect(()=>advance(s,()=>{throw Error('FAIL_SEAL');})).toThrow('FAIL_SEAL');
    const closed=advance(roundTrip(s),digest);expect(closed.commits).toEqual(run(d,12).commits);
    expect(closed.state.units[0]!.routed).toBe(91);expect(closed.state.encounters).toHaveLength(0);
    expect(closed.state.rosters[0]!.cohorts.find(c=>c.status==='routed')!.battleCount).toBe(1);
    expect(logs(closed,'battleEnded')[0]!.data).toMatchObject({result:'defender',round:1});
  });
});
import {compileRuleset} from '../engine/plugin-host/compiler.ts';

describe('d4.3: W0 recovery, W2 shared rations, W5 rest',()=>{
  test('six and eight wounded heal after two eligible weeks; no same-week activation or duplicated cost',()=>{
    const d=load('field-care');d.intents.push({...d.intents[1]!});
    const before=run(d,26);expect(before.state.careOrders.map(o=>o.progress)).toEqual([2,2]);
    expect(before.state.units.map(u=>u.troopCount)).toEqual([91,88]);
    const s=advanceBy(roundTrip(before),13,digest);expect(s.commits).toEqual(run(d).commits);
    expect(s.state.units.map(u=>[u.troopCount,u.morale])).toEqual([[97,57],[96,70]]);
    expect(s.state.cities.filter(c=>['C','E'].includes(c.id)).map(c=>[c.gold,c.grain])).toEqual([[97,188],[184,188]]);
    expect(s.state.balances.people).toBe(200);expect(s.state.balances.gold).toBe(481);
    expect(logs(s,'rejoined')).toHaveLength(2);expect(logs(s,'rested')).toHaveLength(1);
    expect(s.state.careOrders).toEqual([]);expect(s.state.rosters.flatMap(r=>r.cohorts).every(c=>c.status==='active'&&c.battleCount===1)).toBe(true);
  });
  test('multiple returns floor only once; input order and unrelated billing cannot change result',()=>{
    const d=wounded();const s=run(d);expect(s.state.units[0]).toMatchObject({morale:11,troopCount:3});
    expect(s.state.cities[2]!.gold).toBe(196);expect(s.state.cities[2]!.grain).toBe(196);
    d.rosters![0]!.cohorts.reverse();expect(run(d).commits).toEqual(s.commits);
  });
  test('siege pauses care without losing progress, deferred gold never causes free returns',()=>{
    const d=wounded();d.genesis.cities[2]!.gold=0;d.facts.push({weekIndex:1,kind:'siege',cityId:'C',encirclement:60});
    expect(run(d,19).state.careOrders.map(o=>o.progress)).toEqual([1,1]);
    const s=run(d);expect(s.state.careOrders.map(o=>o.progress)).toEqual([2,2]);expect(logs(s,'rejoined')).toHaveLength(0);
    expect(s.state.units[0]!.troopCount).toBe(1);
    d.genesis.cities[2]!.gold=4;expect(run(d).state.units[0]!.troopCount).toBe(3);
  });
  test('W0 only charges eligible units and duplicate orders do not spend twice',()=>{
    const d=wounded();d.intents.push(order('recover',0,1),{...order('rest',0,2),seatId:'observer'});
    const s=run(d,12);expect(logs(s,'rejected')).toHaveLength(2);expect(project(s,'commander').remaining).toBe(2);
    expect(project(s,'observer').remaining).toBe(3);
    const noCare={...rules,hooks:{...rules.hooks}};delete noCare.hooks['W5.care'];
    expect(()=>createWorld(d,noCare,digest)).toThrow('MISSING_HOOK:W5.care');
  });
  test('supply-limited recovery spans C6; routed soldiers return before W2, exactly once',()=>{
    const d=load();d.genesis.units[0]!.morale=6;d.genesis.cities[2]!.grain=0;
    d.intents=[order('recover',1),{kind:'sendGrain',fromCityId:'A',toCityId:'C',amount:18,seatId:'commander',intentId:'relieve',weekIndex:1,sequence:1}];
    // Week 0 rout. W1(1) dispatch, W1(3) delivery. Weeks 3+4 count, then W0(5) settles.
    const m=run(d);expect(m.state.careOrders[0]!.progress).toBe(1);
    expect(m.state.units[0]!).toMatchObject({troopCount:0,routed:100});
    const s=advanceBy(roundTrip(m),19,digest);
    expect(s.state.units[0]!).toMatchObject({troopCount:100,routed:0,morale:10});
    expect(s.state.cities[2]!).toMatchObject({gold:100,grain:9});
    expect(s.state.careOrders).toEqual([]);expect(s.state.balances.people).toBe(200);
    expect(logs(s,'rejoined')).toHaveLength(1);expect(s.commits).toEqual(run(d,58).commits);
  });
  test('a halted casualty order is not the source of phantom garrison hunger',()=>{
    const d=wounded();d.genesis.units[0]!.troopCount=0;d.genesis.cities[2]!.grain=0;
    d.rosters![0]!.cohorts.shift();const s=run(d,12);
    expect(s.state.cities[2]!.shortage).toBe(false);expect(s.state.careOrders.map(o=>o.progress)).toEqual([0,0]);
  });
  test('reserved rest cancels on shortfall and cannot oversubscribe one city treasury',()=>{
    const d=wounded();const a=d.genesis.units[0]!;d.genesis.units.push({...a,id:'unit2'});d.genesis.cities[2]!.gold=1;
    d.genesis.cities[2]!.grain=0;d.intents=[order('rest'),{...order('rest',0,1),unitId:'unit2'}];
    const s=run(d,12);expect(logs(s,'rejected')).toHaveLength(1);expect(logs(s,'restReleased')).toHaveLength(1);
    expect(s.state.cities[2]!.gold).toBe(1);expect(s.state.units.find(u=>u.id===a.id)!.morale).toBe(4);
  });
});
