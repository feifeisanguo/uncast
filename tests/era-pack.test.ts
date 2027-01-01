import {expect,test} from 'bun:test';
import {canonical} from '../engine/core/canonical.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import {recompile} from '../engine/plugin-host/era.ts';
import type {EraData} from '../protocol/era.ts';
import type {PluginPack,Preset} from '../protocol/plugin.ts';
import schema from '../protocol/schema/plugin.schema.json';
import historical from '../presets/historical.json';
import yellow from '../presets/yellow.json';
import {loadRuleset} from '../simulator/loader.ts';

const digest=(text:string)=>Bun.SHA256.hash(text,'hex');
const rules=await loadRuleset('.','historical',digest);
const era=rules.era!;
const source=rules.packs.find(p=>p.manifest.modules.era)!;
const scenario=rules.packs.find(p=>p.manifest.modules.scenario)!;
const register=rules.packs.find(p=>p.manifest.modules.register)!;
function pack(data:unknown):PluginPack {
  return {manifest:structuredClone(source.manifest),files:{'era.json':data}};
}
function compile(p:PluginPack,preset:Preset=historical) {
  return compileRuleset([p,...rules.packs.filter(item=>item!==source)],preset,digest);
}

test('PLUGIN-001: opt-in lock is exactly the yellow lock plus binding, adapter and normalized content',async()=>{
  expect(historical).toEqual({id:'historical',plugins:[...yellow.plugins,'han-era'],
    bindings:{...yellow.bindings,'content.era':'han-era'}});
  const base=await loadRuleset('.','yellow',digest);
  expect(base.manifestHash).toBe('3bfdd88bd7c0387c8d771369351b946971f769d1d9b0537129ed8f7f29f5e602');
  expect(base).not.toHaveProperty('era');
  expect(base.lock).not.toHaveProperty('eraAdapter');
  expect(compileRuleset(rules.packs,yellow,digest)).toEqual(base);
  const old=base.lock as {plugins:unknown[]};
  const expected={...old,bindings:historical.bindings,eraAdapter:'2.0.0',plugins:[...old.plugins,{
    id:'han-era',version:'1.0.0',manifestHash:'83a30b56c1795a26948b9a8f088edcd1d0e2f1a868b7b7ee6a2d8dc34555febe',
    contentHash:'75bca0d0df3ea0a78e2995c42c95cc2b376f3df5b6367b496c88dbf6ad1c05c5',
  }]};
  expect(rules.lock).toEqual(expected);
  expect(digest(canonical({...expected,eraAdapter:'1.0.0'}))).toBe('e94206ce3ef473cebcb17758dc6cb4124aec4de1178e04441824c62741a1277f');
  expect(digest(canonical(expected))).toBe('6477c9c97caa51072577a7c42d1a67181ce978e83a9df6bb21a5aed0b5924fdd');
  expect(rules.manifestHash).toBe(digest(canonical(expected)));
  expect(schema.properties.modules.properties.era.required).toEqual(['entry']);
  expect(schema.$defs.preset.properties.bindings.dependentRequired['content.era']).toEqual(['content.scenario','content.register']);
  expect(schema.$defs.era.properties.months.const).toBe(360);
  expect(schema.$defs.eraNode.required.toSorted()).toEqual(Object.keys(era.nodes[0]!).sort());
  expect(schema.$defs.eraGear.required.toSorted()).toEqual(Object.keys(era.gear[0]!).sort());
});

test('ECO-014/PACK-001: six complete chains and all nine geographic unlocks',()=>{
  expect(era.months).toBe(360);
  expect(era.nodes).toHaveLength(18);
  for(const [chain,prefix,top] of [
    ['造船','boat','楼船'],['山战','hill','无当飞军'],['骑射','horse','幽州突骑'],
    ['强弩','bow','元戎弩兵'],['抢渡','ford','先登死士'],['重甲','armor','陷阵营'],
  ] as const) {
    const nodes=era.nodes.filter(n=>n.chain===chain);
    expect(nodes.map(n=>[n.id,n.requires,n.cost,n.rate])).toEqual([
      [prefix+'1',null,100,25],[prefix+'2',prefix+'1',150,25],[prefix+'3',prefix+'2',200,25],
    ]);
    expect(era.gear.find(g=>g.name===top)?.node).toBe(prefix+'3');
  }
  expect(era.gear.filter(g=>g.kind==='special')).toHaveLength(6);
  expect(era.gear.filter(g=>g.kind==='fleet').map(g=>g.name)).toEqual(['蒙冲','走舸','楼船']);
  const {cities,roads,roadKinds}=rules.scenario!;
  for(const gear of era.gear)for(const city of gear.cities){
    expect(cities.some(c=>c.id===city)).toBeTrue();
    expect(roadKinds!.some(([a,b,k])=>k===gear.terrain && (a===city||b===city) &&
      roads.some(([x,y])=>x===a&&y===b))).toBeTrue();
  }
  for(const [terrain,name,node,gold,sites] of [
    ['water','走舸','boat1',180,['濮阳','小沛','谯']],['pass','山卒','hill1',160,['巨鹿','邺','许昌','宛']],
  ] as const){
    const gear=era.gear.find(g=>g.name===name)!;
    expect(gear).toMatchObject({terrain,node,gold,training:4});
    const eligible=cities.filter(c=>c.ownerId==='f609' && gear.cities.includes(c.id) && c.trial.gold>=gold);
    expect(eligible.map(c=>c.name)).toEqual([...sites]);
  }
});

