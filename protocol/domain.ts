import type {GameplayRules} from './plugin.ts';
import type {Genesis,Intent,Phase,Roster,Seat,TroopType} from './model.ts';

// Declarative signatures shared by input validation, generated JSON Schema and adapters.
export type Scalar=string|number|boolean;
export type Params=Record<string,Scalar>;
export type Argument='id'|'city'|'unit'|'seat'|'faction'|'int'|'positive'|'score'|'flag'|readonly string[];
export type Signature={phase:Phase;wal:number;fields:Record<string,Argument>;optional?:Record<string,Argument>};
export type Signatures=Record<string,Signature>;
export interface Action {intentId:string;seatId:string;weekIndex:number;sequence:number;kind:'act';domain:string;action:string;args:Params;batchId?:string}
export interface Notice {kind:string;ledger:'material'|'authority'|'information'|'relationship';data:unknown}
export interface Frame extends Genesis {
  weekIndex:number;rosters:Roster[];remaining:{seatId:string;points:number}[];letters:Record<string,number>;
  controls:{cityId:string;militaryControlId:string;administrationId:string;legalOwnerId:string;gateDurability:number;resistanceLeft:number|null}[];
}
// Transaction-local capabilities, never part of a snapshot, notice or seat view.
export type TacticalLock=Readonly<{battleId:string;attackerUnitId:string;targetUnitId:string;order?:'attacker'|'defender'|'simultaneous'}>;
export type TechniqueEffect='assault'|'volley'|'guard'|'rally';
export type Technique=Readonly<{id:string;troopType:TroopType;slot:1|2|3;commandCost:20|40|60;distance:1|2;atom:'damage';
  powerPermille:number;effect?:TechniqueEffect;name?:string;hint?:string;phases?:readonly number[]}>;
export type TacticalProfile=Readonly<{unitId:string;command:number;leadership?:number;home?:boolean;formation?:boolean;
  aptitude:Readonly<Partial<Record<TroopType,'S'|'A'|'B'|'C'>>>;techniques:readonly Technique[]}>;
export type DomainInputs=Readonly<{
  // Only the selected slot is visible to each receiver; never pass CompiledRuleset.
  policy?:NonNullable<GameplayRules['policy']>;
  paths?:NonNullable<GameplayRules['paths']>;
  regimes?:NonNullable<GameplayRules['regimes']>;
  siege?:NonNullable<GameplayRules['siege']>;
  // economy
  tradeRight?:(a:string,b:string,week:number,openRoadIds:readonly string[],allowAlliance:boolean)=>string|undefined;
  accessPending?:(cityId:string)=>boolean;
  worksAccess?:(seatId:string,cityId:string,unitId?:string)=>boolean;
  shipmentManifest?:readonly Readonly<{id:string;amount:number;fromCityId:string;toCityId:string}>[];
  // intel
  sharedBudget?:boolean;
  factionQuota?:(factionId:string)=>number|undefined;
  hasTechNode?:(factionId:string,nodeId:string)=>boolean;
  // life
  suspended?:(seatId:string,characterId:string)=>boolean;
  credibility?:readonly Readonly<{factionId:string;credibility:number}>[];
  supplyRates?:Readonly<{grain:number;desertion:number;hunger:number}>;
  // politics, war
  canPass?:(from:string,through:string,week:number)=>boolean;
  voteModifiers?:(characterId:string)=>Readonly<{fame:number;titleBonusPermille:number}>|undefined;
  rewardPaymentId?:(seatId:string,cityId:string,chargeId:string)=>string|undefined;
  attackBlocked?:(from:string,target:string,week:number)=>boolean;
  combatIds?:readonly string[];
  // treaties
  inTheater?:(theaterId:string,cityId?:string)=>boolean;
  publicCause?:(factId:string,target:string,month:number)=>boolean;
  heldProof?:(seat:Pick<Seat,'id'|'characterId'|'factionId'>,incidentId:string,week:number,target?:string)=>
    Readonly<{actorId:string;responsibilityId:string;establishedWeekIndex:number}>|undefined;
  // tactics
  battleLocks?:readonly TacticalLock[];
  tacticalProfile?:(unitId:string)=>TacticalProfile|undefined;
  sideWave?:1|2;
}>;
export interface Context {
  draw?:(point:string,scope:string,index:number,range:number)=>number;
  phase:Phase;weekIndex:number;world:Frame;actor:Seat|null;lockedIds:readonly string[];besiegedIds:readonly string[];
  hungryIds:readonly string[];events:readonly Notice[];states:DomainInputs;orders:readonly Intent[];
}
// Trusted pure reducers receive an isolated transaction draft. Only the core publishes it.
export interface Result<S> {state:S;events:Notice[];reject?:string;delta?:{food?:number;gold?:number;people?:number}}
export interface Domain<S> {
  id:string;specs:Signatures;phases:readonly Phase[];
  init:(world:Frame)=>S;
  apply:(state:S,ctx:Context,order:Action|null)=>Result<S>;
  view:(state:S,seat:Seat,world:Frame,inputs?:DomainInputs)=>unknown;
  totals?:(state:S)=>{food?:number;gold?:number;people?:number};
}
