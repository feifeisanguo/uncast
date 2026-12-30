import {expect,test} from 'bun:test';
import {createHash} from 'node:crypto';
import type {PluginPack,RollPointDecl} from '../protocol/plugin.ts';
import {canonical} from '../engine/core/canonical.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import {observations} from '../engine/plugin-host/rolls.ts';
import {initialPluginState,updatePluginState} from '../engine/plugin-host/counters.ts';
import {loadRuleset} from '../simulator/loader.ts';

const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const noDraw=():never=>{throw Error('unexpected draw');};
function point(owner:string,id:string):RollPointDecl {
  return {owner,id,version:'1.0.0',phase:'W5',domain:'strategy',event:'weatherObserved',visibility:'private',
    zeroPolicy:'calendar',lowPolicy:'calendar',fullPolicy:'digestUniform',range:[0,3],calendar:Array.from({length:48},(_,i)=>i%4)};
}
function pack(owner='watch',ids=['weekly']):PluginPack {
  return {manifest:{id:owner,version:'1.0.0',protocolVersion:1,description:'Observe weather.',state:{tier:'L1'},
    modules:{rolls:{entry:'points.json'}},capabilities:{read:['calendar'],propose:['observeWeather']}},
    files:{'points.json':ids.map(id=>point(owner,id))}};
}
function compile(...packs:PluginPack[]) {
  return compileRuleset(packs,{id:'trial',plugins:packs.map(p=>p.manifest.id),bindings:{}},digest);
}

test('PLUGIN-001: weather adds only the private point to standard; other presets have no draws',async()=>{
  const base=await loadRuleset('.','standard',digest),rules=await loadRuleset('.','weather',digest);
  for(const name of ['standard','chronicled','heavy']) {
    const old=await loadRuleset('.',name,digest);
    expect(old.rolls).toEqual([]);
    for(const profile of ['zero','low','full'] as const)expect(observations(old,'seed',profile,0,noDraw)).toEqual([]);
  }
  expect(rules.orderedPlugins.filter(id=>id!=='weather-watch')).toEqual([...base.orderedPlugins]);
  expect(rules.bindings).toEqual(base.bindings);
  expect(rules.coefficients).toEqual(base.coefficients);
  expect(rules.hooks).toEqual(base.hooks);
  expect(initialPluginState(rules)).toEqual({});
  expect(rules.lock).toMatchObject({hostVersion:'1.10.0',rolls:rules.rolls});
  expect(rules.rolls).toHaveLength(1);
  expect(rules.rolls[0]).toMatchObject({id:'weather.weekly',owner:'weather-watch',version:'1.0.0',range:[0,3]});
  const schema=await Bun.file('protocol/schema/plugin.schema.json').json();
  expect(schema.properties.modules.properties.rolls.required).toEqual(['entry']);
  expect(schema.$defs.rolls.items.required.sort()).toEqual(Object.keys(point('watch','weekly')).sort());
  expect(schema.$defs.rolls.items.properties.range.const).toEqual([0,3]);
  expect(schema.$defs.rolls.items.additionalProperties).toBe(false);
  for(const [weekIndex,value,weather] of [[0,0,'clear'],[1,1,'cloudy'],[2,2,'rain'],[47,3,'snow'],[48,0,'clear']] as const) {
    const key={phase:'W5',event:'weatherObserved',weekIndex,targetId:'world',rollPointId:'weather.weekly',rollIndex:0};
    const zero=observations(rules,'a','zero',weekIndex,noDraw);
    expect(observations(rules,'b','low',weekIndex,noDraw)).toEqual(zero);
    expect(zero[0]).toMatchObject({source:'weather-watch',data:{...key,dedupKey:canonical(key),policy:'calendar',value,weather}});
  }
});

test('RNG-001: stable global order, point-local draws, immutable lock and deterministic retry',()=>{
  const a=pack('first',['z','B']),b=pack('second',['A']);
  const rules=compile(a,b),raw=a.files['points.json'] as RollPointDecl[];
  expect(rules.manifestHash).toBe(digest(canonical(rules.lock)));
  expect(Object.isFrozen(rules.rolls[0]!.calendar)).toBe(true);
  raw.reverse();
  expect(compile(b,a)).toEqual(rules);
  const calls:string[]=[];
  const result=observations(rules,'seed','full',48,s=>{calls.push(s);return digest(s);});
  expect(calls.map(s=>JSON.parse(s).key.rollPointId)).toEqual(['A','B','z']);
  expect(JSON.parse(calls[0]!)).toMatchObject({seed:'seed',year:2,month:1,weekOfMonth:1,battleId:null,unitId:null,
    point:{owner:'second',ownerVersion:'1.0.0',version:'1.0.0'},key:{rollIndex:0,weekIndex:48}});
  expect(result.map(e=>e.source)).toEqual(['second','first','first']);
  expect(new Set(result.map(e=>(e.data as {dedupKey:string}).dedupKey)).size).toBe(3);
  expect(observations(rules,'seed','full',48,digest)).toEqual(result);
  expect(observations(compile(a),'seed','full',48,digest)).toEqual(result.slice(1));
  expect(canonical(result)).not.toContain('seed');
  const inputs:string[]=[];
  for(const [seed,week] of [['other',48],['seed',49]] as const)observations(rules,seed,'full',week,s=>{inputs.push(s);return digest(s);});
  expect(new Set([...inputs,...calls]).size).toBe(9);
  raw[0]!.version='1.0.1';
  expect(compile(a,b).manifestHash).not.toBe(rules.manifestHash);
  expect(rules.rolls[1]!.version).toBe('1.0.0');
  expect(observations(rules,'seed','full',48,digest)).toEqual(result);
});

