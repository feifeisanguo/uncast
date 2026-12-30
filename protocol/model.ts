import type {Action} from './domain.ts';
export type Phase = 'M0'|'M1'|'M2'|'M3'|'M4'|'W0'|'W1'|'W2'|'W3'|'W4'|'W5'|'W6'|'C1'|'C2'|'C3'|'C4'|'C5'|'C6';
// ownerId 记录创世时的科技归属，不随城池易主而转移。
export interface TrainingSite {ownerId:string;technology:boolean;region:boolean;level:number;damaged:boolean}
export interface City {id:string; ownerId:string; capitalId:string; agriculture:number; commerce:number; grain:number; gold:number; cityMorale:number; citySecurity:number; alienation:number; shortage:boolean; cityDefense?:number; populationPersons?:number; trainingSite?:TrainingSite}
export interface Unit {id:string; cityId:string; ownerId:string; rationLineId:string; forceId?:string; troopCount:number; morale:number; deserted:number; routed:number}
export interface Road {id:string; from:string; to:string; cost:number; penalty:number; terrain?:'plain'|'mountain'|'pass'|'ford'; open:boolean}
export interface Seat {
  id:string; factionId:string; weeklyActionLimit:number;
  controller?:'human'|'ai'; role?:'ruler'|'governor'|'minister'|'general';
  cityId?:string; characterId?:string; politics?:number;
}
export type TroopType = 'spear'|'halberd'|'cavalry'|'crossbow';
export type CohortStatus = 'active'|'wounded'|'captured'|'routed';
// 仅伤兵或溃兵可记录离队士气（溃兵限 0）；历史伤兵缺值时不可自动恢复。
// 批次兵种缺省时沿用 roster.troopType，不回填脚本。
export interface Cohort {id:string;status:CohortStatus;troopCount:number;training:number;battleCount:number;exitMorale?:number;troopType?:TroopType}
export interface Roster {unitId:string;troopType:TroopType;dead:number;cohorts:Cohort[]}
export interface Border {id:string;fromCityId:string;toCityId:string;terrain?:'plain'|'forest'|'mountain'|'street';distance?:1|2}
import type {Admission} from './formation.ts';
// Draft 3 单挑争先试验：显式提供全体单位的静态准备值才启用。
export interface InitiativePreparation {unitId:string;recon:number;terrainPrep:number;commandPrep:number}
export interface Genesis {admission?:Admission;initiative?:InitiativePreparation[];worldId:string;worldSeed:string;randomProfile:'zero'|'low'|'full';cities:City[];units:Unit[];roads:Road[];seats:Seat[];borders?:Border[]}
export type Intent = Action | {intentId:string;seatId:string;weekIndex:number;sequence:number} & (
  | {kind:'sendGrain';fromCityId:string;toCityId:string;amount:number}
  | {kind:'hold';unitId:string}
  | {kind:'recover';unitId:string}
  | {kind:'rest';unitId:string}
  | {kind:'train';unitId:string}
  // episodeId 为原攻击方发起该场战斗的首条攻击指令 intentId，price 为赎金总价（0 即释放）。
  | {kind:'exchange';captorUnitId:string;prisonerUnitId:string;episodeId:string;price:number}
  | {kind:'recruit';unitId:string;amount:number}
  | {kind:'truce';targetFactionId:string}
  | {kind:'investigate';incidentId:string}
  | {kind:'choose';cardId:string}
  // 仅 sustain 为 true 表示开战后托管逐周继续；缺省或 false 仍为单轮。
  | {kind:'attack';attackerUnitId:string;targetUnitId:string;forceId?:string;sustain?:boolean;assault?:boolean;pursue?:boolean});
export type Fact = {weekIndex:number} & (
  | {kind:'road';roadId:string;open:boolean}
  | {kind:'siege';cityId:string;encirclement:number}
  | {kind:'incident';incidentId:string;actorId:string;victimId:string;loss:number;release:'private'|'W5'|'C4'});
export interface Script {domains?:string[];genesis:Genesis;intents:Intent[];facts:Fact[];rosters?:Roster[]}
export interface Route {cost:number;penalty:number;path:string[]}
export interface RationShare {id:string;needMilli:number;paidMilli:number;hungry:boolean}
export interface Ration {need:number;paid:number;wasteMilli:number;shares:RationShare[]}
export interface Shipment {intentId:string;fromCityId:string;toCityId:string;amount:number;dueWeekIndex:number|null;nodeId:string;edgeId:string|null;edgeLeft:number}
export interface SeatView {seatId:string;weekIndex:number;cities:City[];units:Unit[];remaining:number}
