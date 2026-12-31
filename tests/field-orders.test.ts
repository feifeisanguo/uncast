import {expect,test} from 'bun:test';
import type {Action} from '../protocol/domain.ts';
import type {Script} from '../protocol/model.ts';
import type {PluginPack} from '../protocol/plugin.ts';
import {canonical} from '../engine/core/canonical.ts';
import {advance,advanceBy,createWorld,project,restore,save,type Session} from '../engine/core/kernel.ts';
import {battleWindow} from '../engine/core/waves.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import {recompile} from '../engine/plugin-host/era.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

const rules=await loadRuleset('.','yellow',digest),slot='ai.tactics';
const pack=rules.packs.find(p=>p.manifest.modules.ai)!,entry=pack.manifest.modules.ai!.entry;
const others=rules.packs.filter(p=>p!==pack),without={...rules.bindings};delete without[slot];
function compile(packs:readonly PluginPack[],bindings=rules.bindings){
  return compileRuleset(packs,{id:'trial',plugins:packs.map(p=>p.manifest.id),bindings},digest);
}
const campaign:Script=await Bun.file('scenarios/campaign.json').json();
function duel(){
  const d=structuredClone(campaign);d.domains=['tactics'];d.genesis.seats[1]!.controller='ai';return d;
}
const run=(d:Script,n=12)=>advanceBy(createWorld(d,rules,digest),n,digest);
const events=(s:Session,kind:string)=>s.commits.flatMap(c=>c.events).filter(e=>e.phase==='W4'&&e.kind===kind).map(e=>e.data);
const attacks=(s:Session)=>s.candidate!.orders.filter((i):i is Action=>i.kind==='act'&&i.domain==='tactics'&&i.action==='order');
const rounds=(s:Session)=>events(s,'battleRound') as {attackerLoss:number;defenderLoss:number}[];

test('PLUGIN-001: explicit L0 binding, frozen behavior, independent of provider name and discovery order',async()=>{
  const schema=await Bun.file('protocol/schema/plugin.schema.json').json();
  expect(schema.$defs.ai).toMatchObject({additionalProperties:false,required:['policy'],properties:{policy:{enum:['attack','maintain']}}});
  expect(schema.properties.modules.properties.ai.properties.runtime.const).toBe('declarative');
  expect(rules.lock).toMatchObject({tacticalAI:{policy:'attack'},tacticalAIAdapter:'1.0.0'});
  expect(Object.isFrozen(rules.tacticalAI)).toBe(true);
  expect(compile([...rules.packs].reverse()).manifestHash).toBe(rules.manifestHash);
  expect(()=>recompile({...rules,tacticalAI:{policy:'maintain'}},digest)).toThrow('RULESET_MISMATCH');
  const standard=await loadRuleset('.','standard',digest);
  const unused=compileRuleset([...standard.packs,pack],{id:'trial',plugins:[...standard.orderedPlugins],bindings:standard.bindings},digest);
  expect(unused.manifestHash).toBe(standard.manifestHash);
  expect(unused.lock).not.toHaveProperty('tacticalAIAdapter');
  const renamed={...pack,manifest:{...pack.manifest,id:'otherAI'}};
  const replaced=compile([...others,renamed],{...without,[slot]:'otherAI'});
  expect(advanceBy(createWorld(duel(),replaced,digest),12,digest).state).toEqual(run(duel()).state);
  expect(()=>compile([...rules.packs,renamed])).toThrow();
  expect(()=>compile(rules.packs,without)).toThrow('MISSING_BINDING');
  expect(()=>compile(others)).toThrow('INVALID_BINDING');
  expect(()=>compile([pack],{[slot]:pack.manifest.id})).toThrow('MISSING_BINDING: gameplay.tactics');
});

test('PLUGIN-001: reject malformed, executable, mixed and overprivileged declarations even when unselected',()=>{
  const before=canonical(pack);
  const reject=(p:PluginPack)=>expect(()=>compileRuleset([...others,p],{id:'trial',plugins:others.map(x=>x.manifest.id),bindings:without},digest)).toThrow();
  for(const raw of [null,{},[],{policy:'withdraw'},{policy:'attack',command:100},{policy:'attack',seatId:'observer'}])
    reject({...pack,files:{[entry]:raw}});
  for(const patch of [
    {state:{tier:'L1'}},{state:{tier:'L0',ownedFields:['orders']}},{provides:{[slot]:'1.0.1'}},
    {dependencies:{}},{dependencies:{contracts:{'gameplay.tactics':'2.0.0'}}},
    {modules:{ai:{entry,runtime:'script'}}},{modules:{ai:{entry:'../escape.json',runtime:'declarative'}}},
    {modules:{...pack.manifest.modules,content:{entry:'data.json'}}},
    {capabilities:{read:['unit'],propose:['tactics.order']}},{capabilities:{read:['tacticalSlots'],propose:['battle']}},
  ])reject({...pack,manifest:Object.assign({},pack.manifest,patch)});
  const fake=structuredClone(pack);fake.manifest.modules={content:{entry}};reject(fake);
  expect(canonical(pack)).toBe(before);
});

