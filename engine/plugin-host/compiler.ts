import type {CompiledRuleset, CoreBoundary, CounterDecl, Digest, GameplayRules, Hook, Op, PluginManifest, PluginPack, Preset} from '../../protocol/plugin.ts';
import {canonical,compare,deepFreeze} from '../core/canonical.ts';
import {check,counterField,list,parseEra,record,validateManifest,validatePreset} from './validation.ts';
import {counterWindows} from './counters.ts';
import {parseRolls} from './rolls.ts';
import {gameplaySlots,parseGameplay} from './gameplay.ts';
import {parseRegister} from './register.ts';
import {parseScenario} from './scenario.ts';

const hostVersion='1.11.0';
const boundary:CoreBoundary={boundary:'CLOCK-001',implementation:'kernel.d4.11',unload:'never'};
const slots={
  ...gameplaySlots,
  'M4.production':{op:'production',read:'city',propose:'produce'},
  'W2.ration':{op:'ration',read:'unit',propose:'feed'},
  'W4.battle':{op:'battle',read:'unit',propose:'battle'},
  'W5.attrition':{op:'attrition',read:'unit',propose:'attrition'},
  'W5.care':{op:'care',read:'unit',propose:'care'},
  'C3.governance':{op:'governance',read:'city',propose:'alienation'},
} satisfies Record<Hook,{op:Op;read:string;propose:string}>;

type Coefficient=keyof CompiledRuleset['coefficients'];
const limits:Record<Coefficient,[number,number]>={
  yieldRate:[1,1000],grainPerThousand:[1,1000],baseDamagePermille:[1,1000],
  deadPermille:[1,1000],woundedPermille:[0,1000],desertionPermille:[30,50],
  hungerLoss:[1,100],cityMoraleLoss:[0,100],
};

function parseCounters(raw:unknown,state:PluginManifest['state']):CounterDecl[] {
  check(state?.tier==='L2','COUNTER_STATE_REQUIRED');
  list(raw);
  check(raw.length>0,'EMPTY_COUNTERS');
  const fields=new Set(state.ownedFields), events=new Set<string>();
  const counters:CounterDecl[]=[];
  for(const item of raw) {
    record(item,['field','event','phase']);
    const {field,event,phase}=item;
    counterField(field);
    check(fields.delete(field),`FIELD_CONFLICT: ${field}`);
    check(typeof event==='string' && Object.hasOwn(counterWindows,event),'UNSUPPORTED_COUNTER_EVENT');
    check((phase==='W6' || phase==='C6') && phase===counterWindows[event as keyof typeof counterWindows],'INVALID_COUNTER_PHASE');
    check(!events.has(event),`DUPLICATE_COUNTER_EVENT: ${event}`);
    events.add(event);
    counters.push({field,event,phase});
  }
  check(!fields.size,'UNUSED_OWNED_FIELD');
  return counters.sort((a,b)=>compare(a.field,b.field));
}

