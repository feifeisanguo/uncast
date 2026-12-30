import type {City,Roster,TroopType,Unit} from '../../protocol/model.ts';
import type {CompiledRuleset,Digest} from '../../protocol/plugin.ts';
import {canonical,compare,deepFreeze} from '../core/canonical.ts';
import {compileRuleset} from './compiler.ts';
import {initialPluginState,type PluginState} from './counters.ts';
import {check,id,list,record,version} from './validation.ts';

// Host migration for existing training gates only. No new facility, owner or repair.
export interface SitePack {
  id:string;version:string;
  sites:Record<string,{technology:boolean;region:boolean}>;
}
export interface Migration {
  freeze:string[];
  troops:Partial<Record<TroopType,TroopType>>;
  training?:SitePack;
}
export interface Approval {peerId:string;bundleHash:string;proposalHash:string}
interface Inventory {cities:City[];units:Unit[];rosters:Roster[];pluginState:PluginState;domains:Record<string,unknown>}

// A serialized CompiledRuleset is not authority. Also verify the effective, derived tables.
export function recompile(rules:CompiledRuleset,digest:Digest):CompiledRuleset {
  const result=compileRuleset(rules.packs,{id:'archive',plugins:[...rules.orderedPlugins],bindings:rules.bindings},digest);
  check(canonical(rules)===canonical(result),'RULESET_MISMATCH');
  return result;
}

export function participants(peers:readonly string[]):string[] {
  list(peers);
  for(const peer of peers)id(peer);
  check(peers.length>0 && peers.length===new Set(peers).size,'INVALID_PARTICIPANTS');
  return [...peers].sort(compare);
}

export function verifyApprovals(peers:readonly string[],votes:readonly Approval[],proposalHash:string,bundleHash:string) {
  list(votes);
  for(const vote of votes) {
    record(vote,['peerId','bundleHash','proposalHash']);
    id(vote.peerId);
    check(vote.bundleHash===bundleHash && vote.proposalHash===proposalHash,'STALE_APPROVAL');
  }
  const sorted=[...votes].sort((a,b)=>compare(a.peerId,b.peerId));
  check(canonical(sorted.map(x=>x.peerId))===canonical(peers),'PEERS_NOT_READY');
  return sorted.map(v=>({...v}));
}

// Conservative equivalence. Keep all data, IDs, load order, bindings and contracts.
// Unlike other modules, a roll owner's version participates in RNG-001 itself.
function behavior(rules:CompiledRuleset) {
  return canonical({bindings:rules.bindings,rolls:rules.rolls,packs:rules.packs.map(({manifest,files})=>{
    const {description,metadata,version,...rest}=manifest;
    return {manifest:rest,files};
  })});
}

function migrateSites(cities:City[],pack:SitePack):City[] {
  record(pack,['id','version','sites']);
  id(pack.id);version(pack.version);
  const sites=cities.filter(c=>c.trainingSite);
  record(pack.sites,sites.map(c=>c.id));
  check(sites.length>0 && sites.length===Object.keys(pack.sites).length,'INCOMPLETE_TRAINING_PACK');
  return cities.map(city=>{
    if(!city.trainingSite)return city;
    const row=pack.sites[city.id];
    record(row,['technology','region']);
    check(typeof row.technology==='boolean' && typeof row.region==='boolean','INVALID_TRAINING_GATE');
    return {...city,trainingSite:{...city.trainingSite,technology:row.technology,region:row.region}};
  });
}

function checkTroops(state:Inventory,plan:Migration) {
  const types=new Set<TroopType>(),rostered=new Set<string>();
  // C6 also retains independent armies and recallable batches outside public units.
  const life=state.domains.life as {lives:{army:{roster:Roster}|null}[]}|undefined;
  type Row={batch:{troopType:TroopType}};
  const registry=state.domains.registry as {retired:Row[];deserters:Row[]}|undefined;
  if(registry)for(const row of [...registry.retired,...registry.deserters])types.add(row.batch.troopType);
  const privateRosters=life?.lives.flatMap(l=>l.army?[l.army.roster]:[])??[];
  for(const roster of [...state.rosters,...privateRosters]) {
    rostered.add(roster.unitId);
    types.add(roster.troopType);
    for(const cohort of roster.cohorts)types.add(cohort.troopType??roster.troopType);
  }
  if(plan.training)check(state.units.every(u=>rostered.has(u.id)),'MISSING_UNIT_ROSTER');
  record(plan.troops,[...types]);
  for(const type of types) {
    check(Object.hasOwn(plan.troops,type),`MISSING_TROOP_MIGRATION: ${type}`);
    check(plan.troops[type]===type,'UNSUPPORTED_TROOP_CONVERSION');
  }
}

export function migrate(current:CompiledRuleset,next:CompiledRuleset,state:Inventory,plan:Migration) {
  record(plan,['freeze','troops','training']);
  list(plan.freeze);
  for(const owner of plan.freeze)id(owner);
  for(const owner of Object.keys(current.boundaries))check(Object.hasOwn(next.boundaries,owner),'L3_NON_UNLOADABLE');
  check(current.manifestHash!==next.manifestHash || plan.training,'NO_CHANGE');
  const hot=!plan.training && behavior(current)===behavior(next);
  if(hot)record(plan.troops,[]);
  else checkTroops(state,plan);
  const cities=plan.training?migrateSites(state.cities,plan.training):state.cities;
  // Preserve unchanged namespaces. Changing the event, field or window is not a rename.
  const pluginState=initialPluginState(next),legacy:PluginState={};
  for(const [owner,fields] of Object.entries(current.counters)) {
    if(Object.hasOwn(next.counters,owner) && canonical(fields)===canonical(next.counters[owner])) {
      pluginState[owner]=state.pluginState[owner]!;
    }else legacy[owner]=state.pluginState[owner]!;
  }
  check(canonical([...plan.freeze].sort(compare))===canonical(Object.keys(legacy).sort(compare)),'FREEZE_PLAN_MISMATCH');
  const migration:Migration=JSON.parse(canonical({...plan,freeze:[...plan.freeze].sort(compare)}));
  return deepFreeze({kind:hot?'hotSwap' as const:'eraSeal' as const,cities,pluginState,legacy,migration});
}
