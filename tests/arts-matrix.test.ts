import {expect,test} from 'bun:test';
import type {Action,Context,Frame,TacticalLock,TacticalProfile} from '../protocol/domain.ts';
import type {Border,Roster,Script,TroopType} from '../protocol/model.ts';
import {artNames,eraArt,settleArts} from '../engine/rules/era-arts.ts';
import {fightRound,startEncounter} from '../engine/rules/battle.ts';
import {components} from '../engine/rules/formation.ts';
import {resolveTechnique,tactics,wavePlan} from '../engine/rules/tactics.ts';
import {closeVolley} from '../engine/rules/mentorship.ts';

const source:Script=await Bun.file('scenarios/campaign.json').json();
const register:{tactic:string}[]=await Bun.file('plugins/han-register/register.json').json();
const names=[...new Set(register.map(p=>p.tactic))].sort();
test('原表原名全覆盖；非战法、伪造后缀不能套用强攻',()=>{
  expect(names).toHaveLength(142);
  expect([...artNames].sort()).toEqual(names);
  for(const name of ['','攻击命令甲','constructor','威风'])expect(()=>eraArt(name,75,70,70)).toThrow('UNKNOWN_ERA_ART');
});

type Line={arms:TroopType[];n:number;morale:number;training:number;wounded?:boolean};
const line=(arms:TroopType[],morale=60,n=1000,training=50,wounded=false):Line=>({arms,n,morale,training,wounded});
const foot=line(['spear']),horse=line(['cavalry']),pike=line(['halberd']),bow=line(['crossbow'],60,1000,80);
const green=line(['spear','crossbow'],42,1500,20,true),strong=line(['cavalry','halberd'],92,1800,85,true);
type Trial=[Line,Line,NonNullable<Border['terrain']>,('attack'|'hold'|'guard')?,boolean?];
const trials:Trial[]=[
  [strong,horse,'plain','hold'],[line(['spear'],70),horse,'plain'],[foot,horse,'plain'],[horse,pike,'plain'],[pike,foot,'plain'],[foot,bow,'plain'],[horse,foot,'forest'],
  [pike,horse,'street'],[bow,green,'mountain'],[green,strong,'forest'],[strong,green,'plain'],[strong,strong,'street'],
  [line(['spear','crossbow'],74,1200,80),foot,'forest'],[foot,strong,'plain'],[foot,green,'mountain'],
  [foot,horse,'plain','hold'],[strong,pike,'forest','hold'],[bow,strong,'forest','hold'],[green,foot,'street','hold'],
  [strong,bow,'plain','guard'],[line(['spear'],85),bow,'plain','guard'],[foot,foot,'plain','guard'],[foot,horse,'mountain','guard'],[bow,pike,'plain','guard'],[horse,foot,'forest','guard'],
  [green,horse,'plain','attack',true],[pike,strong,'plain','attack',true],[bow,green,'forest','attack',true],
];
function roster(unitId:string,l:Line):Roster{
  const cohorts:Roster['cohorts']=l.arms.map(troopType=>({id:`${unitId}.${troopType}`,status:'active',
    troopType,troopCount:l.n/l.arms.length,training:l.training,battleCount:0}));
  if(l.wounded)cohorts.push({id:`${unitId}.hurt`,status:'wounded',troopCount:50,training:50,battleCount:0});
  return {unitId,troopType:l.arms[0]!,cohorts,dead:0};
}

