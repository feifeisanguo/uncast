import {compare} from '../core/canonical.ts';
import type {BattleOutcome} from '../rules/battle.ts';

// Received losses and outgoing strikes describe the same people. Only the
// former are casualty receipts; never add the two lists or credit a roster here.
type Loss={unitId:string;loss:number;dead?:number;wounded?:number;troopCount?:number};
type Strike=NonNullable<BattleOutcome['strikes']>[number];
export type BattleFacts={losses:Loss[];contributions:Strike[]};

function count(value:unknown):value is number {
  return typeof value==='number' && Number.isSafeInteger(value) && value>=0 && !Object.is(value,-0);
}

// Older notices may contain only the personal loss fields. They are not proof
// of an outgoing strike. Bind each new receipt to its own W4 roster by ID.
export function battleFacts(outcome:Readonly<Partial<BattleOutcome>>):BattleFacts {
  const losses:Loss[]=[],contributions:Strike[]=[];
  function received(side:'attacker'|'defender'){
    const unitId=outcome[`${side}UnitId`],loss=outcome[`${side}Loss`];
    if(typeof unitId!=='string'||!unitId||!count(loss))return;
    const row:Loss={unitId,loss};
    const dead=outcome[`${side}Dead`],wounded=outcome[`${side}Wounded`],after=outcome[`${side}TroopsAfter`];
    if(count(dead))row.dead=dead;
    if(count(wounded))row.wounded=wounded;
    if(count(after))row.troopCount=after;
    losses.push(row);
    return row;
  }
  const attacker=received('attacker'),defender=received('defender');
  if(!attacker||!defender||attacker.unitId===defender.unitId||
     outcome.attacker?.unitId!==attacker.unitId||outcome.defender?.unitId!==defender.unitId)return {losses,contributions};

  function contribution(unitId:string,{loss,dead,wounded}:Omit<Loss,'unitId'>){
    if(count(loss)&&count(dead)&&count(wounded)&&dead+wounded===loss)contributions.push({unitId,loss,dead,wounded});
  }
  const {strikes,supportRosters}=outcome;
  if(strikes===undefined&&supportRosters===undefined){
    contribution(attacker.unitId,defender);
  }else if(Array.isArray(strikes)&&Array.isArray(supportRosters)){
    // The target may have left before some reserved slots. Only strikes are
    // evidence of an action; the lead never inherits the target's total loss.
    const eligible=new Set(supportRosters.map(r=>r?.unitId));
    eligible.add(attacker.unitId);
    eligible.delete(defender.unitId);
    for(const hit of strikes){
      if(typeof hit?.unitId==='string'&&eligible.delete(hit.unitId))contribution(hit.unitId,hit);
    }
  }
  // The one possible reply targets the lead, not the entire formation.
  contribution(defender.unitId,attacker);
  contributions.sort((a,b)=>compare(a.unitId,b.unitId));
  return {losses,contributions};
}
