import type {GameplayRules,Hook,PluginManifest} from '../../protocol/plugin.ts';
import type {Script} from '../../protocol/model.ts';
import {compare} from '../core/canonical.ts';
import {check,id,list,record} from './validation.ts';

export const gameplaySlots={
  'M4.policy':{op:'adjustPolicy',read:'policyKind',propose:'policyModifiers',key:'policy'},
  'C5.paths':{op:'weightPaths',read:'pathFacts',propose:'pathWeights',key:'paths'},
  'M0.regimes':{op:'filterRegimes',read:'regimeKind',propose:'regimeOptions',key:'regimes'},
  'W0.siege':{op:'filterSiege',read:'siegePlan',propose:'siegeOptions',key:'siege'},
  'W4.initiative':{op:'scoreInitiative',read:'preparation',propose:'initiativeScore',key:'initiative'},
  'W0.tactics':{op:'bindTactics',read:'troopType',propose:'tacticalProfile',key:'tactics'},
} as const;

// Slot consumers are host contracts, not provider IDs. A new provider never edits the kernel.
const consumers={policy:'economy',paths:'life',regimes:'politics',siege:'war',tactics:'tactics',initiative:null} satisfies Record<keyof GameplayRules,string|null>;
export function requireGameplay(script:Script,gameplay:GameplayRules|undefined){
  for(const [hook,{key}] of Object.entries(gameplaySlots)){
    const consumer=consumers[key];
    const required=consumer===null?script.genesis.initiative!==undefined:script.domains?.includes(consumer);
    if(required&&!gameplay?.[key])throw Error(`MISSING_HOOK:${hook}`);
  }
}

function integer(value:unknown,min:number,max:number):asserts value is number {
  check(typeof value==='number' && Number.isSafeInteger(value) && !Object.is(value,-0) &&
    value>=min && value<=max,'INVALID_GAMEPLAY_INTEGER');
}

function policy(raw:unknown):NonNullable<GameplayRules['policy']> {
  record(raw,['develop','attack','defend','transport','manual']);
  function row(value:unknown) {
    record(value,['agriculture','commerce','recruit','cityDefense']);
    const {agriculture,commerce,recruit,cityDefense}=value;
    integer(agriculture,-500,500);
    integer(commerce,-500,500);
    integer(recruit,-500,500);
    integer(cityDefense,-500,500);
    return {agriculture,commerce,recruit,cityDefense};
  }
  const manual=row(raw.manual);
  check(Object.values(manual).every(n=>n===0),'NON_NEUTRAL_MANUAL');
  return {develop:row(raw.develop),attack:row(raw.attack),defend:row(raw.defend),transport:row(raw.transport),manual};
}

function paths(raw:unknown):NonNullable<GameplayRules['paths']> {
  record(raw,['base','perFact','factCap','flagBonus','cards']);
  const {base,perFact,factCap,flagBonus,cards}=raw;
  integer(base,1,100);
  integer(perFact,0,100);
  integer(factCap,1,12);
  integer(flagBonus,0,100);
  list(cards);
  const remaining=new Set(['martial','civil','virtue','trade','risk']);
  check(cards.length===remaining.size,'INVALID_PATH_COUNT');
  // Fusion and origin flags are assigned only by the life executor.
  const names=new Set(['ab','jointRule']);
  const deck=cards.map(item=>{
    record(item,['id','path','flag','title']);
    const {id:name,path,flag,title}=item;
    id(name);
    id(flag);
    for(const key of [name,flag]) {
      check(!key.startsWith('origin.') && !names.has(key),'PATH_ID_CONFLICT');
      names.add(key);
    }
    check(typeof path==='string' && remaining.delete(path),'INVALID_PATH');
    check(typeof title==='string' && title.length>0 && [...title].length<=64 && title===title.trim() &&
      !/[\u0000-\u001f\u007f\u2028\u2029\uD800-\uDFFF]/u.test(title),'INVALID_PATH_TITLE');
    return {id:name,path:path as NonNullable<GameplayRules['paths']>['cards'][number]['path'],flag,title};
  });
  return {base,perFact,factCap,flagBonus,cards:deck.sort((a,b)=>compare(a.id,b.id))};
}