function parsePack(pack:PluginPack) {
  record(pack,['manifest','files']);
  const {manifest,files}=pack;
  validateManifest(manifest);
  const {modules,capabilities}=manifest;
  const entries=Object.values(modules).map(m=>m.entry);
  record(files,entries);
  check(Object.keys(files).length===entries.length,`MISSING_FILE: ${manifest.id}`);

  if(modules.boundary) {
    const clock=files[modules.boundary.entry];
    record(clock,['boundary','implementation','unload']);
    check(canonical(clock)===canonical(boundary),'UNRECOGNIZED_BOUNDARY');
  }
  const hooks=new Set<Hook>(),read=new Set<string>(),propose=new Set<string>();
  if(modules.rules) {
    const rules=files[modules.rules.entry];
    list(rules);
    check(rules.length>0,'EMPTY_RULES');
    for(const decl of rules) {
      record(decl,['hook','op']);
      check(typeof decl.hook==='string' && Object.hasOwn(slots,decl.hook),'UNSUPPORTED_HOOK');
      const hook=decl.hook as Hook, slot=slots[hook];
      check(decl.op===slot.op,`INVALID_OP: ${hook}`);
      check(!hooks.has(hook),`HOOK_CONFLICT: ${hook}`);
      hooks.add(hook);
      read.add(slot.read);
      propose.add(slot.propose);
    }
  }
  let tacticalAI:CompiledRuleset['tacticalAI'];
  if(modules.ai) {
    const raw=files[modules.ai.entry];
    record(raw,['policy']);
    check(raw.policy==='attack'||raw.policy==='maintain','INVALID_AI_POLICY');
    tacticalAI={policy:raw.policy};
    read.add('tacticalSlots');
    propose.add('tactics.order');
  }
  const rolls=modules.rolls?parseRolls(files[modules.rolls.entry],manifest):[];
  if(rolls.length) {
    read.add('calendar');
    propose.add('observeWeather');
  }
  let counters:CounterDecl[]|undefined;
  if(modules.counters) {
    counters=parseCounters(files[modules.counters.entry],manifest.state);
    read.add('events');
    propose.add('count');
  }
  for(const [key,expected] of [['read',read],['propose',propose]] as const) {
    const requested=capabilities?.[key]??[];
    check(requested.length===expected.size && requested.every(k=>expected.has(k)),`CAPABILITY_MISMATCH: ${manifest.id}.${key}`);
  }

  const era=modules.era?parseEra(files[modules.era.entry]):undefined;
  const scenario=modules.scenario?parseScenario(files[modules.scenario.entry]):undefined;
  const register=modules.register?parseRegister(files[modules.register.entry]):undefined;
  const coefficients=new Map<Coefficient,number>();
  const content=modules.content?files[modules.content.entry]:undefined;
  const gameplay=parseGameplay(manifest,hooks,content);
  if(modules.content && !gameplay) {
    record(content,Object.keys(limits));
    for(const key of Object.keys(content) as Coefficient[]) {
      const value=content[key], [min,max]=limits[key];
      check(typeof value==='number' && Number.isSafeInteger(value) && !Object.is(value,-0) &&
        value>=min && value<=max,`INVALID_COEFFICIENT: ${key}`);
      coefficients.set(key,value);
    }
    check(coefficients.size>0,'EMPTY_CONTENT');
  }
  return {manifest,files,hooks,coefficients,counters,rolls,gameplay,scenario,register,era,tacticalAI};
}
type ParsedPack=ReturnType<typeof parsePack>;

function resolveOrder(selected:Map<string,ParsedPack>,bindings:Preset['bindings']):string[] {
  const providers=new Set<string>();
  for(const {manifest} of selected.values()) {
    for(const contract of Object.keys(manifest.provides??{})) {
      check(!providers.has(contract) || Object.hasOwn(bindings,contract),`AMBIGUOUS_BINDING: ${contract}`);
      providers.add(contract);
    }
  }
  for(const [contract,provider] of Object.entries(bindings)) {
    const offers=selected.get(provider)?.manifest.provides;
    check(offers && Object.hasOwn(offers,contract),`INVALID_BINDING: ${contract}`);
  }

  const pending=new Map<string,Set<string>>();
  for(const [id,{manifest}] of selected) {
    const deps=manifest.dependencies??{}, edges=new Set<string>();
    for(const conflict of deps.conflicts??[])check(!selected.has(conflict),`PLUGIN_CONFLICT: ${id}, ${conflict}`);
    for(const kind of ['requires','optional'] as const) {
      for(const [name,version] of Object.entries(deps[kind]??{})) {
        const target=selected.get(name);
        if(kind==='optional' && !target)continue;
        check(target,`MISSING_DEPENDENCY: ${name}`);
        check(target.manifest.version===version,`VERSION_MISMATCH: ${name}`);
        edges.add(name);
      }
    }
    for(const [contract,version] of Object.entries(deps.contracts??{})) {
      const provider=bindings[contract];
      check(Object.hasOwn(bindings,contract) && provider,`MISSING_BINDING: ${contract}`);
      check(selected.get(provider)?.manifest.provides?.[contract]===version,`CONTRACT_MISMATCH: ${contract}`);
      edges.add(provider);
    }
    pending.set(id,edges);
  }

  // The map is built in ASCII order. Reconsider newly ready IDs after each removal.
  const order:string[]=[];
  while(pending.size) {
    let ready:string|undefined;
    for(const [id,edges] of pending)if(!edges.size){ ready=id; break; }
    check(ready,'DEPENDENCY_CYCLE');
    order.push(ready);
    pending.delete(ready);
    for(const edges of pending.values())edges.delete(ready);
  }
  return order;
}

