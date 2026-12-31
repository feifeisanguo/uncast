import {expect,test} from 'bun:test';
import {createHash} from 'node:crypto';
import type {PluginPack} from '../protocol/plugin.ts';
import {canonical,deepFreeze} from '../engine/core/canonical.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import {counterWindows,initialPluginState,updatePluginState} from '../engine/plugin-host/counters.ts';
import {loadRuleset} from '../simulator/loader.ts';

const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
function pack(id='journal'):PluginPack {
  return {manifest:{id,description:'Count current events.',protocolVersion:1,version:'1.0.0',
    modules:{counters:{entry:'counts.json'}},state:{tier:'L2',version:1,ownedFields:['rounds','settled']},
    capabilities:{read:['events'],propose:['count']}},
    files:{'counts.json':[{field:'rounds',event:'battleRound',phase:'W6'},{field:'settled',event:'controlSettled',phase:'C6'}]}};
}
function compile(...packs:PluginPack[]) {
  return compileRuleset(packs,{id:'trial',plugins:packs.map(p=>p.manifest.id),bindings:{}},digest);
}

test('PLUGIN-001: compiled counters are frozen, namespaced, normalized and locked',()=>{
  const a=pack(),b=pack('other.journal');
  const r=compile(a,b);
  expect(initialPluginState(r)).toEqual({journal:{rounds:0,settled:0},'other.journal':{rounds:0,settled:0}});
  expect(r.lock).toMatchObject({hostVersion:'1.11.0',counters:r.counters});
  expect(r.manifestHash).toBe(digest(canonical(r.lock)));
  expect(Object.isFrozen(r.counters.journal![0])).toBe(true);
  a.manifest.state!.ownedFields!.reverse();
  const raw=a.files['counts.json'] as {event:string}[];
  raw.reverse();
  expect(compile(b,a)).toEqual(r);
  raw[1]!.event='fed';
  const changed=compile(a,b);
  expect(changed.manifestHash).not.toBe(r.manifestHash);
  expect(updatePluginState(changed,initialPluginState(changed),'W6',[{kind:'fed'}])).toEqual({
    journal:{rounds:1,settled:0},'other.journal':{rounds:0,settled:0}});
  expect(r.counters.journal![0]!.event).toBe('battleRound');
});

test('reject tier downgrade, invented version, foreign paths, repeated ownership and overreach',()=>{
  const p=pack(),state=p.manifest.state!,caps=p.manifest.capabilities!;
  for(const patch of [
    {state:undefined},{state:{tier:'L0'}},{state:{...state,tier:'L1'}},{state:{...state,tier:'L3'}},
    {state:{tier:'L2',ownedFields:state.ownedFields}},{state:{...state,version:2}},{state:{...state,script:'x'}},
    ...[[],['rounds'],['rounds','settled','extra'],['rounds','settled','settled'],['unit.food','settled']].map(ownedFields=>({state:{...state,ownedFields}})),
    {modules:{counters:{entry:'x.ts'}}},{modules:{counters:{entry:'counts.json',runtime:'javascript'}}},
    {modules:{...p.manifest.modules,content:{entry:'COUNTS.json'}}},
    {capabilities:undefined},...[{read:[]},{read:['events','unit']},{read:['events','events']},{propose:[]},
      {propose:['count','feed']},{propose:['battle_resolve']}].map(extra=>({capabilities:{...caps,...extra}})),
  ]) {
    const bad=pack();Object.assign(bad.manifest,patch);
    expect(()=>compile(bad)).toThrow();
  }
  for(const field of ['other.rounds','unit.food','../x','__proto__','constructor','prototype','a'.repeat(65)]) {
    const bad=pack();bad.manifest.state!.ownedFields![0]=field;
    Object.assign((bad.files['counts.json'] as object[])[0]!,{field});
    expect(()=>compile(bad)).toThrow('INVALID_COUNTER_FIELD');
  }
});

