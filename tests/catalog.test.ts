import {expect,test} from 'bun:test';
import type {GameplayRules,PluginPack,RuleDecl} from '../protocol/plugin.ts';
import type {Script} from '../protocol/model.ts';
import {canonical} from '../engine/core/canonical.ts';
import {createWorld} from '../engine/core/kernel.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import {recompile} from '../engine/plugin-host/era.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

const standard=await loadRuleset('.','standard',digest),reform=await loadRuleset('.','reform',digest);
const slots=[
  ['policy','policy','M4.policy','economy','policyKind','policyModifiers'],
  ['paths','paths','C5.paths','life','pathFacts','pathWeights'],
  ['regimes','regimes','M0.regimes','politics','regimeKind','regimeOptions'],
  ['siege','siege-methods','W0.siege','war','siegePlan','siegeOptions'],
] as const;
const defaults={
  policy:{
    develop:{agriculture:200,commerce:200,recruit:-100,cityDefense:0},
    attack:{agriculture:0,commerce:-100,recruit:300,cityDefense:-100},
    defend:{agriculture:0,commerce:0,recruit:100,cityDefense:300},
    transport:{agriculture:-100,commerce:100,recruit:0,cityDefense:0},
    manual:{agriculture:0,commerce:0,recruit:0,cityDefense:0},
  },
  paths:{base:10,perFact:5,factCap:3,flagBonus:4,cards:[
    {id:'a',path:'martial',flag:'heldWatch',title:'百战将'},
    {id:'b',path:'civil',flag:'checkedBooks',title:'经纶手'},
    {id:'c',path:'virtue',flag:'sharedMeal',title:'仁者'},
    {id:'d',path:'trade',flag:'openedMarket',title:'货殖家'},
    {id:'e',path:'risk',flag:'crossedAtNight',title:'奇谋士'},
  ]},
  regimes:{enabled:['council','military','monarchy']},
  siege:{methods:['assault','blockade','feint','fire','flood','insider','persuade','tunnel'],tunnelWeeks:[2,3,4]},
} satisfies GameplayRules;
type Key=keyof typeof defaults;
function pack(id:string) {
  return structuredClone((id==='reform'?reform:standard).packs.find(p=>p.manifest.id===id)!);
}
function compile(packs:readonly PluginPack[],bindings:Record<string,string>) {
  return compileRuleset(packs,{id:'catalog',plugins:packs.map(p=>p.manifest.id),bindings},digest);
}
function single(key:Key,value:unknown) {
  const id=standard.bindings[`gameplay.${key}`]!,p=pack(id);
  p.files['gameplay.json']={[key]:value};
  return compile([p],{[`gameplay.${key}`]:id});
}

test('PLUGIN-001: six default recipes and one four-slot replacement, with exact hook owners',async()=>{
  const changed=structuredClone(defaults);
  changed.policy.develop.agriculture=300;
  changed.paths.cards.push({...changed.paths.cards.shift()!,id:'z'});
  changed.regimes.enabled=['council'];
  changed.siege.methods=changed.siege.methods.filter(m=>m!=='fire');
  changed.siege.tunnelWeeks=[3];
  for(const name of ['standard','heavy','anchored','chronicled','weather','fieldcraft','reform']) {
    const rules=await loadRuleset('.',name,digest),alt=name==='reform';
    const expected=alt?changed:defaults;
    for(const [key,id,hook] of slots) {
      expect(rules.bindings[`gameplay.${key}`]).toBe(alt?'reform':id);
      expect(rules.hooks[hook]).toBe(alt?'reform':id);
      expect(rules.gameplay![key]).toEqual(expected[key]);
      expect(rules.orderedPlugins.includes(id)).toBe(!alt);
    }
    expect(rules.hooks['W5.attrition']).toBe('siege');
    expect(rules.lock).toMatchObject({gameplay:expected,hooks:rules.hooks,bindings:rules.bindings});
    expect(compile([...rules.packs].reverse(),rules.bindings)).toEqual(rules);
  }
  expect(reform.manifestHash).not.toBe(standard.manifestHash);
  expect(reform.coefficients).toEqual(standard.coefficients);
  expect(()=>recompile({...standard,gameplay:reform.gameplay!},digest)).toThrow('RULESET_MISMATCH');
});