test('yellow: actual two-sided losses vs maintain and disabled, neutral shares one wallet, reverse and replay match',()=>{
  const {script}=chronicle(rules,[]);
  const disabled=compile(others,without),maintain=compile([...others,{...pack,files:{[entry]:{policy:'maintain'}}}]);
  expect(new Set([disabled,maintain,rules].map(r=>r.manifestHash)).size).toBe(3);
  const off=advanceBy(createWorld(script,disabled,digest),39,digest);
  const idle=advanceBy(createWorld(script,maintain,digest),39,digest);
  expect(idle.state).toEqual(off.state);
  expect(rounds(idle).length).toBeGreaterThan(0);
  expect(rounds(idle).every(r=>!r.attackerLoss&&!r.defenderLoss)).toBe(true);
  expect(events(idle,'accepted')).toEqual([]);
  const active=run(script,39);
  expect(rounds(active).some(r=>r.attackerLoss>0&&r.defenderLoss>0)).toBe(true);
  expect(rounds(active).filter(r=>!r.attackerLoss&&!r.defenderLoss)).toHaveLength(0);
  expect(events(active,'rejected')).toEqual([]);
  expect(events(active,'basicOrderFilled').length).toBeLessThan(events(idle,'basicOrderFilled').length);
  const guards=events(active,'accepted').filter(e=>(e as {seatId:string}).seatId==='neutral');
  expect(guards.length).toBeGreaterThan(0);
  expect(project(active,'neutral').units).toEqual([]);
  for(const c of active.commits){
    const paid=c.events.filter(e=>e.phase==='W4'&&e.kind==='accepted'&&(e.data as {seatId:string}).seatId==='neutral');
    expect(paid.length).toBeLessThanOrEqual(8);
  }
  let reverse=createWorld(script,rules,digest);
  for(let n=0;n<39;n++)reverse=advance(reverse,digest,'reverse');
  expect(reverse.commits.map(c=>c.hash)).toEqual(active.commits.map(c=>c.hash));
  const saved=save(active,digest);
  expect(restore(saved,rules,digest).commits.at(-1)?.hash).toBe(active.commits.at(-1)?.hash);
  expect(()=>restore(saved,maintain,digest)).toThrow('RULESET_MISMATCH');
},15000);

test('BTL-002: paid AI attacks equal the same manual attacks; no extra command or free strike when W0 used the last point',()=>{
  const d=duel();d.intents=[];d.genesis.seats[0]!.controller='ai';
  const auto=run(d),manual=structuredClone(campaign);manual.domains=['tactics'];
  // Keep the W0 issuer and encounter key identical, including derived wounded cohort IDs.
  manual.intents[0]!.intentId='ai.0.0.commander';
  for(const [seatId,unitId,targetUnitId] of [['commander','garrison','raiders'],['observer','raiders','garrison']] as const)
    manual.intents.push({kind:'act',seatId,sequence:1,weekIndex:0,intentId:'strike',domain:'tactics',action:'order',args:{unitId,targetUnitId,operation:'attack'}});
  const human=run(manual);
  // 100 regular spears counter cavalry for 12, 88 survivors reply for 9.
  expect(rounds(auto)).toMatchObject([{attackerLoss:9,defenderLoss:12}]);
  expect(auto.state.units).toEqual(human.state.units);
  expect(auto.state.rosters).toEqual(human.state.rosters);
  expect(auto.state.domains.tactics).toEqual(human.state.domains.tactics);
  expect(auto.state.remaining).toEqual(human.state.remaining);
  expect(events(auto,'accepted')).toHaveLength(2);
  d.genesis.seats[0]!.weeklyActionLimit=1;
  const short=run(d);
  expect(rounds(short)).toMatchObject([{attackerLoss:10,defenderLoss:0}]);
  expect(events(short,'basicOrderFilled')).toMatchObject([{unitId:'garrison',weeklyCost:0,kind:'maintain'}]);
  expect(project(short,'commander').remaining).toBe(0);
});

