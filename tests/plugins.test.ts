import {expect,test} from 'bun:test';
import {createHash} from 'node:crypto';
import type {PluginPack,Preset} from '../protocol/plugin.ts';
import {canonical} from '../engine/core/canonical.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import {loadRuleset,parsePluginJson} from '../simulator/loader.ts';

const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
const v='1.0.0';
function data(id:string,values:unknown={yieldRate:8}):PluginPack {
  return {
    manifest:{id,version:v,protocolVersion:1,description:'Test content coefficients.',modules:{content:{entry:'data/config.json'}}},
    files:{'data/config.json':values},
  };
}
function rules(id:string):PluginPack {
  return {
    manifest:{id,version:v,protocolVersion:1,description:'Test ration rules.',state:{tier:'L0'},
      modules:{rules:{entry:'rules.json',runtime:'declarative'}},
      capabilities:{read:['unit'],propose:['feed']}},
    files:{'rules.json':[{hook:'W2.ration',op:'ration'}]},
  };
}
function compile(packs:PluginPack[],bindings:Preset['bindings']={},plugins=packs.map(p=>p.manifest.id)) {
  return compileRuleset(packs,{id:'trial',plugins,bindings},digest);
}

test('PLUGIN-001: selected graph, ASCII ready queue, deterministic lock and no caller mutation',()=>{
  const source=data('B'),consumer=rules('A'),other=data('a',{hungerLoss:6});
  source.manifest.provides={'config.v1':v};
  consumer.manifest.dependencies={requires:{B:v},contracts:{'config.v1':v},optional:{unused:v}};
  const bindings={'config.v1':'B'},packs=[consumer,other,source];
  const result=compile(packs,bindings);
  expect(result.orderedPlugins).toEqual(['B','A','a']);
  expect(result.hooks).toEqual({'W2.ration':'A'});
  expect(result.coefficients).toEqual({yieldRate:8,hungerLoss:6});
  expect(result).toEqual(compile([...packs].reverse(),bindings));
  expect(result).toEqual(compile([...packs,data('unused')],bindings,['a','A','B']));
  expect(result.manifestHash).toBe(digest(canonical(result.lock)));
  const lock=result.lock as {hostVersion:string;bindings:Preset['bindings'];plugins:{id:string;version:string;contentHash:string}[]};
  expect(lock.hostVersion).toBe('1.10.0');
  expect(lock.bindings).toEqual(bindings);
  expect(lock.plugins[0]?.id).toBe('B');
  expect(lock.plugins[0]?.version).toBe(v);
  expect(lock.plugins[0]?.contentHash).toBe(digest(canonical(source.files)));
  for(const item of [result,result.lock,lock.plugins,lock.plugins[0],result.orderedPlugins,result.bindings,result.hooks,result.coefficients]) {
    expect(Object.isFrozen(item),Object.keys(item??{}).join(',')).toBe(true);
  }
  source.files['data/config.json']={yieldRate:9};
  expect(compile(packs,bindings).manifestHash).not.toBe(result.manifestHash);
  bindings['config.v1']='other';
  expect(result.bindings['config.v1']).toBe('B');
  expect(result.coefficients.yieldRate).toBe(8);
});

test('PLUGIN-001: Schema pins the actual anchor and only the declared gameplay operations',async()=>{
  const schema=await Bun.file('protocol/schema/plugin.schema.json').json();
  const anchor=await Bun.file('plugins/era-anchor/manifest.json').json();
  expect(anchor.version).toBe('1.5.0');
  expect(schema.allOf).toContainEqual(expect.objectContaining({then:{const:anchor}}));
  const defs=schema.$defs;
  expect(defs.boundary.const).toEqual(await Bun.file('plugins/era-anchor/clock.json').json());
  expect(defs.rules.items.enum).toHaveLength(12);
  for(const rule of await Bun.file('plugins/fieldcraft/rules.json').json())expect(defs.rules.items.enum).toContainEqual(rule);
  expect(defs.weight).toEqual({type:'integer',minimum:0,maximum:10});
  expect(defs.initiative.not.const).toEqual({recon:0,terrainPrep:0,commandPrep:0});
  const technique=defs.tactics.properties.techniques.items;
  expect(technique.additionalProperties).toBe(false);
  expect(technique.properties).toMatchObject({slot:{enum:[1,2,3]},commandCost:{enum:[20,40,60]},
    range:{enum:['weapon',1,2]},powerPermille:{type:'integer',minimum:1,maximum:3000}});
});