test('RNG-001: exact four full buckets and invalid inputs fail without fallback',()=>{
  const rules=compile(pack());
  for(const [value,prefixes] of ['03','47','8b','cf'].entries())for(const prefix of prefixes) {
    expect(observations(rules,'s','full',0,()=>prefix.repeat(64))[0]).toMatchObject({data:{value,policy:'digestUniform'}});
  }
  for(const hash of ['','a'.repeat(63),'A'.repeat(64),'x'.repeat(64)]) {
    expect(()=>observations(rules,'s','full',0,()=>hash)).toThrow('INVALID_DIGEST');
  }
  for(const week of [-1,-0,NaN,1.5,Number.MAX_SAFE_INTEGER+1])expect(()=>observations(rules,'s','full',week,noDraw)).toThrow('INVALID_WEEK');
  expect(()=>observations(rules,'s','other' as 'full',0,noDraw)).toThrow('INVALID_PROFILE');
});

test('PLUGIN-001: reject duplicate IDs, missing policies, foreign owners, slots and malformed data',()=>{
  expect(()=>compile(pack('a'),pack('b'))).toThrow('ROLL_CONFLICT');
  expect(()=>compile(pack('a',['x','x']))).toThrow('ROLL_CONFLICT');
  const p=pack(),decl=point('watch','weekly');
  const reject=(raw:unknown)=>expect(()=>compile({...p,files:{'points.json':raw}})).toThrow();
  for(const k of Object.keys(decl))reject([Object.fromEntries(Object.entries(decl).filter(([name])=>name!==k))]);
  for(const patch of [{id:'../x'},{version:'*'},{owner:'other'},{domain:'battle'},{phase:'W4'},{event:'fed'},
    {visibility:'public'},{range:[-0,3]},{range:[0,4]},{range:[3,0]},{calendar:[]},{calendar:Array(48).fill(4)},
    {calendar:Array(48).fill(0.1)},{lowPolicy:'digestUniform'},{zeroPolicy:'random'},{fullPolicy:'calendar'},
    {op:'battle_resolve'},{write:'unit.food'},{hook:'W5.attrition'},{rollIndex:1}])reject([{...decl,...patch}]);
  let invoked=false;
  for(const raw of [[],{},[null],[{...decl,get calendar(){invoked=true;return decl.calendar;}}]])reject(raw);
  expect(invoked).toBe(false);
});

test('PLUGIN-001: exact tier and capability union, counters retain exclusive local state',()=>{
  for(const patch of [{state:{tier:'L0'}},{state:{tier:'L2',version:1,ownedFields:['rain']}},
    {state:{tier:'L1',ownedFields:['grain']}},{modules:{rolls:{entry:'../x.json'}}},
    {modules:{rolls:{entry:'points.json',runtime:'javascript'}}},{capabilities:{read:[],propose:['observeWeather']}},
    {capabilities:{read:['calendar'],propose:['observeWeather','feed']}}]) {
    const bad=pack();Object.assign(bad.manifest,patch);expect(()=>compile(bad)).toThrow();
  }
  const missing=pack();delete missing.manifest.state;expect(()=>compile(missing)).toThrow('ROLL_STATE_REQUIRED');
  const p=pack();delete p.manifest.capabilities;expect(()=>compile(p)).toThrow('CAPABILITY');
  p.manifest.modules.counters={entry:'counts.json'};
  p.files['counts.json']=[{field:'fed',phase:'W6',event:'fed'}];
  p.manifest.capabilities={read:['events','calendar'],propose:['count','observeWeather']};
  expect(()=>compile(p)).toThrow('UNSUPPORTED_STATE');
  p.manifest.state={tier:'L2',version:1,ownedFields:['fed']};
  const rules=compile(p);
  expect(observations(rules,'s','low',0,noDraw)).toHaveLength(1);
  expect(updatePluginState(rules,initialPluginState(rules),'W6',[{kind:'weatherObserved'},{kind:'fed'}])).toEqual({watch:{fed:1}});
});
