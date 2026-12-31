import type {EraData,EraGear,EraNode} from '../../protocol/era.ts';
import type {PluginManifest, Preset} from '../../protocol/plugin.ts';
import {compare} from '../core/canonical.ts';

export function check(ok:unknown, reason:string):asserts ok {
  if(!ok)throw Error(reason);
}

// Inspect descriptors before reading values: a pack supplied in memory must also be data.
function dataProperty(value:object,key:PropertyKey):void {
  const d=Object.getOwnPropertyDescriptor(value,key);
  check(d?.enumerable && 'value' in d && d.value!==undefined,'NON_DATA_PROPERTY');
}

export function record(value:unknown,fields?:readonly string[]):asserts value is Record<string,unknown> {
  check(value!==null && typeof value==='object' && !Array.isArray(value),'EXPECTED_RECORD');
  const proto=Object.getPrototypeOf(value);
  check(proto===Object.prototype || proto===null,'EXPECTED_RECORD');
  for(const key of Reflect.ownKeys(value)) {
    check(typeof key==='string' && (!fields || fields.includes(key)),'UNKNOWN_FIELD');
    dataProperty(value,key);
  }
}

export function list(value:unknown):asserts value is unknown[] {
  check(Array.isArray(value) && Object.getPrototypeOf(value)===Array.prototype &&
    Reflect.ownKeys(value).length===value.length+1,'EXPECTED_ARRAY');
  for(let i=0;i<value.length;i++)dataProperty(value,i);
}