test('one package can declare multiple slots with exactly their capability union',()=>{
  const p=rules('combined');
  p.files['rules.json']=[
    {hook:'W2.ration',op:'ration'},{hook:'M4.production',op:'production'},
    {hook:'W5.attrition',op:'attrition'},{hook:'C3.governance',op:'governance'},
  ];
  const caps={read:['unit','city'],propose:['produce','feed','attrition','alienation']};
  p.manifest.capabilities=caps;
  const out=compile([p]);
  expect(out.hooks).toEqual({'M4.production':'combined','W2.ration':'combined','W5.attrition':'combined','C3.governance':'combined'});
  caps.propose.reverse();
  expect(compile([p])).toEqual(out);
  caps.read.pop();
  expect(()=>compile([p])).toThrow('CAPABILITY');
});

test('unsupported modules, extra fields, malformed shapes and non-data properties are not trusted',()=>{
  for(const fields of [
    {official:true},{protocolVersion:2},{version:'^1.0.0'},{metadata:{trust:true}},{metadata:{tags:[true]}},
    {state:{tier:'L1'}},{dependencies:{requires:{a:'*'}}},{provides:{'bad key':v}},
    {modules:{}},{modules:{rules:{entry:'rules.json',runtime:'javascript'}}},
    {modules:{content:{entry:'data/config.json',runtime:'declarative'}}},
    {modules:{...data('a').manifest.modules,ai:{entry:'ai.json',runtime:'declarative'}}},
    {modules:{...data('a').manifest.modules,ui:{entry:'view.json'}}},
    {capabilities:{read:['city'],propose:[]}},{capabilities:{read:[],propose:[],write:[]}},
  ]) {
    const p=data('a');
    Object.assign(p.manifest,fields);
    expect(()=>compile([p])).toThrow();
  }
  let invoked=false;
  const p=data('safe',{get yieldRate(){ invoked=true; return 10; }});
  expect(()=>compile([p])).toThrow('NON_DATA');
  expect(invoked).toBe(false);
  expect(()=>compile([{...data('a'),files:{}}])).toThrow('MISSING_FILE');
  expect(()=>compile([{...data('a'),files:{...data('a').files,'run.ts':'throw Error()'}}])).toThrow();
});

test('unauthorized hooks, incorrect ops and duplicate writes fail closed',()=>{
  const p=rules('a');
  expect(()=>compile([p,rules('b')])).toThrow('HOOK_CONFLICT');
  const r={hook:'W2.ration',op:'ration'};
  for(const payload of [[],r,[r,r],[{...r,extra:true}],[{...r,hook:'W4.battle_resolve'}],[{...r,op:'production'}]]) {
    expect(()=>compile([{...p,files:{'rules.json':payload}}])).toThrow();
  }
  for(const caps of [{read:['unit','unit'],propose:['feed']},{read:['unit'],propose:['produce']},
    {read:['city','unit'],propose:['feed']},{read:[],propose:['feed']}]) {
    p.manifest.capabilities=caps;
    expect(()=>compile([p])).toThrow();
  }
  delete p.manifest.capabilities;
  expect(()=>compile([p])).toThrow('CAPABILITY');
});

test('exact versions, no implicit installs, optional edges, conflicts and cycles',()=>{
  const a=data('a'),b=rules('b');
  b.manifest.dependencies={requires:{a:v}};
  expect(()=>compile([a,b],{},['b'])).toThrow('MISSING_DEPENDENCY');
  expect(()=>compile([a],{},['b'])).toThrow('MISSING_PLUGIN');
  a.manifest.version='1.0.1';
  expect(()=>compile([a,b])).toThrow('VERSION_MISMATCH');
  a.manifest.version=v;
  a.manifest.dependencies={optional:{b:'1.1.0'}};
  expect(()=>compile([a,b])).toThrow('VERSION_MISMATCH');
  a.manifest.dependencies={optional:{b:v}};
  expect(()=>compile([a,b])).toThrow('CYCLE');
  a.manifest.dependencies={conflicts:['b']};
  expect(()=>compile([a,b])).toThrow('PLUGIN_CONFLICT');
});

test('a contract requires an explicit, selected, exact provider and contributes a dependency edge',()=>{
  const a=data('a'),b=data('b',{hungerLoss:3}),c=rules('c');
  a.manifest.provides={food:v};
  c.manifest.dependencies={contracts:{food:v}};
  expect(()=>compile([a,c])).toThrow('MISSING_BINDING');
  expect(()=>compile([a,c],{food:'a'},['c'])).toThrow('INVALID_BINDING');
  expect(()=>compile([a,c],{food:'c'})).toThrow('INVALID_BINDING');
  b.manifest.provides={food:'1.0.1'};
  expect(()=>compile([a,b,c])).toThrow('AMBIGUOUS');
  expect(()=>compile([a,b,c],{food:'b'})).toThrow('CONTRACT_MISMATCH');
  expect(compile([a,b,c],{food:'a'}).bindings).toEqual({food:'a'});
  a.manifest.dependencies={requires:{c:v}};
  expect(()=>compile([a,c],{food:'a'})).toThrow('CYCLE');
});

