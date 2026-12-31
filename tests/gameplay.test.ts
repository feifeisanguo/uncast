import {expect,test} from 'bun:test';
import type {GameplayRules,PluginPack,Preset} from '../protocol/plugin.ts';
import type {Script} from '../protocol/model.ts';
import {canonical} from '../engine/core/canonical.ts';
import {advanceBy,createWorld,restore,save} from '../engine/core/kernel.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import {recompile} from '../engine/plugin-host/era.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';

const standard=await loadRuleset('.','standard',digest),fieldcraft=await loadRuleset('.','fieldcraft',digest);
const weights={recon:2,terrainPrep:1,commandPrep:1};
const drill={id:'drill',slot:1,commandCost:20,powerPermille:1200,range:'weapon'} satisfies NonNullable<GameplayRules['tactics']>['techniques'][number];
const defaults={initiative:weights,tactics:{command:40,techniques:[drill]}};
const bindings={'gameplay.initiative':'initiative','gameplay.tactics':'tactics'};
function pack(id:string) {
  return structuredClone(standard.packs.find(p=>p.manifest.id===id)!);
}
function compile(packs:PluginPack[],selected:Preset['bindings']=bindings) {
  return compileRuleset(packs,{id:'probe',plugins:packs.map(p=>p.manifest.id),bindings:selected},digest);
}
function single(p:PluginPack) {
  return compile([p],{['gameplay.'+p.manifest.id]:p.manifest.id});
}

test('PLUGIN-001: nine explicit recipes, exact selection, independent L0 slots and reverse discovery',async()=>{
  const counts={standard:12,heavy:12,chronicled:13,weather:13,anchored:14,fieldcraft:11,reform:9,yellow:15,historical:16};
  const manifests=Array.from(new Bun.Glob('plugins/*/manifest.json').scanSync());
  expect(manifests).toHaveLength(22);
  const sources=new Map<string,PluginPack>();
  for(const [id,count] of Object.entries(counts)) {
    const rules=await loadRuleset('.',id,digest);
    for(const p of rules.packs)sources.set(p.manifest.id,p);
    expect(rules.orderedPlugins).toHaveLength(count);
    const alternative=id==='fieldcraft';
    expect(rules.bindings).toMatchObject(alternative?{'gameplay.initiative':id,'gameplay.tactics':id}:bindings);
    expect(rules.hooks).toMatchObject({'W4.initiative':alternative?id:'initiative','W0.tactics':alternative?id:'tactics','W4.battle':'skirmish'});
    const {initiative,tactics}=rules.gameplay!;
    expect({initiative,tactics}).toEqual(alternative?{
      initiative:{recon:1,terrainPrep:3,commandPrep:1},tactics:{command:60,techniques:[{...drill,commandCost:40,powerPermille:1500}]},
    }:defaults);
    expect(rules.lock).toMatchObject({hostVersion:'1.11.0',gameplay:rules.gameplay,hooks:rules.hooks,bindings:rules.bindings});
  }
  expect(sources.size).toBe(manifests.length);
  for(const rules of [standard,fieldcraft]) {
    const preset={id:'reverse',plugins:[...rules.orderedPlugins].reverse(),bindings:rules.bindings};
    expect(compileRuleset([...sources.values()].reverse(),preset,digest)).toEqual(rules);
  }
  expect(single(pack('initiative')).gameplay).toEqual({initiative:weights});
  expect(single(pack('tactics')).gameplay).toEqual({tactics:defaults.tactics});
  expect(fieldcraft.manifestHash).not.toBe(standard.manifestHash);
  expect(fieldcraft.coefficients).toEqual(standard.coefficients);
});