export function id(value:unknown):asserts value is string {
  check(typeof value==='string' && value.length<=64 && /^[A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*$/.test(value) &&
    value!=='constructor' && value!=='prototype','INVALID_ID');
}

function ids(value:unknown):asserts value is string[] {
  list(value);
  for(const item of value)id(item);
  check(new Set(value).size===value.length,'DUPLICATE_ID');
}

// An exact SemVer, never a range, tag or wildcard.
const versionPattern=/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][A-Za-z0-9-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][A-Za-z0-9-]*))*)?(?:\+[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/;
export function version(value:unknown):asserts value is string {
  check(typeof value==='string' && versionPattern.test(value),'INVALID_VERSION');
}
function versions(value:unknown):void {
  record(value);
  for(const [key,v] of Object.entries(value)){ id(key); version(v); }
}

// Same portable subset on every host, including Windows device names and streams.
const device=/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
export function presetName(value:unknown):asserts value is string {
  id(value);
  check(!device.test(value),'INVALID_PRESET_PATH');
}
function entry(value:unknown,rules:boolean):string {
  record(value,rules?['entry','runtime']:['entry']);
  if(rules)check(value.runtime==='declarative','UNSUPPORTED_RUNTIME');
  const path=value.entry;
  check(typeof path==='string' && path.endsWith('.json') && path.split('/').every(part=>
    /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(part) && !device.test(part)),'INVALID_ENTRY');
  return path;
}

export function validatePreset(value:unknown):asserts value is Preset {
  record(value,['id','plugins','bindings']);
  presetName(value.id);
  ids(value.plugins);
  check(value.plugins.length>0,'EMPTY_PRESET');
  record(value.bindings);
  for(const [key,provider] of Object.entries(value.bindings)){ id(key); id(provider); }
  if(Object.hasOwn(value.bindings,'content.era')) {
    for(const key of ['content.scenario','content.register'])
      check(Object.hasOwn(value.bindings,key),`MISSING_BINDING: ${key}`);
  }
}

function text(value:unknown):void {
  check(typeof value==='string' && !/[\uD800-\uDFFF]/u.test(value),'INVALID_TEXT');
}

export function counterField(value:unknown):asserts value is string {
  check(typeof value==='string' && /^[a-z][A-Za-z0-9]{0,63}$/.test(value) &&
    value!=='constructor' && value!=='prototype','INVALID_COUNTER_FIELD');
}

function eraLabel(value:unknown):asserts value is string {
  check(typeof value==='string' && /^\p{Script=Han}{1,64}$/u.test(value),'INVALID_ERA_LABEL');
}

// ECO-014: the three fixed costs give a topological order, independent of file order.
export function parseEra(raw:unknown):EraData {
  record(raw,['months','nodes','gear']);
  check(raw.months===360,'INVALID_ERA_MONTHS');
  list(raw.nodes);list(raw.gear);
  check(raw.nodes.length===18,'INVALID_ERA_SIZE');
  const nodeIds=new Set<string>();
  const nodes=raw.nodes.map((row):EraNode=>{
    record(row,['id','name','chain','requires','cost','rate']);
    const {id:key,name,chain,requires,cost,rate}=row;
    id(key);eraLabel(name);eraLabel(chain);
    if(requires!==null)id(requires);
    check(!nodeIds.has(key),'DUPLICATE_ERA_ID');
    nodeIds.add(key);
    check((cost===100 || cost===150 || cost===200) && rate===25,'INVALID_ERA_STUDY');
    return {id:key,name,chain,requires,cost,rate};
  }).sort((a,b)=>a.cost-b.cost || compare(a.id,b.id));
  const tips=new Map<string,EraNode>();
  for(const node of nodes) {
    const prev=tips.get(node.chain);
    check(node.requires===(prev?.id??null) && node.cost===(prev?prev.cost+50:100),'INVALID_ERA_CHAIN');
    tips.set(node.chain,node);
  }
  check(tips.size===6,'INVALID_ERA_CHAIN');

  const gearIds=new Set<string>(),used=new Set<string>();
  const gear=raw.gear.map((row):EraGear=>{
    record(row,['id','name','node','kind','terrain','cities','gold','training']);
    const {id:key,name,node,kind,terrain,cities,gold,training}=row;
    id(key);eraLabel(name);id(node);ids(cities);
    check(!gearIds.has(key) && !nodeIds.has(key),'DUPLICATE_ERA_ID');
    gearIds.add(key);
    check(nodeIds.has(node),'UNKNOWN_ERA_NODE');
    used.add(node);
    check(kind==='fleet' || kind==='special','INVALID_ERA_KIND');
    check(terrain==='water' || (kind==='special' && (terrain==='pass' || terrain==='land' || terrain==='ford')),'INVALID_ERA_TERRAIN');
    check(cities.length>0 && cities.length<=512 && cities.every(c=>/^[A-Za-z][A-Za-z0-9_-]{0,27}$/.test(c)),'INVALID_ERA_CITIES');
    check(typeof gold==='number' && Number.isSafeInteger(gold) && gold>0,'INVALID_ERA_GOLD');
    check(typeof training==='number' && Number.isInteger(training) && training>=1 && training<=15,'INVALID_ERA_TRAINING');
    return {id:key,name,node,kind,terrain,cities:[...cities].sort(compare),gold,training};
  }).sort((a,b)=>compare(a.id,b.id));
  const fleets=gear.filter(g=>g.kind==='fleet').length;
  check(fleets>=3 && gear.length-fleets>=6,'INVALID_ERA_GEAR_COUNT');
  for(const tip of tips.values())check(used.has(tip.id),'UNUSED_ERA_CHAIN');
  return {months:raw.months,nodes,gear};
}

// Validate before the loader uses any module path. Only local keys can be claimed.
export function validateManifest(value:unknown):asserts value is PluginManifest {
  record(value,['id','version','protocolVersion','description','metadata','modules','dependencies','provides','state','capabilities']);
  id(value.id);
  version(value.version);
  check(value.protocolVersion===1,'UNSUPPORTED_PROTOCOL');
  // Descriptions are display data: do not trim or otherwise normalize the stored manifest.
  const {description,metadata,modules,dependencies,provides,state,capabilities}=value;
  check(typeof description==='string' && [...description].length>0 && [...description].length<=1000 && !/^\s|\s$|\r|\n/.test(description) && /\S/.test(description) && !/[\uD800-\uDFFF]/u.test(description),'INVALID_DESCRIPTION');
  if(metadata!==undefined) {
    record(metadata,['name','author','tags']);
    if(metadata.name!==undefined)text(metadata.name);
    if(metadata.author!==undefined)text(metadata.author);
    if(metadata.tags!==undefined){ list(metadata.tags); for(const tag of metadata.tags)text(tag); }
  }
  record(modules,['era','register','scenario','content','rules','rolls','counters','boundary','ai']);
  const entries=new Set<string>();
  for(const [key,mod] of Object.entries(modules)) {
    const path=entry(mod,key==='rules'||key==='ai').toLowerCase();
    check(!entries.has(path),'DUPLICATE_ENTRY');
    entries.add(path);
  }
  check(entries.size>0,'EMPTY_MODULES');
  if(dependencies!==undefined) {
    record(dependencies,['requires','optional','conflicts','contracts']);
    for(const map of [dependencies.requires,dependencies.optional,dependencies.contracts]) {
      if(map!==undefined)versions(map);
    }
    if(dependencies.conflicts!==undefined)ids(dependencies.conflicts);
  }
  if(provides!==undefined)versions(provides);
  if(modules.ai!==undefined || (provides && Object.hasOwn(provides,'ai.tactics'))) {
    record(provides,['ai.tactics']);
    record(state,['tier','ownedFields']);
    check(modules.ai!==undefined && entries.size===1 && provides['ai.tactics']==='1.0.0' &&
      state.tier==='L0','INVALID_AI_MODULE');
    record(dependencies);
    record(dependencies.contracts);
    check(dependencies.contracts['gameplay.tactics']==='1.0.0','INVALID_AI_DEPENDENCY');
  }
  if(modules.era!==undefined || (provides && Object.hasOwn(provides,'content.era'))) {
    record(provides,['content.era']);
    record(state,['tier','ownedFields']);
    check(modules.era!==undefined && entries.size===1 && provides['content.era']==='1.0.0' &&
      state.tier==='L0','INVALID_ERA_MODULE');
    record(dependencies);
    record(dependencies.contracts);
    check(dependencies.contracts['content.scenario']==='1.0.0' &&
      dependencies.contracts['content.register']==='1.0.0','INVALID_ERA_DEPENDENCY');
  }
  if(modules.scenario!==undefined || (provides && Object.hasOwn(provides,'content.scenario'))) {
    record(provides,['content.scenario']);
    record(state,['tier','ownedFields']);
    check(modules.scenario!==undefined && entries.size===1 && provides['content.scenario']==='1.0.0' &&
      state.tier==='L0','INVALID_SCENARIO_MODULE');
  }
  if(modules.register!==undefined || (provides && Object.hasOwn(provides,'content.register'))) {
    record(provides,['content.register']);
    record(state,['tier','ownedFields']);
    check(modules.register!==undefined && entries.size===1 && provides['content.register']==='1.0.0' &&
      state.tier==='L0','INVALID_REGISTER_MODULE');
  }
  if(modules.boundary!==undefined || value.id==='era-anchor') {
    record(state,['tier']);
    // Reserved identity, exact host declaration. No other modules, grants or tags.
    check(value.id==='era-anchor' && value.version==='1.6.0' && state.tier==='L3' &&
      description==='登记 d4.11 固定结算时序，不可卸载，不提供执行器。' &&
      entries.size===1 && (modules.boundary as {entry:string}|undefined)?.entry==='clock.json' &&
      [dependencies,provides,metadata,capabilities].every(v=>v===undefined),'UNRECOGNIZED_BOUNDARY');
  }else if(modules.counters!==undefined) {
    check(state!==undefined,'COUNTER_STATE_REQUIRED');
    record(state,['tier','version','ownedFields']);
    check(state.tier==='L2' && state.version===1,'UNSUPPORTED_STATE');
    list(state.ownedFields);
    for(const field of state.ownedFields)counterField(field);
    check(state.ownedFields.length>0,'EMPTY_OWNED_FIELDS');
    check(new Set(state.ownedFields).size===state.ownedFields.length,'FIELD_CONFLICT');
  }else if(state!==undefined || modules.rolls!==undefined) {
    check(state!==undefined,'ROLL_STATE_REQUIRED');
    record(state,['tier','ownedFields']);
    check(state.tier===(modules.rolls?'L1':'L0'),'UNSUPPORTED_STATE');
    if(state.ownedFields!==undefined){ list(state.ownedFields); check(!state.ownedFields.length,'UNSUPPORTED_STATE'); }
  }
  if(capabilities!==undefined) {
    record(capabilities,['read','propose']);
    ids(capabilities.read);
    ids(capabilities.propose);
  }
}
