import {expect,test} from 'bun:test';
import {advanceBy,createWorld,restore,save} from '../engine/core/kernel.ts';
import {Room} from '../engine/core/room.ts';
import {canonical} from '../engine/core/canonical.ts';
import {recompile} from '../engine/plugin-host/era.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import {train} from '../engine/rules/service.ts';
import type {Intent} from '../protocol/model.ts';
import type {PluginPack} from '../protocol/plugin.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

const rules=await loadRuleset('.','yellow',digest);
const slot='content.scenario';
const source=rules.packs.find(p=>p.manifest.modules.scenario)!;
const entry=source.manifest.modules.scenario!.entry;
const other=rules.packs.filter(p=>p!==source);
function compile(packs:readonly PluginPack[],bindings=rules.bindings){
  return compileRuleset(packs,{id:'trial',plugins:packs.map(p=>p.manifest.id),bindings},digest);
}

test('PLUGIN-001: scenario can be selected alone, replaced or omitted; its content is locked',async()=>{
  const standard=await loadRuleset('.','standard',digest);
  expect(standard.scenario).toBeUndefined();
  expect(standard.lock).not.toHaveProperty('scenarioAdapter');
  expect(rules.lock).toMatchObject({scenarioAdapter:'1.0.0'});
  expect(recompile(rules,digest).manifestHash).toBe(rules.manifestHash);
  expect(()=>recompile({...rules,scenario:{...rules.scenario!,year:185}},digest)).toThrow('RULESET_MISMATCH');
  expect(()=>chronicle(standard,[])).toThrow('MISSING_BINDING');
  const pack=structuredClone(source);
  const data=structuredClone(rules.scenario!);
  pack.files[entry]={...data,roads:data.roads.map(([a,b])=>[b,a]).reverse()};
  expect(compile([pack,...other].reverse()).manifestHash).toBe(rules.manifestHash);
  expect(compile([source],{[slot]:source.manifest.id}).hooks).toEqual({});
  const first=data.cities[0]!;
  pack.files[entry]={...data,cities:[{...first,trial:{...first.trial,grain:17}},...data.cities.slice(1)]};
  const changed=compile([...other,pack]);
  expect(changed.manifestHash).not.toBe(rules.manifestHash);
  pack.manifest.id='alternative';
  const replacement=compile([...other,pack],{...rules.bindings,[slot]:pack.manifest.id});
  expect(chronicle(replacement,[]).script.genesis.cities[0]!.grain).toBe(17);
  const original=save(createWorld(chronicle(rules,[]).script,rules,digest),digest);
  expect(()=>restore(original,changed,digest)).toThrow('RULESET_MISMATCH');
  expect(()=>compile([source,pack],{[slot]:source.manifest.id})).toThrow();
  expect(()=>compile([source],{})).toThrow('MISSING_BINDING');
  expect(()=>compile(other)).toThrow('INVALID_BINDING');
  expect(()=>compile([{...source,files:{}}])).toThrow('MISSING_FILE');
  expect(()=>compile([{...source,manifest:{...source.manifest,capabilities:{read:['city'],propose:[]}}}],{[slot]:source.manifest.id})).toThrow('CAPABILITY_MISMATCH');
});

test('PLUGIN-001: malformed or disconnected data fail before genesis, with no writes',()=>{
  const data=rules.scenario!,first=data.cities[0]!;
  const city=(patch:object)=>({cities:[{...first,...patch},...data.cities.slice(1)]});
  const trial=(patch:object)=>city({trial:{...first.trial,...patch}});
  for(const patch of [
    {month:13},{intents:[]},city({ownerId:'unknown'}),city({ownerId:'neutral'}),city({appearYear:185}),
    city({name:data.cities[1]!.name}),city({generalId:data.cities[1]!.generalId}),city({populationPersons:-1}),
    trial({x:1161}),trial({y:34}),trial({troops:0}),trial({training:101}),trial({recon:1.5}),trial({exec:'script'}),
    {roads:[...data.roads,[...data.roads[0]!].reverse()]},{roads:data.roads.filter(e=>!e.includes('c1'))},
    {factions:[{...data.factions[0],capital:'c1'},...data.factions.slice(1)]},
  ])expect(()=>compile([{...source,files:{[entry]:{...data,...patch}}}],{[slot]:source.manifest.id})).toThrow();
  expect(Object.isFrozen(first.trial)).toBe(true);
  expect(chronicle(rules,[]).atlas.cities[0]!.name).toBe('襄平');
});