test('PLUGIN-001: lock covers provider identity and values separately; no aliases or forged derived tables',()=>{
  const a=pack('initiative'),b=pack('tactics');
  const source=structuredClone(defaults);
  a.files['gameplay.json']={initiative:source.initiative};
  b.files['gameplay.json']={tactics:source.tactics};
  const original=compile([a,b]),gameplay=original.gameplay!;
  for(const item of [gameplay,gameplay.initiative,gameplay.tactics,gameplay.tactics!.techniques,gameplay.tactics!.techniques[0]]) {
    expect(Object.isFrozen(item)).toBe(true);
  }
  source.initiative.recon=3;
  const revised=compile([a,b]);
  expect(revised.manifestHash).not.toBe(original.manifestHash);
  expect(revised.lock).toMatchObject({gameplay:source});
  source.tactics.techniques[0]!.powerPermille++;
  expect(compile([a,b]).manifestHash).not.toBe(revised.manifestHash);
  expect(gameplay).toEqual(defaults);
  expect(original.manifestHash).toBe(digest(canonical(original.lock)));
  expect(()=>recompile({...original,gameplay:revised.gameplay!},digest)).toThrow('RULESET_MISMATCH');
  const renamed=pack('initiative');renamed.manifest.id='another';
  const swapped=compile([renamed,pack('tactics')],{...bindings,'gameplay.initiative':'another'});
  expect(swapped.gameplay).toEqual(gameplay);
  expect(swapped.manifestHash).not.toBe(original.manifestHash);
});

test('PLUGIN-001: no implicit binding, duplicate slots, missing data, extra permissions or resolver',()=>{
  const a=pack('initiative'),b=pack('tactics');
  expect(()=>compile([a,b],{'gameplay.tactics':'tactics'})).toThrow('MISSING_BINDING');
  expect(()=>compile([a,b],{...bindings,'gameplay.tactics':'initiative'})).toThrow('INVALID_BINDING');
  expect(()=>compile([a,b,fieldcraft.packs.find(p=>p.manifest.id==='fieldcraft')!])).toThrow('HOOK_CONFLICT');
  for(const id of ['initiative','tactics']) {
    for(const patch of [
      {provides:{}},{provides:{['gameplay.'+id]:'1.0.1'}},{state:{tier:'L1'}},
      {capabilities:{read:['unit'],propose:['battle']}},
    ]) {
      const p=pack(id);Object.assign(p.manifest,patch);
      expect(()=>single(p)).toThrow();
    }
    for(const key of ['read','propose'] as const) {
      const p=pack(id),cap=p.manifest.capabilities![key];
      cap.push(key==='read'?'unit':'battle');
      expect(()=>single(p)).toThrow('CAPABILITY');
      cap.length=0;
      expect(()=>single(p)).toThrow('CAPABILITY');
    }
    const p=pack(id);delete p.manifest.modules.content;delete p.files['gameplay.json'];
    expect(()=>single(p)).toThrow();
    const q=pack(id);delete q.manifest.modules.rules;delete q.files['rules.json'];delete q.manifest.capabilities;
    expect(()=>single(q)).toThrow('MISSING_HOOK');
  }
  for(const bad of [{hook:'W4.battle_resolve',op:'battle'},{hook:'W4.initiative',op:'battle'},
    {hook:'W4.initiative',op:'scoreInitiative',exec:'run.js'}]) {
    const p=pack('initiative');p.files['rules.json']=[bad];
    expect(()=>single(p)).toThrow();
  }
  const mixed=pack('initiative');
  mixed.files['rules.json']=[{hook:'W4.initiative',op:'scoreInitiative'},{hook:'W4.battle',op:'battle'}];
  mixed.manifest.capabilities={read:['preparation','unit'],propose:['initiativeScore','battle']};
  expect(()=>single(mixed)).toThrow('INVALID_GAMEPLAY_MODULES');
});

