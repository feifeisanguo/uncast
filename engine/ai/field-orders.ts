import type {Action} from '../../protocol/domain.ts';
import type {TacticalAI} from '../../protocol/plugin.ts';
import {specs} from '../../protocol/domains/tactics.ts';
import {compare} from '../core/canonical.ts';

// Only the host can offer an attack. The selector sees one seat's legal
// choices, not the battle locks, combatants, other orders or world state.
export type AttackSlot=Readonly<{unitId:string;targetUnitId:string;operation:'attack';advance?:1}>;
export function fieldOrder(seatId:string,weekIndex:number,wave:1|2,sequence:number,args:AttackSlot):Action{
  return {kind:'act',domain:'tactics',action:'order',seatId,weekIndex,sequence,
    intentId:`ai.w4.${weekIndex}.${wave}.${sequence}`,args};
}
export function fieldOrders(rule:TacticalAI,points:number,slots:readonly AttackSlot[]):AttackSlot[]{
  if(rule.policy!=='attack')return [];
  const chosen:AttackSlot[]=[];
  for(const slot of slots.toSorted((a,b)=>compare(a.unitId,b.unitId))){
    if(points<specs.order.wal)break;
    if(chosen.at(-1)?.unitId===slot.unitId)continue;
    chosen.push(slot);
    points-=specs.order.wal;
  }
  return chosen;
}