function normalizedPack({manifest,files,counters,rolls,gameplay,hooks,scenario,register,era}:ParsedPack):PluginPack {
  // These lists are sets; do not reorder the caller's arrays or ordered file data.
  const normalized:PluginManifest={...manifest};
  const {dependencies,capabilities,metadata,state}=manifest;
  if(state?.tier==='L2')normalized.state={...state,ownedFields:[...state.ownedFields].sort()};
  if(gameplay) {
    const rules=[...hooks].sort(compare).map(hook=>({hook,op:slots[hook].op}));
    files={...files,[manifest.modules.content!.entry]:gameplay,[manifest.modules.rules!.entry]:rules};
  }
  if(era)files={...files,[manifest.modules.era!.entry]:era};
  if(scenario)files={...files,[manifest.modules.scenario!.entry]:scenario};
  if(register)files={...files,[manifest.modules.register!.entry]:register};
  if(counters)files={...files,[manifest.modules.counters!.entry]:counters};
  if(rolls.length)files={...files,[manifest.modules.rolls!.entry]:rolls};
  if(dependencies?.conflicts)normalized.dependencies={...dependencies,conflicts:[...dependencies.conflicts].sort()};
  if(capabilities)normalized.capabilities={read:[...capabilities.read].sort(),propose:[...capabilities.propose].sort()};
  if(metadata?.tags)normalized.metadata={...metadata,tags:[...metadata.tags].sort()};
  return JSON.parse(canonical({manifest:normalized,files}));
}