// Same aptitude, stats, and order for every name. No expected result is derived
// from a name, tags, activation cost, internal modifier values or display text.
function duel(name:string,[own,enemy,terrain,response='attack',continuing=false]:Trial){
  const art=eraArt(name,75,70,70);
  const mine=art.effect==='volley'?{...own,arms:own.arms.length>1?['crossbow' as const,'spear' as const]:['crossbow' as const],training:80}:own;
  const world:Frame={...source.genesis,weekIndex:0,rosters:[],remaining:[],letters:{},
    controls:source.genesis.cities.map(c=>({cityId:c.id,militaryControlId:c.ownerId,administrationId:c.ownerId,
      legalOwnerId:c.ownerId,gateDurability:0,resistanceLeft:null})),
    units:source.genesis.units.map((u,i)=>({...u,troopCount:i?enemy.n:mine.n,morale:i?enemy.morale:mine.morale})),
    borders:[{...source.genesis.borders![0]!,terrain,distance:1}]};
  const attacker=world.units[0]!,defender=world.units[1]!,unitId=attacker.id,targetUnitId=defender.id;
  const attackerRoster=roster(unitId,mine),defenderRoster=roster(targetUnitId,enemy);
  world.rosters=[attackerRoster,defenderRoster];
  const lock:TacticalLock={battleId:'duel',attackerUnitId:unitId,targetUnitId,order:'simultaneous'};
  const p:TacticalProfile={unitId,command:40,aptitude:{},techniques:[{...art,name,id:'art',atom:'damage',slot:1,troopType:attackerRoster.troopType}]};
  const ctx:Context={phase:'W4',weekIndex:0,actor:world.seats[0]!,world,orders:[],events:[],lockedIds:[],besiegedIds:[],hungryIds:[],
    states:{sideWave:1,battleLocks:[lock],tacticalProfile:id=>id===unitId?p:undefined}};
  const request:Action={kind:'act',domain:'tactics',action:'order',seatId:ctx.actor!.id,intentId:'art',weekIndex:0,sequence:0,
    args:{unitId,targetUnitId,operation:'technique',techniqueId:'art'}};
  const state=tactics.init(world);
  if(continuing)state.reports.push({...lock,weekIndex:0,round:1,distance:1,result:'continues',attackerLoss:1,defenderLoss:1});
  const reject=tactics.apply(state,ctx,request).reject;
  if(reject)throw Error(`${name} ${reject}`);
  tactics.apply(state,ctx,null);
  const tactical=wavePlan(state,lock.battleId)!.tactical;
  tactical.defender=response==='guard'?{move:{defense:500},powerPermille:0,commandCost:20}: {hold:response==='hold'};
  const fight={...lock,terrain,attacker,defender,attackerRoster,defenderRoster,
    coefficients:{baseDamagePermille:100,deadPermille:300,woundedPermille:700}};
  const encounter=startEncounter(lock.battleId,unitId,targetUnitId);
  if(continuing)encounter.round=1;
  function run(panel:typeof tactical){
    const result=fightRound({...fight,tactical:panel},encounter);
    const o=settleArts(result.outcome,panel);
    return {cost:o.attackerCommandSpent,values:[o.attackerLoss,o.defenderLoss,o.attackerUnit.morale,o.defenderUnit.morale]};
  }
  const actual=run(tactical);
  if(actual.cost!==art.commandCost)throw Error(`${name} missing charge`);
  const baseline=run({...tactical,attacker:{powerPermille:art.powerPermille,
    ...(art.effect==='volley'?{effect:'volley' as const,arrowLine:true}:{})}});
  // Only directions, not magnitudes: +10 and +20 in the same circumstances
  // are deliberately indistinguishable. Also distinguish hit vs non-attack.
  const vector=[Math.sign(actual.values[1]!),Math.sign(actual.values[2]!-own.morale),...actual.values.map((v,i)=>Math.sign(v-baseline.values[i]!))];
  if(terrain==='plain'&&enemy===horse&&own===foot&&response==='attack'){
    expect(resolveTechnique({...p,command:art.commandCost-1},'art',components(attackerRoster),1)).toBe('INSUFFICIENT_COMMAND');
    expect(tactics.apply(state,ctx,request).reject).toBe('UNIT_BUSY');
    expect(art.hint.length).toBeGreaterThan(5);
    if(art.effect==='volley')expect(closeVolley(attackerRoster)).toBeTrue();
    if(art.effect==='volley'||!art.phases.includes(2)){
      expect(resolveTechnique(p,'art',components(attackerRoster),1,2)).toBe('OPENING_REQUIRED');
    }
  }
  return vector;
}

test('142 名逐一经 W4 预检、预留、接触、伤亡、战末；仅取实际变化方向仍两两可辨',()=>{
  const groups=Map.groupBy(names,name=>JSON.stringify(trials.map(t=>duel(name,t))));
  expect([...groups.values()].filter(rows=>rows.length>1)).toEqual([]);
},15000);
