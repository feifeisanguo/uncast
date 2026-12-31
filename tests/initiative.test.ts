import {expect,test} from 'bun:test';
import type {Script} from '../protocol/model.ts';
import {parseGenesis,parseScript} from '../protocol/validate.ts';
import {advanceBy,createWorld,restore,save,schedule,type Session} from '../engine/core/kernel.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';
import {invalidInitiatives} from './initiative-cases.ts';

const load=():Promise<Script>=>Bun.file(new URL('../scenarios/initiative.json',import.meta.url)).json();

test('initiative: Schema declares a closed nonempty preparation table and excludes coordination',async()=>{
  const schema=await Bun.file(new URL('../protocol/schema/script.schema.json',import.meta.url)).json();
  const defs=schema.$defs;
  expect(defs.genesis.required).not.toContain('initiative');
  expect(defs.genesis.properties.initiative).toMatchObject({type:'array',minItems:1,uniqueItems:true,items:{$ref:'#/$defs/initiativePreparation'}});
  const score={$ref:'#/$defs/score'};
  expect(defs.initiativePreparation).toEqual({type:'object',additionalProperties:false,
    required:['unitId','recon','terrainPrep','commandPrep'],properties:{unitId:{$ref:'#/$defs/id'},recon:score,terrainPrep:score,commandPrep:score}});
  expect(schema.if.properties.genesis.required).toEqual(['initiative']);
  expect(schema.then.properties.intents.items.not.required).toEqual(['forceId']);
});

test('initiative: parser rejects malformed rows and incomplete or ambiguous unit coverage',async()=>{
  const script=await load(),g=script.genesis;
  const a=g.initiative![0]!,b=g.initiative![1]!;
  for(const initiative of [...invalidInitiatives,undefined,[{...a,recon:-0},b],[{...a,commandPrep:NaN},b]]){
    expect(()=>parseScript({...script,genesis:{...g,initiative}})).toThrow(/(?:schema|semantic) script\.genesis\.initiative/);
  }
  for(const initiative of [[a],[a,{...b,unitId:'northCity'}],[a,{...b,unitId:'A'}],[a,b,{...a,recon:0}]]){
    expect(()=>parseGenesis({...g,initiative})).toThrow(/semantic .*initiative/);
    expect(()=>parseScript({...script,genesis:{...g,initiative}})).toThrow(/semantic .*initiative/);
  }
  g.units.push({...g.units[0]!,id:'reserve',troopCount:0});
  expect(()=>parseScript(script)).toThrow('missing unit preparation');
  g.initiative!.push({unitId:'reserve',recon:0,terrainPrep:100,commandPrep:0});
  expect(parseScript(script)).toEqual(script);
});

test('initiative: an explicit coordinated attack is rejected, not a supply group alone',async()=>{
  const script=await load();
  script.genesis.units[0]!.forceId='corps';
  expect(parseScript(script)).toEqual(script);
  const attack=script.intents[0]!;
  if(attack.kind!=='attack')throw Error('expected attack');
  attack.sustain=false;
  attack.forceId='corps';
  expect(()=>parseScript(script)).toThrow(/forceId: initiative does not support coordinated attacks/);
  delete script.genesis.initiative;
  expect(parseScript(script)).toEqual(script);
});

const troops=(s:Session)=>s.state.units.map(u=>u.troopCount);
const events=(s:Session,kind:string)=>s.commits.flatMap(c=>c.events).filter(e=>e.kind===kind);

test('initiative: reversed input, retries, mid-month restore and d4.6 rejection',async()=>{
  const rules=await loadRuleset('.','standard',digest),script=await load();
  const initial=createWorld(script,rules,digest);
  const reversed=structuredClone(script),g=reversed.genesis;
  g.initiative!.reverse();g.units.reverse();g.seats.reverse();g.cities.reverse();
  reversed.rosters!.reverse();reversed.intents.push({...reversed.intents[0]!});
  expect(parseGenesis(g).initiative).toEqual(script.genesis.initiative);
  expect(parseScript(reversed).genesis.initiative).toEqual(script.genesis.initiative);
  expect(g.initiative![0]!.unitId).toBe('B');
  const replay=createWorld(reversed,rules,digest);
  expect(replay.genesisHash).toBe(initial.genesisHash);
  const archive=save(advanceBy(replay,19,digest),digest);
  expect(archive.version).toBe('d4.11');
  expect(()=>restore({...archive,version:'d4.10'},rules,digest)).toThrow('RULESET_MISMATCH');
  expect(()=>restore({...archive,version:'d4.9'},rules,digest)).toThrow('RULESET_MISMATCH');
  expect(()=>restore({...archive,version:'d4.8'},rules,digest)).toThrow('RULESET_MISMATCH');
  expect(()=>restore({...archive,version:'d4.7'},rules,digest)).toThrow('RULESET_MISMATCH');
  expect(()=>restore({...archive,version:'d4.6'},rules,digest)).toThrow('RULESET_MISMATCH');
  const restored=restore(JSON.parse(JSON.stringify(archive)),rules,digest);
  const steps=8*schedule.length,end=advanceBy(initial,steps,digest);
  expect(advanceBy(restored,steps-restored.steps,digest).commits).toEqual(end.commits);
  expect(events(end,'battleRound')).toHaveLength(30);
  expect(events(end,'battleEnded').map(e=>e.data)).toMatchObject([{round:30,result:'defender'}]);
  expect(troops(end)).toEqual([0,100]);
  expect(end.state.balances.people).toBe(2000);
});

test('initiative: real W4 starts at round one on weekIndex 1; a tie stays simultaneous',async()=>{
  const rules=await loadRuleset('.','standard',digest),script=await load();
  const run=(steps:number)=>advanceBy(createWorld(script,rules,digest),steps,digest);
  expect(troops(run(19))).toEqual([900,910]);
  expect(troops(run(26))).toEqual([818,820]);
  script.genesis.initiative![0]!.terrainPrep=3;
  const tie=run(8*schedule.length);
  expect(troops(tie)).toEqual([42,42]);
  expect(events(tie,'battleEnded').map(e=>e.data)).toMatchObject([{round:30,result:'stalemate'}]);
  delete script.genesis.initiative;
  expect(troops(run(19))).toEqual([910,900]);
});