export function compileRuleset(packs:readonly PluginPack[],preset:Preset,digest:Digest):CompiledRuleset {
  validatePreset(preset);
  list(packs);
  const available=new Map<string,ParsedPack>();
  for(const pack of packs) {
    const parsed=parsePack(pack), id=parsed.manifest.id;
    check(!available.has(id),`DUPLICATE_PLUGIN: ${id}`);
    available.set(id,parsed);
  }
  // Ownership is (unique plugin ID, unique local field), never a caller-supplied path.
  const selected=new Map<string,ParsedPack>();
  for(const id of [...preset.plugins].sort()) {
    const pack=available.get(id);
    check(pack,`MISSING_PLUGIN: ${id}`);
    selected.set(id,pack);
  }
  const bindings=Object.fromEntries(Object.keys(preset.bindings).sort().map(k=>[k,preset.bindings[k]!]));
  const orderedPlugins=resolveOrder(selected,bindings);
  const hooks:Partial<Record<Hook,string>>={}, coefficients:Partial<Record<Coefficient,number>>={};
  const counters:Record<string,CounterDecl[]>={};
  const boundaries:Record<string,CoreBoundary>={}, sources:PluginPack[]=[];
  let gameplay:GameplayRules|undefined;
  let tacticalAI:CompiledRuleset['tacticalAI'];
  let scenario:CompiledRuleset['scenario'];
  let register:CompiledRuleset['register'];
  let era:CompiledRuleset['era'];
  const plugins=orderedPlugins.map(id=>{
    const pack=selected.get(id)!;
    if(pack.tacticalAI){
      check(!tacticalAI,'DUPLICATE_AI_TACTICS');
      check(bindings['ai.tactics']===id,'MISSING_BINDING: ai.tactics');
      tacticalAI=pack.tacticalAI;
    }
    if(pack.era){
      check(!era,'DUPLICATE_ERA');
      check(bindings['content.era']===id,'MISSING_BINDING: content.era');
      era=pack.era;
    }
    if(pack.scenario){
      check(!scenario,'DUPLICATE_SCENARIO');
      check(bindings['content.scenario']===id,'MISSING_BINDING: content.scenario');
      scenario=pack.scenario;
    }
    if(pack.register){
      check(!register,'DUPLICATE_REGISTER');
      check(bindings['content.register']===id,'MISSING_BINDING: content.register');
      register=pack.register;
    }
    if(pack.counters)counters[id]=pack.counters;
    for(const hook of pack.hooks) {
      check(!Object.hasOwn(hooks,hook),`HOOK_CONFLICT: ${hook}`);
      hooks[hook]=id;
    }
    if(pack.gameplay)gameplay={...gameplay,...pack.gameplay};
    for(const [key,value] of pack.coefficients) {
      check(!Object.hasOwn(coefficients,key),`COEFFICIENT_CONFLICT: ${key}`);
      coefficients[key]=value;
    }
    const source=normalizedPack(pack);
    sources.push(source);
    const {manifest,files}=source;
    if(manifest.modules.boundary)boundaries[id]={...boundary};
    return {id,version:manifest.version,manifestHash:digest(canonical(manifest)),contentHash:digest(canonical(files))};
  });
  if(era) {
    check(scenario?.roadKinds && register,'MISSING_ERA_CONTEXT');
    const people=new Map(register.map(p=>[p.id,p]));
    for(const city of scenario.cities) {
      const person=people.get(city.generalId);
      check(person?.name===city.general && person.appearYear===city.appearYear,'ERA_REGISTER_MISMATCH');
    }
    // parseScenario already checked exact coverage and both endpoints of every road.
    const endpoints=new Set<string>();
    for(const [a,b,kind] of scenario.roadKinds) {
      endpoints.add(kind+':'+a);
      endpoints.add(kind+':'+b);
    }
    for(const gear of era.gear)for(const city of gear.cities)
      check(endpoints.has(gear.terrain+':'+city),'INVALID_ERA_ENDPOINT: '+gear.id+'.'+city);
  }
  if(hooks['W4.battle'])check(coefficients.baseDamagePermille!==undefined&&coefficients.deadPermille!==undefined&&coefficients.woundedPermille!==undefined&&coefficients.deadPermille+coefficients.woundedPermille===1000,'BATTLE_COEFFICIENTS');
  const rolls=orderedPlugins.flatMap(id=>{
    const {manifest,rolls}=selected.get(id)!;
    return rolls.map(point=>({...point,ownerVersion:manifest.version}));
  }).sort((a,b)=>compare(a.id,b.id));
  for(let i=1;i<rolls.length;i++)check(rolls[i-1]!.id!==rolls[i]!.id,`ROLL_CONFLICT: ${rolls[i]!.id}`);
  for(const [hook,{key}] of Object.entries(gameplaySlots)) {
    const provider=hooks[hook as Hook];
    if(provider)check(bindings[`gameplay.${key}`]===provider,`MISSING_BINDING: gameplay.${key}`);
  }
  const effective={protocolVersion:1 as const,bindings,hooks,coefficients,counters,...(gameplay?{gameplay}:{}),
    ...(tacticalAI?{tacticalAI}:{})};
  const lock={...effective,hostVersion,plugins,rolls,...(tacticalAI?{tacticalAIAdapter:'1.0.0'}:{}),...(register?{registerAdapter:'1.0.0'}:{}),...(scenario?{scenarioAdapter:'1.0.0'}:{}),
    ...(era?{eraAdapter:'2.0.0'}:{}),...(Object.keys(boundaries).length?{boundaries}:{})};
  return deepFreeze<CompiledRuleset>({...effective,...(scenario?{scenario}:{}),...(register?{register}:{}),...(era?{era}:{}),
    packs:sources,boundaries,manifestHash:digest(canonical(lock)),orderedPlugins,rolls,lock});
}
