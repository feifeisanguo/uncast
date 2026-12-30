import {beforeAll,describe,expect,test} from 'bun:test';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import type {Script,Intent} from '../protocol/model.ts';
import {createWorld,advance,advanceBy,project,restore,save,schedule} from '../engine/core/kernel.ts';
import {canonical} from '../engine/core/canonical.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest,simulate} from '../simulator/cli.ts';
import {readFileSync} from 'node:fs';
const scenario=(id='ford'):Script=>JSON.parse(readFileSync(`scenarios/${id}.json`,'utf8'));
let standard:CompiledRuleset,heavy:CompiledRuleset;
beforeAll(async()=>{[standard,heavy]=await Promise.all(['standard','heavy'].map(p=>loadRuleset('.',p,digest))) as [CompiledRuleset,CompiledRuleset];});
const run=(script:Script,n=39,rules=standard)=>advanceBy(createWorld(script,rules,digest),n,digest);
const ship:Intent={kind:'sendGrain',amount:12,fromCityId:'A',toCityId:'C',seatId:'commander',sequence:0,weekIndex:0,intentId:'send'};
describe('Genesis → W6 → C6',()=>{
  test('PACK-002: routing and accounting match the independent draft vectors',()=>{
    const s=run(scenario());expect(schedule).toHaveLength(39);expect(s.commits.map(x=>x.kind)).toEqual(['week','week','week','week','month']);
    const governed=s.commits.flatMap(x=>x.events).filter(e=>e.kind==='governed').map(e=>e.data as {cityId:string;efficiency:number;route:{cost:number}|null}).filter(e=>e.cityId==='C');
    expect(governed.map(e=>e.route?.cost??null)).toEqual([2,4,null,2]);expect(governed.map(e=>e.efficiency)).toEqual([733,637,250,671]);
    expect(s.state.units[0]).toMatchObject({troopCount:96,deserted:4,morale:46});
    expect(s.state.cities.find(a=>a.id==='C')).toMatchObject({cityMorale:68,alienation:24,grain:0});
    expect(s.state.balances).toEqual({food:420,gold:200,people:100});
    expect(s.commits.at(-1)!.weekRefs).toEqual(s.commits.slice(0,4).map(x=>x.hash));
    for(const [j,{hash,...body}] of s.commits.entries()){
      expect(body.prevHash).toBe(j?s.commits[j-1]!.hash:s.genesisHash);expect(digest(canonical(body))).toBe(hash);
    }
  });
  test('G36: empty is not hungry; provider swap changes actual results and cannot restore over old head',()=>{
    const data=scenario('reserve'),a=run(data),b=run(data,39,heavy);
    expect(a.state.units[0]).toMatchObject({troopCount:100,morale:64,deserted:0});
    expect(b.state.units[0]).toMatchObject({troopCount:96,morale:58,deserted:4});
    expect(a.commits[0]!.events.find(x=>x.kind==='fed')!.source).toBe('quartermaster');
    expect(b.commits[0]!.events.find(x=>x.kind==='fed')!.source).toBe('heavy-rations');
    expect(()=>restore(save(a,digest),heavy,digest)).toThrow('RULESET_MISMATCH');
  });
  test('G34: no battle needed for rout',()=>{const d=scenario();d.genesis.units[0]!.morale=18;expect(run(d).state.units[0]).toMatchObject({troopCount:0,routed:96,deserted:4,morale:0});});
  test('G35: same supply line splits do not change total cost or desertion',()=>{
    const d=scenario();d.genesis.units=Array.from({length:10},(_,i)=>({...d.genesis.units[0]!,id:'u'+i,troopCount:10}));const s=run(d);
    expect(s.state.units.reduce((n,u)=>n+u.deserted,0)).toBe(4);
    const feed=s.commits[0]!.events.find(e=>e.kind==='fed'&&(e.data as {cityId:string}).cityId==='C');expect(feed?.data).toMatchObject({need:3});
  });
  test('W0 input idempotency, invalid identity, WAL exhaustion and stock conflicts',()=>{
    const d=scenario();d.genesis.seats[0]!.weeklyActionLimit=1;
    d.intents=[ship,{...ship},{...ship,intentId:'second',sequence:1},{...ship,seatId:'observer'}];
    const s=run(d,12);expect(s.state.shipments.length).toBe(1);expect(s.state.cities[0]!.grain).toBe(108);
    const receipts=s.commits[0]!.events.filter(x=>x.kind==='rejected').map(x=>x.data);
    expect(receipts).toEqual([{id:'second',reason:'NO_WAL'},{id:'send',reason:'NOT_AUTHORIZED'}]);
    expect(project(s,'observer').remaining).toBe(2);
    d.genesis.seats[0]!.weeklyActionLimit=3;const u=run(d,12);expect(project(u,'commander').remaining).toBe(2);
    expect(u.commits[0]!.events.some(x=>x.kind==='rejected'&&(x.data as {reason:string}).reason==='INSUFFICIENT_GRAIN')).toBe(true);
    d.intents.push({...ship,amount:13});expect(()=>run(d)).toThrow('ID_CONFLICT');
  });
  test('A→B→C: delivery on week 3 even if the travelled first edge later closes',()=>{
    const d=scenario('relief');d.facts.push({kind:'road',roadId:'AB',open:false,weekIndex:0});
    const s=run(d);expect(s.commits[2]!.events.filter(e=>e.kind==='delivered')).toHaveLength(1);
    expect(s.state.units[0]!.morale).toBe(58);expect(s.state.cities[2]!.grain).toBe(6);expect(s.state.balances.food).toBe(414);
    d.facts.push({kind:'road',roadId:'BC',open:false,weekIndex:0});const stuck=run(d);expect(stuck.state.shipments[0]).toMatchObject({nodeId:'B',dueWeekIndex:null,amount:12});expect(stuck.state.balances.food).toBe(420);
  });
  test('canonical input permutation, replay from every stage, no publish before seal',()=>{
    const d=scenario('relief');d.intents.push({kind:'hold',unitId:'garrison',intentId:'wait',weekIndex:0,sequence:4,seatId:'commander'});
    const ref=run(d);d.facts.reverse();d.intents.reverse();d.genesis.cities.reverse();d.genesis.seats.reverse();d.genesis.roads.reverse();
    let s=createWorld(d,standard,digest);const genesis=s.state;
    for(let i=0;i<39;i++){
      if(i<12)expect(s.state).toBe(genesis);
      const loaded=restore(JSON.parse(canonical(save(s,digest))),standard,digest);
      expect(advanceBy(loaded,39-i,digest).commits).toEqual(ref.commits);s=advance(s,digest);
    }
    expect(s.commits).toEqual(ref.commits);expect(Object.isFrozen(s.state.units[0])).toBe(true);
  });
  test('W6 and C6 failures leave last good head unchanged, retry deterministic',()=>{
    for(const i of [32,38]){
      const s=run(scenario(),i),before=canonical(s.state);expect(s.commits.length).toBe(i===32?3:4);
      expect(()=>advance(s,()=>{throw Error('INJECTED_FAILURE');})).toThrow('INJECTED_FAILURE');
      expect(canonical(s.state)).toBe(before);expect(advance(s,digest).commits).toEqual(run(scenario(),i+1).commits);
    }
  });
  test('untrusted save modifications to data, inputs and history are rejected',()=>{
    const s=run(scenario(),12);const clone=()=>structuredClone(save(s,digest));
    const tampered=clone();tampered.state.cities[0]!.grain++;expect(()=>restore(tampered,standard,digest)).toThrow('ARCHIVE_MISMATCH');
    const other=clone();other.script.facts.pop();expect(()=>restore(other,standard,digest)).toThrow('INPUT_MISMATCH');
    const missing=clone();missing.commits[0]!.events.pop();expect(()=>restore(missing,standard,digest)).toThrow('ARCHIVE_MISMATCH');
  });
  test('observer projection independent of other faction private stocks',async()=>{
    const d=scenario();const a=project(run(d),'observer');d.genesis.cities[0]!.grain++;const b=project(run(d),'observer');
    expect(a).toEqual(b);expect(a.units).toHaveLength(0);expect(a.cities.map(x=>x.id)).toEqual(['E']);
    expect(()=>project(run(d),'missing')).toThrow('NOT_AUTHORIZED');
    await expect(simulate(['--seat','observer','--trace'])).rejects.toThrow('CONFLICTING_OPTIONS');
  });
  test('UTF8 sorting and non-data errors',()=>{
    expect(canonical({'2':1,'10':0,'汉':2})).toBe('{"10":0,"2":1,"汉":2}');
    for(const bad of [1n,Number.NaN,-0,0.3,undefined,new Date(),new Map(),Array(2)])expect(()=>canonical(bad)).toThrow();
  });
});
