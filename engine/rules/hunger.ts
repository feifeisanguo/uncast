import type {Ration,Roster,Unit} from '../../protocol/model.ts';
import {components,spiritDelta} from './formation.ts';

// WAR-003 / BTL-009: one effect per unit and week, not per battle or ration line.
// The W2 share owns eligibility (a rounded-up child of a short line can be paid in full).
export interface HungerReceipt {
  weekIndex:number;unitId:string;needMilli:number;paidMilli:number;
  due:number;applied:number;morale:number;
}
interface SupplyWindow {
  state:{weekIndex:number;units:readonly Unit[];rosters:readonly Roster[];domains:Readonly<Record<string,unknown>>;
    assaults:readonly {attackerUnitId:string}[]};
  attacks:readonly {attackerUnitId:string;targetUnitId:string;formationIds?:readonly string[]}[];
  lanes:readonly {ration?:Ration}[];
  coefficients:{hungerLoss?:number};
}

function loss(roster:Roster|undefined,base:number):number {
  // Legacy garrisons without a service ledger have no quality modifier.
  return roster?Math.abs(spiritDelta(components(roster),-base)):base;
}

// Safe for W3 window selection. Only the W4 host applies these proposals.
// Without the tactics trial, freeze the same opening grade but retain the historical W5 debit.
export function previewHunger({state,attacks,lanes,coefficients}:SupplyWindow):HungerReceipt[] {
  const engaged=new Set(attacks.flatMap(a=>[...(a.formationIds??[a.attackerUnitId]),a.targetUnitId]));
  for(const a of state.assaults)engaged.add(a.attackerUnitId);
  if(!engaged.size)return [];
  const shares=new Map(lanes.flatMap(l=>l.ration!.shares.map(s=>[s.id,s] as const)));
  const rosters=new Map(state.rosters.map(r=>[r.unitId,r]));
  const receipts:HungerReceipt[]=[];
  for(const u of state.units){
    if(!engaged.has(u.id)||!u.troopCount)continue;
    const share=shares.get(u.id);
    if(!share)throw Error('RATION_MISMATCH');
    if(!share.hungry)continue;
    const due=loss(rosters.get(u.id),coefficients.hungerLoss!);
    const applied=state.domains.tactics?Math.min(u.morale,due):0;
    receipts.push({weekIndex:state.weekIndex,unitId:u.id,needMilli:share.needMilli,paidMilli:share.paidMilli,
      due,applied,morale:u.morale-applied});
  }
  return receipts;
}

// WAR-008: never infer the debit from current morale or recalculate a combatant's
// grade after hits or service credit. Unengaged troops first settle here.
export function remainingHunger(weekIndex:number,receipts:readonly HungerReceipt[],rosters:readonly Roster[],base:number){
  const byUnit=new Map<string,number>();
  for(const receipt of receipts){
    if(receipt.weekIndex!==weekIndex||byUnit.has(receipt.unitId))throw Error('INVALID_HUNGER_RECEIPT');
    byUnit.set(receipt.unitId,Math.max(0,receipt.due-receipt.applied));
  }
  const service=new Map(rosters.map(r=>[r.unitId,r]));
  return (unit:Unit)=>byUnit.get(unit.id)??loss(service.get(unit.id),base);
}