test('WORLD-001: 184.02 source cities, original factions, available commanders and fully equipped garrisons',()=>{
  const {script,atlas,units}=chronicle(rules,['f609','f132']);
  const g=script.genesis;
  expect([atlas.year,atlas.month,atlas.title]).toEqual([184,2,'黄巾之乱']);
  expect(atlas.cities.map(c=>c.id)).toEqual(Array.from({length:60},(_,i)=>`c${i+1}`));
  expect(new Set(atlas.cities.map(c=>c.name)).size).toBe(60);
  expect(g.cities.reduce((n,c)=>n+c.populationPersons!,0)).toBe(8921480);
  // Independent vector from the supplied cities.json: [prefixed ID, name, region, population, forceIn184].
  const rows=rules.scenario!.cities.map(c=>[c.id,c.name,c.region,c.populationPersons,
    c.ownerId===null?null:atlas.factions.find(f=>f.id===c.ownerId)!.name]);
  expect(digest(canonical(rows))).toBe('a08927b9dfd22f8d0808685ebf7c60bf64e2c831fd00b7ba413647bc8b4f275b');
  const owned=(owner:string)=>g.cities.filter(c=>c.ownerId===owner).map(c=>c.id);
  expect(owned('f609')).toEqual(['c4','c6','c7','c8','c17','c19','c20','c21','c41']);
  expect(owned('f132')).toEqual(['c10','c18','c23','c24','c25','c26']);
  expect(owned('neutral')).toHaveLength(38);
  expect(rules.scenario!.cities.filter(c=>c.ownerId===null)).toHaveLength(38);
  expect(atlas.factions.filter(f=>f.playable).map(f=>f.leader)).toEqual(['张角','何进','公孙瓒','刘焉','丁原','孙坚','董卓','马腾','士燮']);
  expect(g.seats.find(s=>s.id==='neutral')).toEqual({id:'neutral',controller:'ai',factionId:'neutral',weeklyActionLimit:8});
  for(const ids of [['f609','f609'],['neutral'],['missing']])expect(()=>chronicle(rules,ids)).toThrow('INVALID_HUMAN_SEATS');
  expect(Room.create(script,rules,digest,0).seatIds.sort()).toEqual(['f132','f609']);
  expect(g.borders!.map(b=>[b.fromCityId,b.toCityId])).toEqual(atlas.roads);
  expect(g.roads.map(r=>[r.from,r.to])).toEqual(atlas.roads);
  expect(new Set(units.map(u=>u.name)).size).toBe(60);
  expect(g.initiative).toHaveLength(60);
  expect(g.units).toHaveLength(60);
  expect(script.rosters).toHaveLength(60);
  for(const c of rules.scenario!.cities){
    const p=rules.register!.find(g=>g.id===c.generalId)!;
    expect([p.name,p.category,p.appearYear]).toEqual([c.general,'史实',c.appearYear]);
    expect(p.deathYear).toBeGreaterThanOrEqual(atlas.year);
    const city=g.cities.find(a=>a.id===c.id)!,unit=g.units.find(u=>u.cityId===c.id)!;
    expect(train(unit,script.rosters!.find(r=>r.unitId===unit.id)!,city,city.gold)).not.toBeNull();
    expect(city.grain).toBeLessThanOrEqual(Math.ceil(unit.troopCount*30/1000)*4);
  }
});

