import type {Genesis,Intent,Phase,Ration,Roster,Shipment} from '../../protocol/model.ts';
import type {CompiledRuleset,Hook} from '../../protocol/plugin.ts';
import type {Visibility} from './visibility.ts';
import type {States} from './modules.ts';
import type {Custody} from '../rules/service.ts';
import type {Control} from '../rules/conquest.ts';
import type {CourtState} from '../rules/court.ts';
import type {MusterLock} from '../rules/muster.ts';
import type {HungerReceipt} from '../rules/hunger.ts';
import type {Encounter} from '../rules/battle.ts';
import type {CareOrder} from '../rules/recovery.ts';
import type {PluginState} from '../plugin-host/counters.ts';
import type {battleOrder} from '../rules/initiative.ts';

export type JournalEvent={phase:Phase;ledger:'material'|'authority'|'information'|'relationship';kind:string;source:string;data:unknown};
export interface Commit {kind:'week'|'month'; period:number; prevHash:string; stateHash:string; inputHash:string; events:JournalEvent[]; weekRefs:string[]; hash:string}
export interface Balance {food:number;gold:number;people:number}
interface OutputPlan {cityId:string;grain:number[];gold:number[]}
// Only binding, current grants and cursors belong in an active snapshot.
export interface VisibilityHead {
  public:{length:number};
  inboxes:Omit<Visibility['inboxes'][number],'pages'>[];
}
export function visibilityHead(history:Visibility):VisibilityHead {
  return {public:{length:history.public.length},inboxes:history.inboxes.map(({pages,...head})=>head)};
}
export interface Snapshot extends Genesis {
  mapVersion:number;accessVersion:number;passage:string[];
  domains:States;aiMemory:States;visibility:VisibilityHead;revoked:string[];pendingAccess:string[];
  weekIndex:number; shipments:(Shipment & {ownerId:string;seatId:string})[]; plans:OutputPlan[]; balances:Balance;
  rosters:Roster[];
  controls:Control[];court:CourtState;pluginState:PluginState;
  letters:Record<string,number>;assaults:Assault[];
  custody:Custody[];
  encounters:(Encounter & {assault?:boolean;pursue?:boolean})[];
  careOrders:CareOrder[];
  remaining:{seatId:string;points:number}[];
  samples:{cityId:string;values:number[]}[];
}
export interface AcceptedAttack {battleId:string;attackerUnitId:string;targetUnitId:string;sustain:boolean;assault:boolean;pursue:boolean;formationIds?:string[];order?:ReturnType<typeof battleOrder>}
export const fieldMembers=(a:AcceptedAttack)=>[...(a.formationIds??[a.attackerUnitId]),a.targetUnitId];
export interface Assault {battleId:string;attackerUnitId:string;targetUnitId:string;round:number}
interface RestHold {mode:'rest'|'train';unitId:string;cityId:string;amount:number}
export interface Candidate {
  state:Snapshot;events:JournalEvent[];expected:Balance;coefficients:CompiledRuleset['coefficients'];
  gameplay:CompiledRuleset['gameplay'];
  tacticalAI?:CompiledRuleset['tacticalAI'];
  eraRoads?:readonly (readonly [string,string,'land'|'water'|'pass'|'ford'])[];
  lanes:{cityId:string;efficiency:number;siege:boolean;ration?:Ration}[];
  hunger:HungerReceipt[];
  attacks:AcceptedAttack[];
  rests:RestHold[];
  orders:Intent[];locks:MusterLock[];inquiries:Intent[];taken:Control[];siegeAtStart:Assault[];
}

export const invariant=(ok:unknown,why:string)=>{if(!ok)throw Error(why);};
export function plugin(rules:CompiledRuleset,slot:Hook):string {
  const source=rules.hooks[slot];if(!source)throw Error('MISSING_HOOK:'+slot);return source;
}
export function emit(c:Candidate,phase:Phase,ledger:JournalEvent['ledger'],kind:string,data:unknown,source='core'){
  c.events.push({phase,ledger,kind,source,data});
}