test('strict event schema, data-only properties, duplicate writes and capability union',()=>{
  const p=pack(),[first,second]=p.files['counts.json'] as object[];
  let invoked=false;
  for(const raw of [[],{},[first],[first,first],[first,{...second,field:'rounds'}],
    ...[{event:'pressure'},{event:'toString'},{event:'controlSettled'},{phase:'W5'},{phase:'C6'},
      {field:'other'},{op:'battle_resolve'},{amount:2},{script:'x'}].map(patch=>[{...first,...patch},second]),
    [first,{...second,event:'battleRound',phase:'W6'}],[{...first,get event(){invoked=true;return 'fed';}},second]]) {
    expect(()=>compile({...p,files:{'counts.json':raw}})).toThrow();
  }
  expect(invoked).toBe(false);
  p.manifest.modules.rules={entry:'rules.json',runtime:'declarative'};
  p.files['rules.json']=[{hook:'W2.ration',op:'ration'}];
  expect(()=>compile(p)).toThrow('CAPABILITY');
  p.manifest.capabilities={read:['events','unit'],propose:['feed','count']};
  expect(compile(p).hooks).toEqual({'W2.ration':'journal'});
});

test('KERNEL-001 / SAVE-001: one delta per candidate; retry, reverse and checkpoint replay agree',()=>{
  const rules=compile(pack()),prior=deepFreeze(initialPluginState(rules));
  const events=[{kind:'battleRound',get data(){throw Error('payload read');}},{kind:'controlSettled'},{kind:'battleRound'},{kind:'private'}];
  const week=updatePluginState(rules,prior,'W6',events);
  expect(week).toEqual({journal:{rounds:2,settled:0}});
  expect(updatePluginState(rules,prior,'W6',[...events].reverse())).toEqual(week);
  expect(prior).toEqual({journal:{rounds:0,settled:0}});
  const month=updatePluginState(rules,week,'C6',events);
  expect(month).toEqual({journal:{rounds:2,settled:1}});
  expect(updatePluginState(rules,JSON.parse(canonical(week)),'C6',events)).toEqual(month);
  expect(updatePluginState(rules,month,'W6',[])).toEqual(month);
});

test('invalid prior state or overflow aborts without partial writes',()=>{
  const rules=compile(pack());
  for(const prior of [{},{journal:{rounds:0}},{journal:{rounds:0,settled:0,extra:0}},
    {foreign:{rounds:0,settled:0}},...[-1,-0,0.5,NaN,Infinity,Number.MAX_SAFE_INTEGER].map(rounds=>({journal:{rounds,settled:0}}))]) {
    const frozen=deepFreeze(prior);
    expect(()=>updatePluginState(rules,frozen,'W6',[{kind:'battleRound'}])).toThrow();
  }
});

test('chronicled = standard + field-journal; Schema and host agree on all twelve event windows',async()=>{
  const standard=await loadRuleset('.','standard',digest),rules=await loadRuleset('.','chronicled',digest);
  expect(initialPluginState(standard)).toEqual({});
  expect(rules.orderedPlugins.filter(id=>id!=='field-journal')).toEqual([...standard.orderedPlugins]);
  expect(rules.hooks).toEqual(standard.hooks);
  expect(rules.coefficients).toEqual(standard.coefficients);
  expect(rules.bindings).toEqual(standard.bindings);
  const schema=await Bun.file('protocol/schema/plugin.schema.json').json();
  expect(schema.properties.modules.properties.counters.required).toEqual(['entry']);
  const items=schema.$defs.counters.items;
  expect(items.required).toEqual(['field','event','phase']);
  expect(items.additionalProperties).toBe(false);
  const windows:Record<string,string>={};
  for(const {properties} of items.oneOf)for(const event of properties.event.enum)windows[event]=properties.phase.const;
  expect(windows).toEqual(counterWindows);
  const kinds=['battleRound','battleResolved','battleEnded','careProgress','rejoined','rested','produced','fed','attrition','cityTaken','alienation','controlSettled'];
  const events=kinds.map(kind=>({kind}));
  const week=updatePluginState(rules,initialPluginState(rules),'W6',events);
  expect(week['field-journal']).toEqual(Object.fromEntries(kinds.map((k,i)=>[k,i<10?1:0])));
  expect(updatePluginState(rules,week,'C6',events)['field-journal']).toEqual(Object.fromEntries(kinds.map(k=>[k,1])));
});