function subset<const T extends string|number>(raw:unknown,allowed:readonly T[]):T[] {
  list(raw);
  const selected=allowed.filter(value=>raw.includes(value));
  check(selected.length>0 && selected.length===raw.length,'INVALID_GAMEPLAY_SELECTION');
  return selected;
}

function regimes(raw:unknown):NonNullable<GameplayRules['regimes']> {
  record(raw,['enabled']);
  return {enabled:subset(raw.enabled,['council','military','monarchy'])};
}

function siege(raw:unknown):NonNullable<GameplayRules['siege']> {
  record(raw,['methods','tunnelWeeks']);
  return {
    methods:subset(raw.methods,['assault','blockade','feint','fire','flood','insider','persuade','tunnel']),
    tunnelWeeks:subset(raw.tunnelWeeks,[2,3,4]),
  };
}

function initiative(raw:unknown):NonNullable<GameplayRules['initiative']> {
  record(raw,['recon','terrainPrep','commandPrep']);
  const {recon,terrainPrep,commandPrep}=raw;
  integer(recon,0,10);
  integer(terrainPrep,0,10);
  integer(commandPrep,0,10);
  check(recon+terrainPrep+commandPrep>0,'EMPTY_INITIATIVE_WEIGHTS');
  return {recon,terrainPrep,commandPrep};
}

function tactics(raw:unknown):NonNullable<GameplayRules['tactics']> {
  record(raw,['command','techniques']);
  const {command,techniques}=raw;
  integer(command,0,100);
  list(techniques);
  check(techniques.length>=1 && techniques.length<=3,'INVALID_TECHNIQUE_COUNT');
  const names=new Set<string>(),slots=new Set<number>();
  return {command,techniques:techniques.map(item=>{
    record(item,['id','slot','commandCost','powerPermille','range']);
    const {id:name,slot,commandCost,powerPermille,range}=item;
    id(name);
    check(slot===1 || slot===2 || slot===3,'INVALID_TECHNIQUE_SLOT');
    check(commandCost===20 || commandCost===40 || commandCost===60,'INVALID_COMMAND_COST');
    integer(powerPermille,1,3000);
    check(range==='weapon' || range===1 || range===2,'INVALID_TECHNIQUE_RANGE');
    check(!names.has(name) && !slots.has(slot),'TECHNIQUE_CONFLICT');
    names.add(name);
    slots.add(slot);
    return {id:name,slot,commandCost,powerPermille,range};
  })};
}

// A gameplay provider may combine pure slots, never a resolver or a ledger write.
export function parseGameplay(manifest:PluginManifest,hooks:ReadonlySet<Hook>,content:unknown):GameplayRules|undefined {
  const keys:(keyof GameplayRules)[]=[];
  for(const [hook,{key}] of Object.entries(gameplaySlots)) {
    const offer=manifest.provides?.[`gameplay.${key}`];
    if(hooks.has(hook as Hook)) {
      check(offer==='1.0.0',`CONTRACT_MISMATCH: gameplay.${key}`);
      keys.push(key);
    }else check(offer===undefined,`MISSING_HOOK: ${hook}`);
  }
  if(!keys.length) {
    check(!Object.keys(manifest.provides??{}).some(k=>k.startsWith('gameplay.')),'UNSUPPORTED_GAMEPLAY');
    return;
  }
  check(manifest.state?.tier==='L0' && hooks.size===keys.length,'INVALID_GAMEPLAY_MODULES');
  record(manifest.provides,keys.map(key=>`gameplay.${key}`));
  record(content,keys);
  return {
    ...(keys.includes('policy')?{policy:policy(content.policy)}:{}),
    ...(keys.includes('paths')?{paths:paths(content.paths)}:{}),
    ...(keys.includes('regimes')?{regimes:regimes(content.regimes)}:{}),
    ...(keys.includes('siege')?{siege:siege(content.siege)}:{}),
    ...(keys.includes('initiative')?{initiative:initiative(content.initiative)}:{}),
    ...(keys.includes('tactics')?{tactics:tactics(content.tactics)}:{}),
  };
}