test('reject invalid or repeated identities, state ownership and repeated coefficient keys',()=>{
  expect(compile([data('x'.repeat(64))]).orderedPlugins).toEqual(['x'.repeat(64)]);
  for(const value of ['','a/b','a b','a..b','__proto__','constructor','prototype','a\n','x'.repeat(65)]) {
    expect(()=>compile([data(value)])).toThrow('INVALID_ID');
  }
  expect(()=>compile([data('a'),rules('a')],{},['a'])).toThrow('DUPLICATE_PLUGIN');
  expect(()=>compile([data('a')],{},['a','a'])).toThrow('DUPLICATE_ID');
  expect(()=>compile([data('a'),data('b')])).toThrow('COEFFICIENT_CONFLICT');
  const a=data('a'),b=rules('b');
  Object.assign(a.manifest,{state:{tier:'L0',ownedFields:['unit.food']}});
  expect(()=>compile([a])).toThrow('UNSUPPORTED_STATE');
  b.manifest.state={tier:'L2',version:1,ownedFields:['unit.food']};
  expect(()=>compile([b])).toThrow(); // No counters module: no persistent fields at all.
  expect(()=>compile([a,b])).toThrow('UNSUPPORTED_STATE');
});

test('flat content: inclusive integer bounds, no coercion or negative zero',()=>{
  for(const [key,min,max] of [['yieldRate',1,1000],['grainPerThousand',1,1000],['desertionPermille',30,50],
    ['hungerLoss',1,100],['cityMoraleLoss',0,100]] as const) {
    for(const n of [min,max])expect(compile([data('a',{[key]:n})]).coefficients[key]).toBe(n);
    for(const n of [min-1,max+1,min+0.1,NaN,Infinity,-0,String(min),null]) {
      expect(()=>compile([data('a',{[key]:n})])).toThrow('INVALID_COEFFICIENT');
    }
  }
  for(const content of [{},{coefficients:{yieldRate:7}},{unregistered:1},['a']])expect(()=>compile([data('a',content)])).toThrow();
});

test('loader rejects unsafe preset names before IO; compiler rejects unsafe entry segments',async()=>{
  for(const name of ['../x','a\\b','C:secret','NUL','/x']) {
    await expect(loadRuleset('not-used',name,digest)).rejects.toThrow('INVALID_');
  }
  for(const entry of ['../x.json','a/../x.json','a//x.json','a\\x.json','/x.json','C:/x.json','a/NUL.json',
    'a.json:stream.json','x.js','%2e%2e/x.json','a\0.json','./x.json']) {
    const p=data('a');
    p.manifest.modules.content={entry};
    p.files={[entry]:{yieldRate:1}};
    expect(()=>compile([p])).toThrow('INVALID_ENTRY');
  }
});

test('JSON duplicate detection uses decoded keys and local scopes; never round input tokens',()=>{
  for(const text of ['{"id":"a","id":"b"}','[{"a":1,"\\u0061":2}]','{"x":{"a":0,"b":1,"a" : 2}}']) {
    expect(()=>parsePluginJson(text)).toThrow('DUPLICATE_JSON_KEY');
  }
  const value=[{a:'{"a":0,"a":1}'},{a:'\\"} : 1.3'}];
  expect(parsePluginJson(JSON.stringify(value))).toEqual(value);
  for(const n of ['0.01','1.000000000000000001','-0','1e-999','9007199254740993']) {
    expect(()=>parsePluginJson(`{"n":${n}}`)).toThrow('INVALID_JSON_INTEGER');
  }
});


test('description is required, human-readable and inert',()=>{
  for(const bad of ['', '   ', ' leading', 'two\nlines', 'x'.repeat(1001)]) {
    const p=data('described');p.manifest={...p.manifest,description:bad};
    expect(()=>compile([p])).toThrow('INVALID_DESCRIPTION');
  }
  const p=data('described');const original=p.manifest.description;
  const result=compile([p]);expect(p.manifest.description).toBe(original);
  expect(result.manifestHash).toBe(compile([data('described')]).manifestHash);
  expect(canonical(result.lock)).not.toContain('metadata');
});
