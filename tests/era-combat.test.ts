import {expect,test} from 'bun:test';
import {advance,advanceBy,createWorld,schedule} from '../engine/core/kernel.ts';
import {battleWindow} from '../engine/core/waves.ts';
import {compileRuleset} from '../engine/plugin-host/compiler.ts';
import {eraStrength} from '../engine/rules/era-combat.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import historical from '../presets/historical.json';
import {chronicle} from '../simulator/chronicle.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

const rules=await loadRuleset('.','historical',digest);
const yellow=await loadRuleset('.','yellow',digest);
const army=(city:string)=>'army.'+city;

// Same regular spearmen on three independent fronts. Research, purchase and
// orders go through the normal windows; no manufactured private economy state.
function play(lock:CompiledRuleset,armed:boolean,{reverse=false,drill=false,tied=false}={}){
  const {script}=chronicle(lock,lock.scenario!.factions.filter(f=>f.playable).map(f=>f.id));
  const unit=(city:string)=>script.genesis.units.find(u=>u.cityId===city)!;
  const owner=(city:string)=>unit(city).ownerId;
  if(armed){
    for(const [cityId,gearId,nodeId] of [['c19','skiff','boat1'],['c17','skiff','boat1'],['c10','hillGuard','hill1']] as const){
      const seatId=owner(cityId);
      if(cityId!=='c17')script.intents.push({kind:'act',domain:'economy',action:'study',seatId,weekIndex:0,
        sequence:0,intentId:'study.'+nodeId,args:{nodeId,method:'original'}});
      script.intents.push({kind:'act',domain:'economy',action:'equip',seatId,weekIndex:4,
        sequence:cityId==='c17'?1:0,intentId:'equip.'+cityId,args:{unitId:army(cityId),cityId,gearId}});
    }
  }
  const fronts=[['c19','c14','c14'],['c17','c18','c17'],[tied?'c9':'c8','c10','c8']] as const;
  for(const [i,[a,b,first]] of fronts.entries()){
    const sequence=2+3*i;
    script.intents.push({kind:'attack',seatId:owner(a),weekIndex:5,sequence,intentId:'fight.'+a,
      attackerUnitId:army(a),targetUnitId:army(b),sustain:true});
    for(const city of [a,b]){
      const unitId=army(city),targetUnitId=army(city===a?b:a);
      Object.assign(unit(city),{troopCount:1000,morale:60});
      const roster=script.rosters!.find(r=>r.unitId===unitId)!;
      roster.troopType='spear';Object.assign(roster.cohorts[0]!,{troopCount:1000,training:50,battleCount:0});
      Object.assign(script.genesis.initiative!.find(p=>p.unitId===unitId)!,{recon:!tied&&city===first?1:0,terrainPrep:0,commandPrep:0});
      const technique=drill&&city==='c19';
      script.intents.push({kind:'act',domain:'tactics',action:'order',seatId:owner(city),weekIndex:5,
        sequence:sequence+1,intentId:'act.'+city,args:{unitId,targetUnitId,operation:technique?'technique':'attack',
          ...(technique?{techniqueId:'drill'}:{})}});
    }
  }
  if(reverse)script.intents.reverse();
  const w3=advanceBy(createWorld(script,lock,digest),schedule.length+schedule.indexOf('W4')+7,digest);
  const preview=battleWindow(w3.candidate!,2,digest);
  let world=w3;
  for(let i=0;i<3;i++)world=advance(world,digest,reverse?'reverse':'forward');
  const events=world.commits.flatMap(c=>c.events);
  expect(events.filter(e=>e.kind==='rejected')).toEqual([]);
  expect(events.filter(e=>e.kind==='gearEquipped')).toHaveLength(armed?3:0);
  const rounds=events.filter(e=>e.kind==='battleRound').map(e=>e.data);
  expect(rounds).toHaveLength(3);
  return {rounds,commit:world.commits.at(-1),preview:preview.state.units.find(u=>u.id===army('c19'))!.troopCount};
}

test('BTL-001/010: no equipment preserves yellow outcomes, including the reply preview',()=>{
  const legacy=play(yellow,false),plain=play(rules,false);
  expect(legacy.preview).toBe(900);
  expect(plain.rounds).toEqual(legacy.rounds);
  expect(plain.rounds).toMatchObject([{attackerLoss:90,defenderLoss:100},{attackerLoss:100,defenderLoss:90},{attackerLoss:90,defenderLoss:100}]);
});

test('BTL-008: reverse water edge, adjacent land and pass; both sides can defend then reply',()=>{
  const actual=play(rules,true);
  expect(actual.preview).toBe(904);
  expect(actual.rounds).toMatchObject([
    {attackerUnitId:'army.c17',attackerLoss:90,defenderLoss:100},
    {attackerUnitId:'army.c19',attackerLoss:96,defenderLoss:94},
    {attackerUnitId:'army.c8',attackerLoss:94,defenderLoss:96},
  ]);
  expect(play(rules,true,{reverse:true}).commit).toEqual(actual.commit);
});

test('BTL-001/008: tied water strikes use pre-hit armies; hill guard has no benefit on land',()=>{
  expect(play(rules,true,{tied:true}).rounds).toMatchObject([
    {attackerUnitId:'army.c17',attackerLoss:100,defenderLoss:100},
    {attackerUnitId:'army.c19',attackerLoss:96,defenderLoss:104},
    {attackerUnitId:'army.c9',attackerLoss:100,defenderLoss:100},
  ]);
});

test('BTL-008: trial ford applies fleet once; second-wave drill retains command cost and power',()=>{
  const scenario=rules.scenario!;
  const roadKinds=scenario.roadKinds!.map(([a,b,k])=>[a,b,a==='c17'&&b==='c18'?'ford':k]);
  const packs=rules.packs.map(p=>p.manifest.modules.scenario?{manifest:p.manifest,
    files:{[p.manifest.modules.scenario.entry]:{...scenario,roadKinds}}}:p);
  const trial=compileRuleset(packs,historical,digest);
  expect(play(trial,true,{drill:true}).rounds).toMatchObject([
    {attackerUnitId:'army.c17',attackerLoss:86,defenderLoss:104},
    {attackerUnitId:'army.c19',attackerCommandSpent:20,attackerLoss:96,defenderLoss:113},
    {attackerUnitId:'army.c8',attackerLoss:94,defenderLoss:96},
  ]);
});

test('BTL-008: same army carries two distinct slots, only matching training counts',()=>{
  const gear=(id:string)=>rules.era!.gear.find(g=>g.id===id)!;
  const both={fleet:gear('towerShip'),special:gear('xiandeng')};
  expect(eraStrength('ford',both)).toBe(26);
  expect(eraStrength('water',both)).toBe(15);
  expect(eraStrength('land',both)).toBe(0);
  expect(eraStrength('pass',both)).toBe(0);
});