test('PLUGIN-001: absent slots fail at domain admission, never substituted by another provider',async()=>{
  const script:Script=await Bun.file('scenarios/season.json').json();
  script.intents=[];
  for(const [key,id,hook,domain] of slots) {
    const bindings={...standard.bindings},packs=standard.packs.filter(p=>p.manifest.id!==id);
    expect(()=>compile(packs,bindings)).toThrow('INVALID_BINDING');
    delete bindings[`gameplay.${key}`];
    expect(()=>compile(standard.packs,bindings)).toThrow(`MISSING_BINDING: gameplay.${key}`);
    const rules=compile(packs,bindings);
    expect(()=>createWorld({...script,domains:[domain]},rules,digest)).toThrow(`MISSING_HOOK:${hook}`);
    expect(()=>createWorld({...script,domains:['tactics']},rules,digest)).not.toThrow();
    const other=pack(id);other.manifest.id='another';
    const contract=`gameplay.${key}`;
    expect(()=>compile([other,pack(id)],{[contract]:id})).toThrow('HOOK_CONFLICT');
    const original=compile([pack(id)],{[contract]:id}),renamed=compile([other],{[contract]:'another'});
    expect(renamed.gameplay).toEqual({[key]:defaults[key]});
    expect(renamed.manifestHash).not.toBe(original.manifestHash);
  }
});

test('PLUGIN-001: lock and archive normalize sets, not just effective gameplay; changes are isolated',()=>{
  const p=pack('reform'),data=structuredClone(defaults);
  p.files['gameplay.json']=data;
  const run=()=>compile([p],Object.fromEntries(slots.map(([key])=>[`gameplay.${key}`,'reform'])));
  const original=run();
  for(const value of [original.gameplay!.paths!.cards[0],original.gameplay!.policy!.manual,
    original.gameplay!.regimes!.enabled,original.gameplay!.siege!.methods,original.gameplay!.siege!.tunnelWeeks]) {
    expect(Object.isFrozen(value)).toBe(true);
  }
  data.paths.cards.reverse();data.regimes.enabled.reverse();data.siege.methods.reverse();data.siege.tunnelWeeks.reverse();
  (p.files['rules.json'] as RuleDecl[]).reverse();
  p.manifest.capabilities!.read.reverse();p.manifest.capabilities!.propose.reverse();
  expect(run()).toEqual(original);
  expect(recompile(original,digest)).toEqual(original);
  expect(data.paths.cards[0]!.id).toBe('e');
  for(const change of [()=>data.policy.attack.recruit++,()=>data.paths.base++,()=>data.paths.perFact++,
    ()=>data.paths.factCap++,()=>data.paths.flagBonus++,()=>data.paths.cards[0]!.id='z',
    ()=>data.regimes.enabled.pop(),()=>data.siege.methods.pop(),()=>data.siege.tunnelWeeks.pop()]) {
    const before=run();change();const after=run();
    expect(after.manifestHash).not.toBe(before.manifestHash);
    expect(after.manifestHash).toBe(digest(canonical(after.lock)));
    expect(after.lock).toMatchObject({gameplay:after.gameplay});
  }
  expect(original.gameplay).toEqual(defaults);
});