test('AI-001: no delegation on empty human slot, no impersonation, unauthorized orders cannot block the rightful defender',()=>{
  const d=duel();d.genesis.seats[0]!.controller='human';
  const forged:Action={kind:'act',domain:'tactics',action:'order',seatId:'commander',intentId:'forged',sequence:1,weekIndex:0,
    args:{unitId:'raiders',targetUnitId:'garrison',operation:'hold'}};
  d.intents.push(forged,forged);
  const s=run(d);
  expect(events(s,'rejected')).toEqual([{id:'forged',seatId:'commander',reason:'NOT_AUTHORIZED'}]);
  expect(events(s,'accepted')).toMatchObject([{seatId:'observer',domain:'tactics',action:'order',remaining:2}]);
  expect(events(s,'basicOrderFilled')).toMatchObject([{unitId:'garrison',seatId:'commander',weeklyCost:0}]);
  expect(rounds(s)).toMatchObject([{attackerLoss:10,defenderLoss:0}]);
  expect(run({...d,intents:d.intents.toReversed()}).commits).toEqual(s.commits);
  expect(()=>run({...d,intents:[{...forged,seatId:'observer'}]})).toThrow('AI_SEAT_INPUT');
  d.genesis.seats[1]!.role='minister';
  expect(events(run(d),'accepted')).toEqual([]);
  const shared=duel();shared.genesis.seats.push({...shared.genesis.seats[1]!,id:'second'});
  expect(events(run(shared),'accepted')).toHaveLength(1);
  shared.genesis.seats[1]!.controller='human';
  expect(events(run(shared),'accepted')).toHaveLength(0);
});

test('CLOCK-001: defender first, tie and reply use the actual live wave; the disposable preview never charges W3',()=>{
  for(const recon of [0,1,2]){
    const d=duel();d.genesis.initiative=d.genesis.units.map((u,i)=>({unitId:u.id,recon:i?recon:1,terrainPrep:0,commandPrep:0}));
    const start=run(d,9),before=canonical(start.candidate),second=battleWindow(start.candidate!,2,digest);
    expect(canonical(start.candidate)).toBe(before);
    expect(second.attacks).toHaveLength(recon===1?0:1);
    expect(second.state.remaining.find(x=>x.seatId==='observer')!.points).toBe(recon===0?3:2);
    const w4=advance(start,digest),order=attacks(w4);
    expect(order).toHaveLength(1);
    expect(order[0]!.args).toEqual({unitId:'raiders',targetUnitId:'garrison',operation:'attack'});
    expect(order[0]!.intentId).toBe(`ai.w4.0.${recon===0?2:1}.0`);
    if(recon===2)expect(second.state.units).toEqual(w4.candidate!.state.units);
    expect(advance(restore(save(start,digest),rules,digest),digest).candidate).toEqual(w4.candidate);
  }
  const end=duel();end.genesis.units[1]!.troopCount=end.rosters![1]!.cohorts[0]!.troopCount=1;
  end.intents.push({kind:'act',domain:'tactics',action:'order',seatId:'commander',intentId:'finish',sequence:1,weekIndex:0,
    args:{unitId:'garrison',targetUnitId:'raiders',operation:'attack'}});
  expect(battleWindow(run(end,9).candidate!,2,digest).attacks).toEqual([]);
  expect(project(run(end),'observer').remaining).toBe(3);
});

test('BTL-005/006: advance only if required and passable; no template, command or range bypass',()=>{
  const d=duel();d.genesis.borders![0]!.distance=2;d.rosters![0]!.troopType='crossbow';
  expect(attacks(run(d,10))[0]!.args).toMatchObject({operation:'attack',advance:1});
  d.rosters![1]!.troopType='crossbow';
  expect(attacks(run(d,10))[0]!.args).not.toHaveProperty('advance');
  d.genesis.borders![0]!.terrain='mountain';d.rosters![1]!.troopType='spear';d.rosters![1]!.cohorts[0]!.training=0;
  const blocked=run(d);
  expect(events(blocked,'accepted')).toEqual([]);
  expect(events(blocked,'rejected')).toEqual([]);
  expect(project(blocked,'observer').remaining).toBe(3);
  expect(rounds(blocked)).toMatchObject([{attackerLoss:0,defenderLoss:0}]);
});