test('SAVE-001: permutations, detached inputs, replay and tampered derived or source data',()=>{
  const input=structuredClone(era);
  input.nodes.reverse();input.gear.reverse();
  for(const g of input.gear)g.cities.reverse();
  const before=canonical(input);
  const reversed=rules.packs.map(p=>p===source?pack(input):p).reverse();
  expect(compileRuleset(reversed,{...historical,plugins:historical.plugins.toReversed()},digest)).toEqual(rules);
  expect(canonical(input)).toBe(before);
  expect(Object.isFrozen(era.nodes[0])).toBeTrue();
  expect(Object.isFrozen(era.gear[0]!.cities)).toBeTrue();
  expect(recompile(rules,digest)).toEqual(rules);
  input.gear.reverse();input.nodes.reverse();
  for(const g of input.gear)g.cities.reverse();
  input.gear[0]!.gold++;
  const changed=compile(pack(input));
  expect(changed.manifestHash).not.toBe(rules.manifestHash);
  expect(()=>recompile({...rules,era:input},digest)).toThrow('RULESET_MISMATCH');
  expect(()=>recompile({...rules,packs:changed.packs},digest)).toThrow('RULESET_MISMATCH');
  const other=pack(input);
  other.manifest.id='alternative';
  expect(compile(other,{...historical,plugins:[...yellow.plugins,'alternative'],
    bindings:{...yellow.bindings,'content.era':'alternative'}}).era).toEqual(input);
});

test('PLUGIN-001: reject missing or fake offers, multiple providers and undeclared privileges',()=>{
  for(const key of ['content.era','content.scenario','content.register']){
    const bindings:Preset['bindings']={...historical.bindings};
    delete bindings[key];
    expect(()=>compile(source,{...historical,bindings})).toThrow('MISSING_BINDING: '+key);
  }
  const other=pack(era);
  other.manifest.id='second';
  expect(()=>compileRuleset([...rules.packs,other],{...historical,plugins:[...historical.plugins,'second']},digest)).toThrow('DUPLICATE_ERA');
  expect(()=>compile({...source,files:{}})).toThrow('MISSING_FILE');
  for(const patch of [
    {state:{tier:'L1'}},{provides:{}},{provides:{'content.era':'1.0.1'}},{dependencies:{}},
    {dependencies:{contracts:{'content.register':'1.0.0','content.scenario':'2.0.0'}}},
    {modules:{content:{entry:'era.json'}}},{modules:{...source.manifest.modules,rules:{entry:'rules.json',runtime:'declarative'}}},
    {modules:{era:{entry:'../era.json'}}},{modules:{era:{entry:'era.json',runtime:'javascript'}}},
    {capabilities:{read:['city'],propose:[]}},
  ]){
    const p=pack(era);
    Object.assign(p.manifest,patch);
    expect(()=>compile(p)).toThrow();
  }
});

test('ECO-014: refuse malformed chains, duplicate IDs, bad costs and inaccessible top tiers',()=>{
  function reject(change:(data:EraData)=>void){
    const data=structuredClone(era);
    change(data);
    expect(()=>compile(pack(data))).toThrow();
  }
  reject(data=>{data.months=359;});
  reject(data=>{data.nodes.pop();});
  reject(data=>{data.gear.find(g=>g.node==='boat3')!.node='boat2';});
  reject(data=>{data.gear.find(g=>g.kind==='fleet')!.kind='special';});
  for(const patch of [{id:'山路'},{id:'boat1'},{chain:'hill'},{chain:'新链'},{name:' X'},
    {requires:null},{requires:'hill1'},{requires:'boat2'},{requires:'boat3'},{requires:'missing'},
    {cost:100},{cost:151},{rate:24},{progress:100}]){
    reject(data=>{Object.assign(data.nodes.find(n=>n.id==='boat2')!,patch);});
  }
  for(const patch of [{id:'boat1'},{id:'mengchong'},{id:'1'},{name:'ship'},{node:'missing'},
    {kind:'ship'},{terrain:'lake'},{terrain:'pass',cities:['c6']},{cities:[]},{cities:['c17','c17']},
    {cities:[17]},{gold:0},{gold:1.5},{gold:2**53},{training:0},{training:1.5},{training:16},{grant:true}]){
    reject(data=>{Object.assign(data.gear.find(g=>g.id==='skiff')!,patch);});
  }
});

test('PACK-001: each original city must be a matching endpoint; context is validated only when selected',()=>{
  for(const city of ['c6','c999','c017']){
    const data=structuredClone(era);
    data.gear.find(g=>g.id==='skiff')!.cities=['c17',city];
    expect(()=>compile(pack(data))).toThrow('INVALID_ERA_ENDPOINT: skiff.'+city);
  }
  const {roadKinds,...noKinds}=rules.scenario!;
  const changed=rules.packs.map(p=>p===scenario?{...p,files:{'scenario.json':noKinds}}:p);
  expect(()=>compileRuleset(changed,historical,digest)).toThrow('MISSING_ERA_CONTEXT');
  expect(compileRuleset(changed,yellow,digest)).not.toHaveProperty('era');
  const people=rules.register!.filter(p=>p.id!==609);
  const partial=rules.packs.map(p=>p===register?{...p,files:{'register.json':people}}:p);
  expect(()=>compileRuleset(partial,historical,digest)).toThrow('ERA_REGISTER_MISMATCH');
  expect(recompile(rules,digest).era).toEqual(era);
});