test('BTL-001/008: closed integer data, no script, duplicate technique, getter or unowned field',()=>{
  const a=pack('initiative'),b=pack('tactics');
  for(const initiative of [{recon:0,terrainPrep:0,commandPrep:0},{recon:1,terrainPrep:2},{...weights,tie:'first'},
    ...[-1,-0,11,1.5,'1',NaN].map(recon=>({...weights,recon}))]) {
    a.files['gameplay.json']={initiative};expect(()=>single(a)).toThrow();
  }
  a.files['gameplay.json']=defaults;expect(()=>single(a)).toThrow('UNKNOWN_FIELD');
  a.files['gameplay.json']={initiative:{recon:10,terrainPrep:0,commandPrep:0}};
  expect(single(a).gameplay!.initiative!.recon).toBe(10);
  let invoked=false;
  for(const techniques of [[],[drill,{...drill,id:'other'}],[drill,{...drill,slot:2}],
    [{...drill,get range(){invoked=true;return 1;}}],
    ...[{id:'bad/name'},{slot:4},{commandCost:30},{powerPermille:0},{powerPermille:3001},{powerPermille:1.25},
      {range:'3'},{range:3},{atom:'damage'},{code:()=>0}].map(patch=>[{...drill,...patch}])]) {
    b.files['gameplay.json']={tactics:{command:40,techniques}};expect(()=>single(b)).toThrow();
  }
  expect(invoked).toBe(false);
  for(const command of [-1,-0,101,'40',0.5]) {
    b.files['gameplay.json']={tactics:{command,techniques:[drill]}};expect(()=>single(b)).toThrow();
  }
  b.files['gameplay.json']={tactics:{command:100,techniques:[drill,{...drill,id:'near',slot:2,range:1,commandCost:40},
    {...drill,id:'far',slot:3,range:2,commandCost:60,powerPermille:3000}]}};
  expect(b.files['gameplay.json']).toEqual(single(b).gameplay);
});

test('BTL-001/008: genesis requires only the gameplay slots used by its scenario',async()=>{
  const duel:Script=await Bun.file('scenarios/initiative.json').json();
  const campaign:Script=await Bun.file('scenarios/campaign.json').json();
  campaign.domains=['tactics'];
  for(const omit of ['initiative','tactics']) {
    const selected={...standard.bindings};delete selected['gameplay.'+omit];
    const rules=compile(standard.packs.filter(p=>p.manifest.id!==omit),selected);
    const initiative=omit==='initiative';
    expect(()=>createWorld(initiative?duel:campaign,rules,digest)).toThrow(initiative?'MISSING_HOOK:W4.initiative':'MISSING_HOOK:W0.tactics');
    expect(()=>createWorld(initiative?campaign:duel,rules,digest)).not.toThrow();
  }
});

test('BTL-001/008: fieldcraft changes first contact and drill cost/damage, not the resolver',async()=>{
  const duel:Script=await Bun.file('scenarios/initiative.json').json();
  const campaign:Script=await Bun.file('scenarios/campaign.json').json();
  campaign.domains=['tactics'];
  campaign.intents.push({kind:'act',domain:'tactics',action:'order',intentId:'drill',weekIndex:0,sequence:1,seatId:'commander',
    args:{unitId:'garrison',targetUnitId:'raiders',operation:'technique',techniqueId:'drill'}});
  const ranged=structuredClone(campaign);
  ranged.rosters![0]!.troopType='crossbow';ranged.genesis.borders![0]!.distance=2;
  // A/B score 9:10 vs 11:11. Spear vs cavalry or crossbow at 2: 100 × 10% × 1.2 × (1.2 or 1.5).
  for(const [rules,troops,command,attackerCommandSpent,defenderLoss] of [[standard,[900,910],40,20,14],[fieldcraft,[900,900],60,40,18]] as const) {
    const battle=advanceBy(createWorld(duel,rules,digest),19,digest);
    expect(battle.state.units.map(u=>u.troopCount)).toEqual([...troops]);
    for(const script of [campaign,ranged]) {
      const session=advanceBy(createWorld(script,rules,digest),12,digest);
      expect(session.commits.flatMap(c=>c.events).find(e=>e.kind==='battleRound')!.data).toMatchObject({attackerCommandSpent,defenderLoss});
      expect(session.state.domains.tactics).toMatchObject({commands:[{unitId:'garrison',command:command-attackerCommandSpent},{unitId:'raiders',command}]});
    }
  }
  const saved=save(advanceBy(createWorld(duel,standard,digest),19,digest),digest);
  expect(()=>restore(saved,fieldcraft,digest)).toThrow('RULESET_MISMATCH');
});