test('WAR-007/010: original Room, Julu attacks Zhongshan, clearance precedes military then legal transfer',()=>{
  const seatId='f609',attackerUnitId='army.c6',targetUnitId='army.c5';
  const {script}=chronicle(rules,[seatId]);
  let room=Room.create(script,rules,digest,0,{durationMs:1});
  room.tick(1);
  const packet={id:'march',op:'submit',windowId:'W0.0',orders:[{kind:'attack',seatId,intentId:'start',weekIndex:0,
    sequence:0,attackerUnitId,targetUnitId,sustain:true,assault:true,pursue:true}]};
  const receipt=room.receive(seatId,packet,1);
  expect(room.receive(seatId,packet,1)).toEqual(receipt);
  let restored=false,taken=0;
  for(let i=0;i<40;i++){
    expect(room.paused).toBe(false);
    const now=room.deadline!-1;
    const view=room.receive(seatId,{op:'view',after:0},now);
    if(!('window' in view)||!view.window)throw Error('missing player window');
    const {windowId,phase,slots}=view.window,weekIndex=view.view.weekIndex;
    const state=room.checkpoint().world.state;
    const control=state.controls.find(c=>c.cityId==='c5')!;
    if(weekIndex===1)expect(state.units.find(u=>u.id===targetUnitId)!.troopCount).toBeLessThan(1350);
    if(weekIndex===2)expect(state.units.find(u=>u.id===targetUnitId)!.troopCount).toBe(0);
    if(control.militaryControlId===seatId&&!taken){
      taken=weekIndex;
      expect(control.legalOwnerId).toBe('neutral');
      expect(control.gateDurability).toBe(0);
    }
    if(weekIndex>=8){expect(control.legalOwnerId).toBe(seatId);break;}
    if(weekIndex===1&&!restored){
      const checkpoint=room.checkpoint();
      room=Room.restore(checkpoint,rules,digest);
      expect(room.checkpoint().checksum).toBe(checkpoint.checksum);
      restored=true;
    }
    if(phase==='W4'){
      const orders:Intent[]=(slots??[]).filter(s=>s.unitId===attackerUnitId).map(({unitId,targetUnitId})=>({
        kind:'act',domain:'tactics',action:'order',seatId,intentId:`strike${i}`,sequence:0,weekIndex,
        args:{operation:'attack',unitId,targetUnitId},
      }));
      room.receive(seatId,{id:`wave${i}`,windowId,op:'submit',orders},now);
    }else room.tick(room.deadline!);
  }
  expect(restored).toBe(true);
  expect(taken).toBe(6);
  expect(room.checkpoint().world.state.weekIndex).toBe(8);
},15000);

test('AI-001/LIFE-007: all AI advances a season, neutral does not win by default',()=>{
  const {script}=chronicle(rules,[]);
  const game=advanceBy(createWorld(script,rules,digest),39*3,digest);
  expect(game.commits).toHaveLength(15);
  expect(game.commits.some(c=>c.events.some(e=>e.kind==='attacked'))).toBe(true);
  expect(game.state.domains.life).toMatchObject({world:{monthId:3,status:'continuing'}});
  expect(game.state.units.filter(u=>u.troopCount>0).length).toBeLessThan(60);
  expect(game.state.controls.filter((c,i)=>c.legalOwnerId!==script.genesis.cities[i]!.ownerId).length).toBeGreaterThan(0);
},15000);

test('WAR-001/AI-001: human attack also gives the AI defender real slots within native locks',()=>{
  const {script}=chronicle(rules,['f609']);
  script.intents.push({kind:'act',domain:'tactics',action:'template',seatId:'f609',intentId:'tpl',weekIndex:0,
    sequence:0,args:{unitId:'army.c6',operation:'attack'}},
  {kind:'attack',seatId:'f609',intentId:'march',weekIndex:0,sequence:1,
    attackerUnitId:'army.c6',targetUnitId:'army.c5',sustain:true,assault:true,pursue:true});
  const game=advanceBy(createWorld(script,rules,digest),14,digest);
  expect(game.state.units.find(u=>u.id==='army.c5')!.troopCount).toBeLessThan(1350);
  expect(game.state.units.find(u=>u.id==='army.c6')!.troopCount).toBeLessThan(6400);
  expect(game.state.encounters.some(e=>e.attackerUnitId==='army.c6'&&e.targetUnitId==='army.c5')).toBe(true);
},15000);
