import type {GameplayRules,Hook,PluginManifest} from '../../protocol/plugin.ts';
import {check,id,list,record} from './validation.ts';

export const gameplaySlots={
  'W4.initiative':{op:'scoreInitiative',read:'preparation',propose:'initiativeScore',key:'initiative'},
  'W0.tactics':{op:'bindTactics',read:'troopType',propose:'tacticalProfile',key:'tactics'},
} as const;

function integer(value:unknown,min:number,max:number):asserts value is number {
  check(typeof value==='number' && Number.isSafeInteger(value) && !Object.is(value,-0) &&
    value>=min && value<=max,'INVALID_GAMEPLAY_INTEGER');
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

// A gameplay provider may combine the two pure slots, never a resolver or a ledger write.
export function parseGameplay(manifest:PluginManifest,hooks:ReadonlySet<Hook>,content:unknown):GameplayRules|undefined {
  const keys:(keyof GameplayRules)[]=[];
  for(const [hook,{key}] of Object.entries(gameplaySlots)) {
    const offer=manifest.provides?.[`gameplay.${key}`];
    if(hooks.has(hook as Hook)) {
      check(offer==='1.0.0',`CONTRACT_MISMATCH: gameplay.${key}`);
      keys.push(key);
    }else check(offer===undefined,`MISSING_HOOK: ${hook}`);
  }
  if(!keys.length)return;
  check(manifest.state?.tier==='L0' && hooks.size===keys.length,'INVALID_GAMEPLAY_MODULES');
  record(manifest.provides,keys.map(key=>`gameplay.${key}`));
  record(content,keys);
  return {
    ...(keys.includes('initiative')?{initiative:initiative(content.initiative)}:{}),
    ...(keys.includes('tactics')?{tactics:tactics(content.tactics)}:{}),
  };
}
