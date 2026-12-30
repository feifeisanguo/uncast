// W4 border skirmish: one ordered strike and one possible reply; no pursuit or occupation here.
import type {Roster,Unit} from '../../protocol/model.ts';
import {canonical,compare} from '../core/canonical.ts';
import {components,contactMorale,type Component,type Field} from './formation.ts';
import {creditBatches,gradeOf,formationDamage,transferLoss,verifyRoster,zeroCarry,type DamageCarry} from './roster.ts';
export interface BattleCoefficients {baseDamagePermille:number;deadPermille:number;woundedPermille:number}
export interface BattleFight extends Field {
  order?:'attacker'|'defender'|'simultaneous';
  battleId:string;attacker:Unit;attackerRoster:Roster;defender:Unit;defenderRoster:Roster;coefficients:BattleCoefficients;
  // An explicitly coordinated, single-week ordinary attack. The first slot is the reply target.
  support?:readonly {unit:Unit;roster:Roster}[];
}
export interface BattleOutcome {
  battleId:string;attackerUnitId:string;defenderUnitId:string;
  attackerTroopsBefore:number;defenderTroopsBefore:number;attackerTroopsAfter:number;defenderTroopsAfter:number;
  defenderLoss:number;defenderDead:number;defenderWounded:number;attackerLoss:number;attackerDead:number;attackerWounded:number;
  attackerGradeBefore:ReturnType<typeof gradeOf>;defenderGradeBefore:ReturnType<typeof gradeOf>;
  attackerGradeAfter:ReturnType<typeof gradeOf>;defenderGradeAfter:ReturnType<typeof gradeOf>;
  attacker:Roster;defender:Roster;attackerUnit:Unit;defenderUnit:Unit;
  attackerCommandSpent?:number;defenderCommandSpent?:number;
  strikes?:{unitId:string;loss:number;dead:number;wounded:number}[];
  supportRosters?:Roster[];
}
// Authoritative state only: neither the directional pools nor batch IDs belong in a battle report.
export interface Encounter {
  battleId:string;attackerUnitId:string;targetUnitId:string;round:number;
  attackCarry:DamageCarry;replyCarry:DamageCarry;pendingBatchIds:string[];
}
export function startEncounter(battleId:string,attackerUnitId:string,targetUnitId:string):Encounter {
  return {battleId,attackerUnitId,targetUnitId,round:0,attackCarry:zeroCarry(),replyCarry:zeroCarry(),pendingBatchIds:[]};
}
export function fightRound(f:BattleFight,encounter:Encounter):{outcome:BattleOutcome;encounter:Encounter} {
  return openRound(f,encounter).finish();
}
// The continuation is local to W4. A later wave can supply its own action, never
// change the opening action, the pre-hit grades or the directional carry pools.
export function openRound(f:BattleFight,encounter:Encounter){
  const {battleId,coefficients:k,order='attacker'}=f;
  if(f.support?.length&&f.order!==undefined)throw Error('INVALID_COORDINATION');
  if(battleId!==encounter.battleId||f.attacker.id!==encounter.attackerUnitId||f.defender.id!==encounter.targetUnitId)throw Error('ENCOUNTER_MISMATCH');
  if(!Number.isSafeInteger(encounter.round)||encounter.round<0||encounter.round>=30)throw Error('ENCOUNTER_ROUND_LIMIT');
  if(k.deadPermille+k.woundedPermille!==1000||k.deadPermille<0||k.woundedPermille<0||k.baseDamagePermille<1)throw Error('BATTLE_CASUALTY_RATES');
  verifyRoster(f.attacker,f.attackerRoster);verifyRoster(f.defender,f.defenderRoster);
  const agb=gradeOf(f.attackerRoster),dgb=gradeOf(f.defenderRoster);
  if(!agb||!dgb)throw Error('NO_ACTIVE_TROOPS');
  const round=encounter.round+1,pending=new Set(encounter.pendingBatchIds);
  // Legacy callers retain their cohort order. Typed rosters also canonicalize direct (non-kernel) calls.
  const typed=[f.attackerRoster,f.defenderRoster].some(r=>r.cohorts.some(c=>c.troopType!==undefined));
  const ordered=(r:Roster)=>typed?{...r,cohorts:r.cohorts.toSorted((a,b)=>compare(a.id,b.id))}:r;
  const ar=ordered(f.attackerRoster),dr=ordered(f.defenderRoster);
  const ap=components(ar),dp=components(dr);
  const tactics=f.tactical?structuredClone(f.tactical):undefined;
  let field:Field=tactics?{...f,tactical:tactics,distance:tactics.distance}:f;
  function approach(attack:boolean,reply:boolean,actors:Component[]){
    if(!tactics||field.distance!==2)return;
    const moving=attack?tactics.attacker:tactics.defender;
    if(!moving.advance)return;
    field={...field,distance:1};
    if(actors.some(p=>p.id==='cavalry'))(attack?tactics.defender:tactics.attacker).charged=true;
    if(reply)tactics.distance=1;
  }
  if(order!=='defender')approach(true,false,ap);
  if(order!=='attacker')approach(false,false,dp);
  const attacker=contactMorale(f.attacker,ap,field,tactics?.attacker);
  const defender=contactMorale(f.defender,dp,field,tactics?.defender);
  const spent:Pick<BattleOutcome,'attackerCommandSpent'|'defenderCommandSpent'>={};
  function strike(actor:Unit,actors:Component[],target:Unit,roster:Roster,targets:Component[],carry:DamageCarry,targetIsDefender:boolean){
    // Routing units have no ordinary attack or target slot; the exit step owns their remaining troops.
    if(!actor.troopCount||!actor.morale||!target.morale)return {unit:target,roster,loss:0,dead:0,wounded:0,carry:zeroCarry()};
    const side=targetIsDefender?tactics?.attacker:tactics?.defender;
    if(side?.hold)return {unit:target,roster,loss:0,dead:0,wounded:0,carry};
    if(side?.commandCost)spent[targetIsDefender?'attackerCommandSpent':'defenderCommandSpent']=side.commandCost;
    const {loss,carry:next,weights,contributors}=formationDamage(actors,targets,actor.morale,target.morale,k.baseDamagePermille,carry,field,targetIsDefender);
    if(!loss)return {loss,carry:next,unit:target,roster,dead:0,wounded:0};
    const hitId=f.support?.length?canonical([battleId,actor.id]):battleId;
    const impact=transferLoss(target,roster,loss,hitId,k.deadPermille,k.woundedPermille,round,weights);
    for(const id of contributors)pending.add(id);
    for(const id of impact.affected)pending.add(id);
    return {loss,carry:next,...impact};
  }
  const unhit=(unit:Unit,roster:Roster,carry:DamageCarry)=>({unit,roster,carry,loss:0,dead:0,wounded:0});
  // A tie reads both original armies, even if either blow wipes its target.
  const a=order==='attacker'?unhit(attacker,ar,encounter.replyCarry):strike(defender,dp,attacker,ar,ap,encounter.replyCarry,false);
  let d=order==='defender'?unhit(defender,dr,encounter.attackCarry):strike(attacker,ap,defender,dr,dp,encounter.attackCarry,true);
  const strikes:NonNullable<BattleOutcome['strikes']>=[{unitId:attacker.id,loss:d.loss,dead:d.dead,wounded:d.wounded}];
  const support=[...f.support??[]].sort((a,b)=>compare(a.unit.id,b.unit.id));
  if(support.length){
    if(round!==1||tactics||field.distance===2||!attacker.forceId||!attacker.morale||!defender.morale)throw Error('INVALID_COORDINATION');
    let previousId=attacker.id;
    for(const {unit,roster} of support){
      verifyRoster(unit,roster);
      if(compare(previousId,unit.id)>=0||unit.cityId!==attacker.cityId||unit.ownerId!==attacker.ownerId||
        unit.forceId!==attacker.forceId||!unit.morale||!unit.troopCount||components(roster).some(p=>p.id==='crossbow'))throw Error('INVALID_COORDINATION');
      previousId=unit.id;
      if(!d.unit.troopCount)continue;
      const hit=strike(unit,components(roster),d.unit,d.roster,components(d.roster,dp),d.carry,true);
      strikes.push({unitId:unit.id,loss:hit.loss,dead:hit.dead,wounded:hit.wounded});
      d={...hit,loss:d.loss+hit.loss,dead:d.dead+hit.dead,wounded:d.wounded+hit.wounded};
    }
  }
  const reply=order!=='simultaneous'&&!!(a.unit.troopCount&&a.unit.morale&&d.unit.troopCount&&d.unit.morale);
  return {attacker:a.unit,attackerRoster:a.roster,defender:d.unit,defenderRoster:d.roster,distance:field.distance,reply,finish};

  function finish(side?:NonNullable<Field['tactical']>['attacker']){
    if(reply){
      const attack=order==='defender',actor=attack?a:d,target=attack?d:a;
      const actors=components(actor.roster,attack?ap:dp),targets=attack?dp:ap;
      if(tactics&&side)tactics[attack?'attacker':'defender']=side;
      if(field.distance===2&&tactics?.[attack?'attacker':'defender'].advance){
        approach(attack,true,actors);
        a.unit=contactMorale(a.unit,attack?actors:targets,field,tactics.attacker);
        d.unit=contactMorale(d.unit,attack?targets:actors,field,tactics.defender);
      }
      Object.assign(target,strike(actor.unit,actors,target.unit,target.roster,targets,target.carry,attack));
    }
    verifyRoster(a.unit,a.roster);verifyRoster(d.unit,d.roster);
    const outcome:BattleOutcome={...spent,battleId,attackerUnitId:f.attacker.id,defenderUnitId:f.defender.id,
      attackerTroopsBefore:f.attacker.troopCount,defenderTroopsBefore:f.defender.troopCount,
      attackerTroopsAfter:a.unit.troopCount,defenderTroopsAfter:d.unit.troopCount,
      defenderLoss:d.loss,defenderDead:d.dead,defenderWounded:d.wounded,attackerLoss:a.loss,attackerDead:a.dead,attackerWounded:a.wounded,
      attackerGradeBefore:agb,defenderGradeBefore:dgb,attackerGradeAfter:gradeOf(a.roster),defenderGradeAfter:gradeOf(d.roster),
      attacker:a.roster,defender:d.roster,attackerUnit:a.unit,defenderUnit:d.unit};
    if(support.length){
      outcome.strikes=strikes;
      outcome.supportRosters=support.map(x=>creditBatches(x.roster,pending));
    }
    const pendingBatchIds=[...a.roster.cohorts,...d.roster.cohorts].map(c=>c.id).filter(id=>pending.has(id)).sort(compare);
    const ended=round===30||!a.unit.troopCount||!d.unit.troopCount;
    return {outcome,encounter:{...encounter,round,attackCarry:ended?zeroCarry():d.carry,replyCarry:ended?zeroCarry():a.carry,pendingBatchIds}};
  }
}
// W6 consumes the encounter once, after W5 has removed deserters and moved routed batches.
export function finishEncounter(encounter:Encounter,rosters:readonly Roster[]):Roster[] {
  const pending=new Set(encounter.pendingBatchIds);
  return rosters.map(r=>r.unitId===encounter.attackerUnitId||r.unitId===encounter.targetUnitId?creditBatches(r,pending):r);
}
export function fightBattle(f:BattleFight):BattleOutcome {
  return creditRound(fightRound(f,startEncounter(f.battleId,f.attacker.id,f.defender.id)));
}
export function creditRound({outcome,encounter}:ReturnType<typeof fightRound>):BattleOutcome {
  const credited=finishEncounter(encounter,[outcome.attacker,outcome.defender]);
  const attacker=credited[0]!,defender=credited[1]!;
  return {...outcome,attacker,defender,attackerGradeAfter:gradeOf(attacker),defenderGradeAfter:gradeOf(defender)};
}