test('PLUGIN-001: exact per-slot capabilities, declarations and schema; no scripts or extra fields',async()=>{
  const schema=await Bun.file('protocol/schema/plugin.schema.json').json(),defs=schema.$defs;
  for(const [key,id,hook,,read,propose] of slots) {
    const contract=`gameplay.${key}`,binding={[contract]:id};
    const p=pack(id),rules=p.files['rules.json'] as RuleDecl[];
    expect(rules.map(r=>r.hook)).toEqual([hook]);
    expect(p.manifest.capabilities).toEqual({read:[read],propose:[propose]});
    expect(defs.rules.items.enum).toContainEqual(rules[0]);
    expect(defs.content.oneOf[1].properties[key]).toEqual({$ref:`#/$defs/${key}`});
    expect(defs[key].additionalProperties).toBe(false);
    expect(defs[key].required.sort()).toEqual(Object.keys(defaults[key]).sort());
    for(const side of ['read','propose'] as const) {
      const q=pack(id),cap=q.manifest.capabilities![side];
      expect(schema.properties.capabilities.properties[side].items.enum).toContain(cap[0]);
      cap.push(side==='read'?'city':'battle');
      expect(()=>compile([q],binding)).toThrow('CAPABILITY');
      cap.length=0;
      expect(()=>compile([q],binding)).toThrow('CAPABILITY');
    }
    for(const patch of [{provides:{}},{provides:{[contract]:'1.0.1'}},{state:{tier:'L2'}},
      {modules:{...p.manifest.modules,rules:{entry:'rules.json',runtime:'javascript'}}}]) {
      const q=pack(id);Object.assign(q.manifest,patch);
      expect(()=>compile([q],binding)).toThrow();
    }
    for(const bad of [[],[...rules,...rules],[{hook,op:'battle'}],[{...rules[0],exec:'run.js'}]]) {
      const q=pack(id);q.files['rules.json']=bad;
      expect(()=>compile([q],binding)).toThrow();
    }
    for(const field of Object.keys(defaults[key])) {
      const partial={...defaults[key]};Reflect.deleteProperty(partial,field);
      expect(()=>single(key,partial)).toThrow();
    }
    expect(()=>single(key,{...defaults[key],script:'run.ts'})).toThrow('UNKNOWN_FIELD');
    const combined=pack('reform');delete (combined.files['gameplay.json'] as Record<string,unknown>)[key];
    expect(()=>compile([combined],Object.fromEntries(slots.map(([k])=>[`gameplay.${k}`,'reform'])))).toThrow();
  }
});

test('ECO-001: every row is closed, signed and bounded; manual cannot grant modifiers',()=>{
  const policy=defaults.policy;
  for(const value of [-500,500]) {
    const input={...policy,develop:{...policy.develop,agriculture:value}};
    expect(single('policy',input).gameplay!.policy).toEqual(input);
  }
  for(const value of [-501,501,0.5,-0,'1',null,Infinity]) {
    expect(()=>single('policy',{...policy,attack:{...policy.attack,recruit:value}})).toThrow();
  }
  for(const field of Object.keys(policy.manual)) {
    const partial={...policy.defend};Reflect.deleteProperty(partial,field);
    expect(()=>single('policy',{...policy,defend:partial})).toThrow();
    expect(()=>single('policy',{...policy,manual:{...policy.manual,[field]:1}})).toThrow('NON_NEUTRAL_MANUAL');
  }
  expect(()=>single('policy',{...policy,transport:{...policy.transport,treasury:1}})).toThrow('UNKNOWN_FIELD');
});

test('LIFE-002: only five distinct paths, bounded weights and collision-free identifiers',()=>{
  const paths=defaults.paths,[first,...rest]=paths.cards;
  for(const field of ['base','perFact','factCap','flagBonus']) {
    for(const n of [-1,-0,1.5,'1',NaN,field==='factCap'?13:101])expect(()=>single('paths',{...paths,[field]:n})).toThrow();
  }
  for(const cards of [rest,[...rest,first,first]])expect(()=>single('paths',{...paths,cards})).toThrow();
  for(const patch of [{id:'ab'},{id:'b'},{id:'bad/id'},{id:'x'.repeat(65)},{flag:'checkedBooks'},{flag:'jointRule'},
    {flag:'origin.watch'},{flag:'b'},{path:'fusion'},{path:'civil'},{title:''},{title:'a\nb'},{effect:'approve'}]) {
    expect(()=>single('paths',{...paths,cards:[{...first,...patch},...rest]})).toThrow();
  }
  let invoked=false;
  const card={...first,get title(){invoked=true;return 'script';}};
  expect(()=>single('paths',{...paths,cards:[card,...rest]})).toThrow('NON_DATA');
  expect(invoked).toBe(false);
});

test('ROLE-012 / WAR-005: nonempty unique selections only, not approval, damage or new methods',()=>{
  for(const enabled of [[],['council','council'],['dictator'],'monarchy'])expect(()=>single('regimes',{enabled})).toThrow();
  expect(()=>single('regimes',{enabled:['council'],approval:'always'})).toThrow('UNKNOWN_FIELD');
  for(const methods of [[],['fire','fire'],['burn'],'assault'])expect(()=>single('siege',{...defaults.siege,methods})).toThrow();
  for(const tunnelWeeks of [[],[1],[5],[3,3],[2.5],['3'],3])expect(()=>single('siege',{...defaults.siege,tunnelWeeks})).toThrow();
  expect(()=>single('siege',{...defaults.siege,damage:500})).toThrow('UNKNOWN_FIELD');
});
