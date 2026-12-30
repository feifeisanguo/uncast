import {expect,test} from 'bun:test';
import {advanceBy,createWorld,project,restore,save} from '../engine/core/kernel.ts';
import {domainInputs} from '../engine/core/queries.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';
import type {Script} from '../protocol/model.ts';

const base=await loadRuleset('.','standard',digest),reform=await loadRuleset('.','reform',digest);
const script:Script=await Bun.file('scenarios/policy-trial.json').json();

test('ECO-001: frozen policy provider changes the monthly plan before W2, not the price or the gate',()=>{
  for(const [rules,grain] of [[base,480],[reform,520]] as const){
    const start=createWorld(script,rules,digest);
    const mid=advanceBy(start,19,digest);
    const end=advanceBy(mid,20,digest);
    expect(end.state.cities[0]).toMatchObject({grain,gold:240});
    expect(end.state.controls[0]!.gateDurability).toBe(800);
    expect(end.state.letters.A).toBe(2);
    expect(end.state.plans[0]!.grain).toEqual(Array(4).fill(grain/4));
    expect(advanceBy(restore(save(mid,digest),rules,digest),20,digest).commits).toEqual(end.commits);
    expect(()=>restore(save(mid,digest),rules===base?reform:base,digest)).toThrow('RULESET_MISMATCH');
    expect(advanceBy(createWorld({...script,intents:[...script.intents,...script.intents]},rules,digest),39,digest).commits).toEqual(end.commits);
  }
});

test('ECO-002/VIEW-001: recruitment and authorized defense read the same replacement as production',()=>{
  const data=structuredClone(script);
  Object.assign(data.genesis.cities[0]!,{populationPersons:50000,gold:500});
  data.genesis.units=[{id:'guard',ownerId:'north',cityId:'A',troopCount:100,morale:60,rationLineId:'line',deserted:0,routed:0}];
  data.rosters=[{unitId:'guard',troopType:'spear',dead:0,cohorts:[{id:'batch',troopCount:100,training:50,battleCount:0,status:'active'}]}];
  data.intents.push({kind:'recruit',unitId:'guard',amount:95,seatId:'ruler',weekIndex:0,sequence:1,intentId:'reinforce'});
  const packs=structuredClone(base.packs),provider=packs.find(p=>p.manifest.id===base.bindings['gameplay.policy'])!;
  const policy=base.gameplay!.policy!;
  provider.manifest.version='1.0.1';
  provider.files[provider.manifest.modules.content!.entry]={policy:{...policy,develop:{...policy.develop,recruit:100,cityDefense:200}}};
  const changed=compileRuleset(packs,{id:'variant',plugins:[...base.orderedPlugins],bindings:base.bindings},digest);
  // Local efficiency 1000; 100 base places × 900/1100 permille -> 90/110.
  for(const [rules,people,defense] of [[base,100,1000],[changed,195,1200]] as const){
    const end=advanceBy(createWorld(data,rules,digest),12,digest);
    expect(end.state.units[0]!.troopCount).toBe(people);
    expect(end.state.cities[0]!.populationPersons).toBe(50100-people);
    expect(end.state.controls[0]!.gateDurability).toBe(800);
    expect(project(end,'ruler').domains.economy).toMatchObject({policies:[{cityId:'A',policy:'develop',defensePermille:defense}]});
  }
});

test('PLUGIN-001: each consumer receives only its owned catalog, not another package or the lock',()=>{
  const slots=['policy','paths','regimes','siege'];
  for(const [id,only] of [['economy','policy'],['life','paths'],['politics','regimes'],['war','siege'],['intel',null]] as const){
    const inputs=domainInputs(id,{},{gameplay:base.gameplay},[]);
    expect(Object.keys(inputs).filter(key=>slots.includes(key))).toEqual(only?[only]:[]);
    if(only)expect(Object.isFrozen(inputs[only])).toBeTrue();
    expect('gameplay' in inputs||'lock' in inputs).toBeFalse();
  }
});
