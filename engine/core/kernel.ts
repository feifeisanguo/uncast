import { initializeEra } from './era.ts';
import {admitted,validateAdmission} from '../rules/admission.ts';
import {drawRegistry} from './draw.ts';
import {startup,views,sumDomains,ordering,runModules,type States} from './modules.ts';
import {blankVisibility,capture,since,type Visibility} from './visibility.ts';
import {validateLedgers} from './ledgers.ts';
import {warCommitments} from '../rules/war.ts';
import {reservedGold} from '../rules/economy.ts';
import {recallVeterans,veteranMass,registryFeed,registryAttrition} from '../rules/registry.ts';
import {blocksAttack} from '../rules/treaties.ts';
import {battleOrder} from '../rules/initiative.ts';
import {draftPolitics,openPoliticalWeek,type PoliticsState,monthlyRisk,type AlienationAdjustment} from '../rules/politics.ts';
import {openWorkOrders} from '../domain/authority.ts';
import {signature} from '../../protocol/actions.ts';
import {train,deliverPrisoners} from '../rules/service.ts';
import {observations} from '../plugin-host/rolls.ts';
import {requireGameplay} from '../plugin-host/gameplay.ts';
import {initialPluginState,updatePluginState} from '../plugin-host/counters.ts';
import {initControls,settleControls} from '../rules/conquest.ts';
import {initCourt,atPeace,courtStep,courtView,canInvestigate} from '../rules/court.ts';
import {settleTreatyReceipts} from '../ledgers/receipts.ts';
import {authorized,fulfillMuster,reserveMusters} from '../rules/muster.ts';
import {assertRosterLocks,controlled,controller,inCombat,visibleCities,visibleUnits,permitted,gather,logisticsRoute,passagePairs,rebase} from './front.ts';
import {borderOf} from '../domain/border.ts';
import {hasActiveTroopType} from '../rules/formation.ts';
import type {Genesis,Intent,Phase,Roster,Script,SeatView,Shipment} from '../../protocol/model.ts';
import type {CompiledRuleset,Digest} from '../../protocol/plugin.ts';
import {parseScript} from '../../protocol/validate.ts';
import {attrition,routedEfficiency,feed,risk} from '../rules/domain.ts';
import {summarizeCorps} from '../rules/corps.ts';
import {previewHunger,remainingHunger} from '../rules/hunger.ts';
import {plannedProduction} from '../rules/policy.ts';
import {finishEncounter} from '../rules/battle.ts';
import {advanceCare, finishCare, isReady, rest, returnMass, startCare, type CareOrder} from '../rules/recovery.ts';
import {applyAttritionToRoster,verifyRosters} from '../rules/roster.ts';
import {canonical,compare,deepFreeze} from './canonical.ts';
import {resolveWaves} from './waves.ts';
import {emit,invariant,plugin,fieldMembers,visibilityHead,type AcceptedAttack,type Candidate,type Snapshot,type Commit,type Balance} from './transaction.ts';
export type {JournalEvent,Commit} from './transaction.ts';

import {domainInputs} from './queries.ts';
import {domainFrame} from './slices.ts';
import {servingLoyalty} from '../rules/intel.ts';
import {archiveClosedPaths,type LifeState,type PathArchive} from '../rules/life.ts';

export const version='d4.11';
const week:Phase[]=['W0','W1','W2','W3','W4','W5','W6'];
export const schedule:readonly Phase[]=Object.freeze(['M0','M1','M2','M3','M4',...week,...week,...week,...week,'C1','C2','C3','C4','C5','C6'] as Phase[]);
export interface Session {
  readonly script:Script;readonly rules:CompiledRuleset;readonly genesisHash:string;
  readonly state:Snapshot;readonly commits:readonly Commit[];readonly steps:number;
  // Derived immutable, already-authorized pages. Rebuilt at the original seals on replay.
  readonly history:Visibility;
  readonly pathArchive:PathArchive;
  readonly candidate:Candidate|null;
}
const idOrder=(a:{id:string},b:{id:string})=>compare(a.id,b.id);
const sum=(values:number[])=>values.reduce((a,b)=>{const x=a+b;invariant(Number.isSafeInteger(x)&&x>=0,'INVALID_BALANCE');return x;},0);
function balance(s:Genesis,shipments:Shipment[],rosters:readonly Roster[]):Balance {
  return {food:sum([...s.cities.map(c=>c.grain),...shipments.map(p=>p.amount)]),gold:sum(s.cities.map(c=>c.gold)),people:sum([...s.cities.map(c=>c.populationPersons??0),...s.units.flatMap(u=>[u.troopCount,u.deserted,u.routed]),...rosters.flatMap(r=>[r.dead,...r.cohorts.filter(c=>c.status==='wounded'||c.status==='captured').map(c=>c.troopCount)])])};
}
function totalBalance(state:Snapshot):Balance{
  const b=balance(state,state.shipments,state.rosters),extra=sumDomains(state.domains);
  return {food:sum([b.food,extra.food]),gold:sum([b.gold,extra.gold]),people:sum([b.people,extra.people])};
}
const isChoice=(i:Intent)=>i.kind==='choose'||i.kind==='act'&&i.domain==='life'&&i.action==='choose';
function normalize(raw:unknown):Script {
  const s=parseScript(raw),g=s.genesis;
  canonical(s);
  for(const table of [g.cities,g.units,g.roads,g.seats])table.sort(idOrder);
  g.borders=[...(g.borders??[])].sort(idOrder);
  if(s.rosters){s.rosters.sort((a,b)=>compare(a.unitId,b.unitId));for(const r of s.rosters)r.cohorts.sort(idOrder);}
  s.domains?.sort(compare);
  const unique=new Map<string,Intent>();
  const automated=new Set(g.seats.filter(x=>x.controller==='ai').map(x=>x.id));
  for(const i of s.intents){
    if(automated.has(i.seatId))throw Error('AI_SEAT_INPUT');
    if((i.kind==='recruit'||i.kind==='truce')&&i.weekIndex%4!==0)throw Error('NOT_MONTH_OPEN');
    if(isChoice(i)){
      if(i.weekIndex%12!==11)throw Error('NOT_SEASON_CLOSE');
      if(i.kind==='act'&&i.batchId)throw Error('invalidChoice');
    }
    const key=canonical([i.seatId,i.intentId]);const prev=unique.get(key);if(prev&&canonical(prev)!==canonical(i))throw Error('ID_CONFLICT');unique.set(key,i);}
  s.intents=[...unique.values()].sort((a,b)=>a.weekIndex-b.weekIndex||compare(a.seatId,b.seatId)||a.sequence-b.sequence||compare(a.intentId,b.intentId));
  s.facts.sort((a,b)=>a.weekIndex-b.weekIndex||compare(canonical(a),canonical(b)));
  return s;
}
export function createWorld(raw:unknown,rules:CompiledRuleset,digest:Digest):Session {
  const script=normalize(raw),g=script.genesis;
  requireGameplay(script,rules.gameplay);
  validateAdmission(g);
  verifyRosters(g.units,script.rosters??[]);
  for(const key of ['M4.production','W2.ration','W5.attrition','C3.governance'] as const)plugin(rules,key);
  for(const key of ['yieldRate','grainPerThousand','desertionPermille','hungerLoss','cityMoraleLoss'] as const)invariant(Number.isSafeInteger(rules.coefficients[key]),'MISSING_COEFFICIENT:'+key);
  const automated=g.seats.some(s=>s.controller==='ai');
  if(automated||script.domains?.some(d=>d==='war'||d==='tactics')||script.intents.some(i=>i.kind==='attack')){
    plugin(rules,'W4.battle');
    for(const key of ['baseDamagePermille','deadPermille','woundedPermille'] as const)invariant(Number.isSafeInteger(rules.coefficients[key]),'MISSING_COEFFICIENT:'+key);
    invariant(rules.coefficients.deadPermille! + rules.coefficients.woundedPermille! === 1000,'BATTLE_CASUALTY_RATES');
  }
  if(automated||script.intents.some(i=>i.kind==='rest'||i.kind==='recover'||i.kind==='train'||i.kind==='exchange'))plugin(rules,'W5.care');
  const rosters=script.rosters??[];
  if(g.randomProfile!=='zero'){
    invariant(rules.rolls.length>0,'NO_REGISTERED_ROLLS');
    invariant(!automated&&!script.intents.some(i=>i.kind==='attack')&&!script.facts.some(f=>f.kind==='siege')&&(!g.seats.some(x=>x.characterId)||!!script.domains?.includes('life'))&&!script.domains?.some(x=>x==='war'||x==='tactics'),'UNSUPPORTED_RANDOM_SYSTEM');
  }
  const genesisHash=digest(canonical({version,drawRegistry,manifestHash:rules.manifestHash,genesis:g,rosters,domains:script.domains??[]}));
  const history=blankVisibility();
  const state:Snapshot={...g,mapVersion:0,accessVersion:0,passage:[],domains:{},aiMemory:{},visibility:visibilityHead(history),revoked:[],pendingAccess:[],weekIndex:0,shipments:[],plans:[],rosters,encounters:[],careOrders:[],controls:initControls(g.cities),court:initCourt(g),
    letters:{},assaults:[],custody:[],pluginState:initialPluginState(rules),balances:balance(g,[],rosters),remaining:[],samples:[]};
  state.domains=startup(state,script.domains??[]);
  if(rules.era)initializeEra(state,rules);
  state.balances=totalBalance(state);
  return deepFreeze({script,rules,genesisHash,state,history,pathArchive:{},steps:0,commits:[],candidate:null});
}
function locked(c:Candidate,id:string):boolean {
  return warCommitments(c.state.domains.war).includes(id)||c.attacks.some(a=>fieldMembers(a).includes(id))||
    [...c.state.assaults,...c.siegeAtStart].some(a=>a.attackerUnitId===id||a.targetUnitId===id);
}
function safeSite(c:Candidate,id:string):boolean {
  const u=c.state.units.find(x=>x.id===id)!;
  const city=c.state.cities.find(x=>x.id===u.cityId)!;
  return !locked(c,id)&&!c.lanes.find(x=>x.cityId===city.id)!.siege&&city.ownerId===u.ownerId&&
    controlled(c.state,city)&&logisticsRoute(c.state,u.ownerId,city.capitalId,city.id)!==null;
}
const careId=(o:CareOrder)=>'@care:'+canonical([o.episodeId,o.cohortId]);
function liquid(s:Snapshot,id:string){
  const city=s.cities.find(x=>x.id===id)!;
  return city.gold-reservedGold(s.domains.economy,id);
}
function rejoin(c:Candidate,rules:CompiledRuleset,mass:Map<number,bigint>){
  const s=c.state,waiting:CareOrder[]=[];

  const sorted=[...s.careOrders].sort((a,b)=>compare(a.unitId,b.unitId)||compare(a.cohortId,b.cohortId));
  for(const order of sorted){
    if(!isReady(order)||!safeSite(c,order.unitId)){waiting.push(order);continue;}
    const ui=s.units.findIndex(u=>u.id===order.unitId),ri=s.rosters.findIndex(r=>r.unitId===order.unitId);
    const u=s.units[ui]!,city=s.cities.find(a=>a.id===u.cityId)!;
    const result=finishCare(u,s.rosters[ri]!,order,liquid(s,city.id));
    if(!result){waiting.push(order);continue;}
    mass.set(ui,(mass.get(ui)??BigInt(u.troopCount)*BigInt(u.morale))+returnMass(order));
    s.units[ui]=result.unit;s.rosters[ri]=result.roster;
    city.gold-=result.paid;c.expected.gold-=result.paid;
    emit(c,'W0','material','rejoined',{...order,paid:result.paid},plugin(rules,'W5.care'));
  }
  // Use the opening mass plus every accepted batch, not the truncated intermediate morale.
  for(const [index,total] of mass){
    const u=s.units[index]!;
    s.units[index]={...u,morale:Number(total/BigInt(u.troopCount))};
  }
  s.careOrders=waiting;
}
// Two ruler signatures on one price and one extant receipt. Exchange precedes discretionary orders.
function exchange(c:Candidate){
  const s=c.state,requests=c.orders.filter(i=>i.kind==='exchange');
  const signed=new Set<Intent>();
  for(const request of requests){
    const {prisonerUnitId:id,captorUnitId,episodeId,price}=request;
    const issuer=s.seats.find(x=>x.id===request.seatId)!;
    const ui=s.units.findIndex(u=>u.id===id),unit=s.units[ui]!,captor=s.units.find(u=>u.id===captorUnitId)!;
    if(issuer.role!=='ruler'||issuer.factionId!==unit.ownerId)continue;
    const countersign=requests.find(x=>x.prisonerUnitId===id&&x.captorUnitId===captorUnitId&&x.episodeId===episodeId&&x.price===price&&
      s.seats.some(seat=>seat.id===x.seatId&&seat.role==='ruler'&&seat.factionId===captor.ownerId));
    const receipts=s.custody.filter(x=>x.unitId===id&&x.captorUnitId===captorUnitId&&x.episodeId===episodeId);
    const wallets=s.remaining.filter(x=>x.seatId===request.seatId||x.seatId===countersign?.seatId);
    if(!countersign||receipts.length!==1||wallets.length!==2||wallets.some(x=>x.points===0)||!safeSite(c,id)||!safeSite(c,captorUnitId))continue;
    const ri=s.rosters.findIndex(r=>r.unitId===id),pi=s.cities.findIndex(x=>x.id===unit.cityId),ci=s.cities.findIndex(x=>x.id===captor.cityId);
    const receipt=receipts[0]!;
    if(liquid(s,s.cities[pi]!.id)<price)continue;
    const result=deliverPrisoners(receipt,unit,s.rosters[ri]!,s.cities[pi]!,s.cities[ci]!,price);
    if(!result)continue;
    s.cities[pi]=result.payer;s.cities[ci]=result.payee;s.units[ui]=result.unit;s.rosters[ri]=result.roster;
    s.custody=s.custody.filter(x=>x!==receipt);
    emit(c,'W0','material','custodyExchanged',{...receipt,price});
    for(const i of [request,countersign]){
      const wallet=wallets.find(x=>x.seatId===i.seatId)!;wallet.points--;signed.add(i);
      emit(c,'W0','authority','accepted',{seatId:i.seatId,id:i.intentId,remaining:wallet.points});
    }
  }
  for(const i of requests)if(!signed.has(i))
    emit(c,'W0','authority','rejected',{id:i.intentId,reason:'EXCHANGE_UNMATCHED'});
}
function accept(c:Candidate,order:Intent){
  const s=c.state,seat=s.seats.find(a=>a.id===order.seatId),wallet=s.remaining.find(a=>a.seatId===order.seatId);
  const reject=(reason:string)=>emit(c,'W0','authority','rejected',{id:order.intentId,reason});
  if(!seat||!wallet)return reject('NOT_AUTHORIZED');
  if(order.kind==='act'||order.kind==='exchange'||order.kind==='truce'||order.kind==='choose'||order.kind==='recruit')return;
  if(!wallet.points)return reject('NO_WAL');
  if('unitId' in order){
    const unit=s.units.find(u=>u.id===order.unitId);
    if(!unit||!permitted(s,seat,unit,order.kind==='train'?'rest':order.kind))return reject('NOT_AUTHORIZED');
  }
  if(order.kind==='investigate'){
    if(!canInvestigate(s.court,seat,order.incidentId,s.weekIndex))return reject('NOT_AUTHORIZED');
    if(c.inquiries.some(x=>x.kind==='investigate'&&x.incidentId===order.incidentId))return reject('DUPLICATE_INQUIRY');
    c.inquiries.push(order);
  }else if(order.kind==='hold'){
    if(!s.units.some(u=>u.id===order.unitId&&u.ownerId===seat.factionId&&u.troopCount>0))return reject('NOT_AUTHORIZED');
    if(locked(c,order.unitId))return reject('UNIT_BUSY');
  }else if(order.kind==='recover'||order.kind==='rest'||order.kind==='train'){
    const u=s.units.find(a=>a.id===order.unitId);
    if(!u||u.ownerId!==seat.factionId)return reject('NOT_AUTHORIZED');
    if(!safeSite(c,u.id))return reject('UNSAFE_SITE');
    if(order.kind==='recover'){
      const roster=s.rosters.find(r=>r.unitId===u.id);
      if(!roster)return reject('ARMY_NOT_READY');
      const orders=startCare(u,roster,canonical([order.seatId,order.intentId])).filter(o=>
        !s.careOrders.some(p=>p.cohortId===o.cohortId));
      if(!orders.length)return reject('NO_ELIGIBLE_BATCH');
      s.careOrders.push(...orders);
      emit(c,'W0','material','careStarted',{unitId:u.id,orders});
    }else{
      if(c.rests.some(h=>h.unitId===u.id))return reject('UNIT_BUSY');
      const city=s.cities.find(a=>a.id===u.cityId)!;
      const lockedGold=sum(c.rests.filter(h=>h.cityId===city.id).map(h=>h.amount));
      const roster=s.rosters.find(r=>r.unitId===u.id);
      const proposal=order.kind==='train'?(roster&&admitted(s,u.id,s.domains.economy)&&train(u,roster,city,liquid(s,city.id)-lockedGold)):rest(u,liquid(s,city.id)-lockedGold);
      if(!proposal)return reject(order.kind==='train'?'TRAIN_UNAVAILABLE':'REST_UNAVAILABLE');
      c.rests.push({mode:order.kind,unitId:u.id,cityId:city.id,amount:proposal.paid});
    }
  }else if(order.kind==='attack'){
    const own=s.units.find(u=>u.id===order.attackerUnitId),enemy=s.units.find(u=>u.id===order.targetUnitId);
    if(!own||!enemy||!permitted(s,seat,own,'attack')||own.ownerId===enemy.ownerId||controller(s,enemy.cityId)!==enemy.ownerId)return reject('NOT_AUTHORIZED');
    if(own.troopCount<1||enemy.troopCount<1||!s.rosters.some(r=>r.unitId===own.id)||!s.rosters.some(r=>r.unitId===enemy.id))return reject('ARMY_NOT_READY');
    const border=borderOf(s,own.cityId,enemy.cityId);
    if(!border)return reject('NOT_ADJACENT');
    if(atPeace(s.court,own.ownerId,enemy.ownerId,s.weekIndex)||blocksAttack(s.domains.treaties,own.ownerId,enemy.ownerId,s.weekIndex))return reject('TRUCE_ACTIVE');
    if(c.rests.some(h=>h.unitId===own.id)||locked(c,own.id)||locked(c,enemy.id))return reject('UNIT_BUSY');
    if(border.distance===2&&!hasActiveTroopType(s.rosters.find(r=>r.unitId===own.id)!,'crossbow'))return reject('OUT_OF_RANGE');
    if(order.assault&&(!s.cities.some(x=>x.id===enemy.cityId&&x.cityDefense!==undefined)||border.distance===2))return reject('INVALID_ASSAULT');
    if(order.assault&&[...c.attacks,...s.assaults].some(a=>s.units.find(u=>u.id===a.targetUnitId)!.cityId===enemy.cityId))return reject('CITY_BUSY');
    // A force order binds the existing local formation. Its units use automatic slots,
    // not extra player orders. One mixed manual/automatic battle is never inferred.
    let formationIds:string[]|undefined;
    if(order.forceId!==undefined){
      if(order.forceId!==own.forceId||order.sustain||order.pursue||order.assault||s.domains.tactics||s.initiative!==undefined||border.distance===2)return reject('INVALID_COORDINATION');
      const members=s.units.filter(u=>u.ownerId===own.ownerId&&u.forceId===order.forceId&&u.cityId===own.cityId&&u.troopCount>0).sort(idOrder);
      if(members.length<2||members[0]?.id!==own.id)return reject('INVALID_FORMATION_LEAD');
      for(const u of members){
        if(!permitted(s,seat,u,'attack')||!u.morale)return reject('NOT_AUTHORIZED');
        if(locked(c,u.id)||c.rests.some(h=>h.unitId===u.id))return reject('UNIT_BUSY');
      }
      for(const u of [...members,enemy]){
        const roster=s.rosters.find(r=>r.unitId===u.id);
        if(!roster||hasActiveTroopType(roster,'crossbow'))return reject('INVALID_COORDINATION');
      }
      formationIds=members.map(u=>u.id);
    }
    const attack:AcceptedAttack={...(formationIds?{formationIds}:{}),battleId:canonical([order.seatId,order.intentId]),attackerUnitId:own.id,targetUnitId:enemy.id,
      sustain:order.sustain===true||order.assault===true,assault:order.assault===true,pursue:order.pursue===true};
    c.attacks.push(attack);emit(c,'W0','authority','attacked',{...attack});
  }else{
    const src=s.cities.find(a=>a.id===order.fromCityId),dst=s.cities.find(a=>a.id===order.toCityId);
    if(!src||!dst||src===dst||!authorized(seat,src,'sendGrain')||!controlled(s,src)||controller(s,dst.id)!==seat.factionId)return reject('NOT_AUTHORIZED');
    const route=logisticsRoute(s,src.ownerId,src.id,dst.id);if(!route)return reject('NO_PATH');
    if(src.grain<order.amount)return reject('INSUFFICIENT_GRAIN');
    // Reserving against the isolated ledger prevents another seat from spending the same stock.
    src.grain-=order.amount;
    const lot:Shipment & {ownerId:string;seatId:string}={ownerId:src.ownerId,seatId:seat.id,nodeId:src.id,edgeId:null,edgeLeft:0,intentId:order.intentId,fromCityId:src.id,toCityId:dst.id,amount:order.amount,dueWeekIndex:s.weekIndex+route.cost};
    s.shipments.push(lot);emit(c,'W0','material','dispatched',{...lot});
  }
  wallet.points--;emit(c,'W0','authority','accepted',{id:order.intentId,seatId:seat.id,remaining:wallet.points});
}
// W2: care units are receipts only, not real army entities. A lineage pays once for its full headcount.
function careRecipients(s:Snapshot,cityId:string){
  return s.careOrders.flatMap(order=>{
    const unit=s.units.find(u=>u.id===order.unitId)!;
    return unit.cityId===cityId&&controller(s,cityId)===unit.ownerId?[{...unit,id:careId(order),troopCount:order.troopCount}]:[];
  });
}
function fullWeek(c:Candidate,unitId:string,recipientId:string):boolean {
  const u=c.state.units.find(x=>x.id===unitId)!;
  const receipt=c.lanes.find(x=>x.cityId===u.cityId)!.ration!.shares.find(x=>x.id===recipientId);
  return safeSite(c,unitId)&&!!receipt&&!receipt.hungry;
}
function settleCare(c:Candidate,rules:CompiledRuleset){
  const s=c.state;
  if(!s.careOrders.length&&!c.rests.length)return;
  const owner=plugin(rules,'W5.care');
  s.careOrders=s.careOrders.map(order=>{
    const eligible=fullWeek(c,order.unitId,careId(order));
    const next=advanceCare(order,eligible);
    emit(c,'W5','material','careProgress',{...next,eligible,ready:isReady(next)},owner);
    return next;
  });
  for(const hold of c.rests){
    const ui=s.units.findIndex(u=>u.id===hold.unitId),unit=s.units[ui]!;
    const city=s.cities.find(a=>a.id===hold.cityId)!;
    if(hold.mode==='train'){
      const ri=s.rosters.findIndex(r=>r.unitId===unit.id);
      const result=fullWeek(c,unit.id,unit.id)&&admitted(s,unit.id,s.domains.economy)?train(unit,s.rosters[ri]!,city,liquid(s,city.id)):null;
      if(!result||result.paid!==hold.amount){emit(c,'W5','material','trainingReleased',hold,owner);continue;}
      s.rosters[ri]=result.roster;city.gold-=result.paid;c.expected.gold-=result.paid;
      emit(c,'W5','material','trained',{unitId:unit.id,paid:result.paid},owner);continue;
    }
    const result=fullWeek(c,unit.id,unit.id)?rest(unit,liquid(s,city.id)):null;
    if(!result||result.paid!==hold.amount){emit(c,'W5','material','restReleased',hold,owner);continue;}
    s.units[ui]=result.unit;city.gold-=result.paid;c.expected.gold-=result.paid;
    emit(c,'W5','material','rested',{unitId:unit.id,paid:result.paid,morale:result.unit.morale},owner);
  }
}
function extensions(c:Candidate,phase:Phase,weekIndex:number,digest:Digest,only:'all'|'orders'|'auto'='all',orders:readonly Intent[]=c.orders,filter?:(name:string)=>boolean){
  const s=c.state;
  if(!Object.keys(s.domains).length)return;
  const locks=[...inCombat(s),...c.attacks.flatMap(fieldMembers),...c.rests.map(r=>r.unitId)];
  const signals=runModules(s,{phase,weekIndex,digest,orders,events:c.events,states:{gameplay:c.gameplay,court:s.court,coefficients:c.coefficients,pendingAccess:s.pendingAccess,encounters:s.encounters,attacks:c.attacks,rests:c.rests,catalog:c.gameplay?.tactics,rosters:s.rosters,
    shipments:s.shipments},lockedIds:[...new Set(locks)],besiegedIds:c.lanes.filter(l=>l.siege).map(l=>l.cityId),
    hungryIds:c.lanes.flatMap(l=>l.ration?.shares.filter(r=>r.hungry).map(r=>r.id)??[])},c.expected,only,filter);
  for(const event of signals){
    emit(c,phase,event.ledger,event.kind,event.data,event.source);
    if(event.source==='war'&&event.kind==='siegeSet'){
      const {cityId,encirclement}=event.data as {cityId:string;encirclement:number};
      c.lanes=c.lanes.map(l=>l.cityId===cityId?{...l,siege:l.siege||encirclement>=60}:l);
    }
    if(event.source==='war'&&event.kind==='contactRequested'){
      const {attackerUnitId,targetUnitId,battleId}=event.data as {attackerUnitId:string;targetUnitId:string;battleId:string};
      const a=s.units.find(u=>u.id===attackerUnitId),b=s.units.find(u=>u.id===targetUnitId);
      if(phase!=='W3'||!a?.troopCount||!b?.troopCount||a.ownerId===b.ownerId||!borderOf(s,a.cityId,b.cityId)||
         c.attacks.some(x=>fieldMembers(x).some(id=>id===a.id||id===b.id))||
         atPeace(s.court,a.ownerId,b.ownerId,weekIndex)||blocksAttack(s.domains.treaties,a.ownerId,b.ownerId,weekIndex))continue;
      c.attacks=[...c.attacks,{attackerUnitId,targetUnitId,battleId,sustain:true,pursue:false,assault:false}];
    }
    if(event.source==='war'&&event.kind==='assaultPrepared'){
      const data=event.data as {cityId:string;unitId:string;method:string;initialEffect:string|null};
      const unit=s.units.find(x=>x.id===data.unitId)!;
      const defenders=s.units.filter(u=>u.cityId===data.cityId&&u.ownerId!==unit.ownerId);
      const match=c.attacks.find(x=>x.attackerUnitId===unit.id&&defenders.some(u=>u.id===x.targetUnitId));
      if(match){c.attacks=c.attacks.map(a=>a===match?{...a,assault:true}:a);continue;}
      if(!defenders.length||defenders.some(u=>u.troopCount)||locked(c,unit.id)||s.assaults.some(a=>defenders.some(u=>a.targetUnitId===u.id))){
        emit(c,phase,'authority','assaultBlocked',{unitId:unit.id,cityId:data.cityId});continue;
      }
      s.assaults=[...s.assaults,{battleId:canonical(['assault',weekIndex,unit.id,data.cityId]),attackerUnitId:unit.id,targetUnitId:defenders[0]!.id,round:0}];
    }
    if(event.source==='war'&&event.kind==='occupationProposed'){
      const {cityId,factionId}=event.data as {cityId:string;factionId:string};
      const control=s.controls.find(x=>x.cityId===cityId)!;
      if(s.units.some(u=>u.cityId===cityId&&u.troopCount>0&&u.ownerId!==factionId)||
        blocksAttack(s.domains.treaties,factionId,control.militaryControlId,weekIndex)||atPeace(s.court,factionId,control.militaryControlId,weekIndex)){
        emit(c,phase,'authority','occupationBlocked',{cityId});continue;
      }
      if(c.taken.some(x=>x.cityId===cityId&&x.militaryControlId!==factionId)){
        c.taken=c.taken.filter(x=>x.cityId!==cityId);emit(c,phase,'authority','cityContested',{cityId});continue;
      }
      if(!c.taken.some(x=>x.cityId===cityId))c.taken=[...c.taken,{...control,militaryControlId:factionId,resistanceLeft:null}];
    }
    if(event.source==='treaties'&&event.kind==='treatyPenalty')invariant(phase==='C3','INVALID_TREATY_PENALTY');
  }
  if(phase==='C3'&&s.domains.treaties){
    const proposal=settleTreatyReceipts(s.court,s.revoked,signals,phase,weekIndex);
    s.court=proposal.state;s.revoked=proposal.consumed;
    // A consumed claim still needs a monthly close when the available balance is zero.
    const assessed=new Set<string>();
    for(const event of proposal.events){
      emit(c,phase,event.ledger,event.kind,event.data);
      assessed.add(event.data.factionId);
    }
    return assessed;
  }
}
function runPhase(c:Candidate,phase:Phase,script:Script,rules:CompiledRuleset,digest:Digest,evaluation:'forward'|'reverse'){
  const s=c.state,k=rules.coefficients,w=s.weekIndex,monthWeek=w%4;
  const facts=script.facts.filter(f=>f.weekIndex===w);
  const actualWeek=phase.startsWith('C')?w-1:w;
  // Generate once from the opening view. Do not show future script facts to controllers.
  if(phase==='M1'||(phase==='W0'&&monthWeek!==0)){
    const cases=script.facts.flatMap(f=>f.kind==='incident'&&f.weekIndex<w?[f.incidentId]:[]);
    c.orders=gather(s,script.intents,cases,k.grainPerThousand!).filter(i=>!isChoice(i));
    for(const order of c.orders)if(s.seats.some(a=>a.id===order.seatId&&a.controller==='ai'))emit(c,phase,'authority','aiOrder',order);
  }
  if(phase==='M0'||phase.startsWith('C'))c.orders=script.intents.filter(i=>i.weekIndex===actualWeek&&(phase==='C5'||!isChoice(i)));
  c.orders=[...c.orders].sort(ordering(s));
  if(phase==='W4'){
    c.hunger=previewHunger(c);
    for(const receipt of c.hunger){
      if(!receipt.applied)continue;
      const index=s.units.findIndex(u=>u.id===receipt.unitId);
      s.units[index]={...s.units[index]!,morale:receipt.morale};
      emit(c,phase,'material','hungerApplied',receipt);
    }
  }
  if(phase==='W4')extensions(c,phase,actualWeek,digest,'all',c.orders,id=>id!=='tactics');
  const assessed=phase==='M4'||phase==='W3'||phase==='C2'||phase==='C3' ? extensions(c,phase,actualWeek,digest) : undefined;
  if(!(phase==='C5'&&s.domains.life)&&['M1','M2','M3','M4','W5','C3','C4','C5'].includes(phase)){
    const incoming=phase==='W5'?c.inquiries:phase==='C5'?script.intents.filter(i=>i.kind==='choose'&&i.weekIndex===actualWeek):c.orders.filter(i=>i.kind==='truce');
    const proposal=courtStep(s.court,phase,actualWeek,s,incoming,phase==='W5'?facts:[],assessed);
    s.court=proposal.state;
    for(const e of proposal.events)emit(c,phase,e.ledger,e.kind,e.data);
  }
  switch(phase){
    case 'M0': {
      s.samples=s.cities.map(a=>({cityId:a.id,values:[]}));
      if(w%12===0&&!s.domains.politics)s.letters=openWorkOrders(s);
      break;
    }
    case 'M4': {
      const reservations=reserveMusters({...s,cities:s.cities.map(city=>({...city,gold:liquid(s,city.id)}))},s.rosters,c.orders,s.letters,[...inCombat(s),...warCommitments(s.domains.war)],c.gameplay?.policy);
      c.locks=reservations.locks;
      for(const item of reservations.rejected)emit(c,phase,'authority','rejected',item);
      for(const lock of c.locks)emit(c,phase,'material','musterReserved',{...lock,persons:lock.amount,lockedGold:lock.gold??lock.amount,lockedOrders:1});
      const owner=plugin(rules,'M4.production');
      s.plans=s.cities.map(a=>plannedProduction(a,s.domains.economy,k.yieldRate!,c.gameplay?.policy));
      emit(c,phase,'material','planned',s.plans,owner);break;
    }
    case 'W0': {
      s.pendingAccess=[];
      const passage=passagePairs(s);
      if(canonical(passage)!==canonical(s.passage)){s.passage=passage;s.accessVersion++;}
      if(s.domains.war||s.domains.treaties)emit(c,phase,'authority','warFrozen',{weekIndex:w,mapVersion:s.mapVersion,accessVersion:s.accessVersion,
        controls:s.controls.map(x=>({cityId:x.cityId,militaryControlId:x.militaryControlId}))});
      const cease=(task:{attackerUnitId:string;targetUnitId:string})=>{
        const from=s.units.find(u=>u.id===task.attackerUnitId)!.ownerId,to=s.units.find(u=>u.id===task.targetUnitId)!.ownerId;
        return atPeace(s.court,from,to,w)||blocksAttack(s.domains.treaties,from,to,w);
      };
      for(const e of s.encounters.filter(cease)){
        s.rosters=finishEncounter(e,s.rosters);
        emit(c,'W0','material','battleEnded',{battleId:e.battleId,result:'truce',round:e.round});
      }
      s.encounters=s.encounters.filter(e=>!cease(e));
      for(const t of s.assaults.filter(cease))emit(c,'W0','authority','assaultStopped',{...t,reason:'truce'});
      s.assaults=s.assaults.filter(t=>!cease(t));
      extensions(c,phase,w,digest,'auto',[],id=>id==='life');
      if(s.domains.politics){
        s.seats=s.seats.map(a=>({...a}));s.domains={...s.domains,politics:draftPolitics(s.domains.politics,'W0')};
        const events=openPoliticalWeek(s.domains.politics as PoliticsState,{world:domainFrame(s,'politics'),actor:null,phase,weekIndex:w,lockedIds:inCombat(s),
          besiegedIds:facts.flatMap(f=>f.kind==='siege'&&f.encirclement>=60?[f.cityId]:[]),hungryIds:[],events:[],states:domainInputs('politics',s.domains,{gameplay:c.gameplay},[]),orders:[]});
        for(const e of events)emit(c,phase,e.ledger,e.kind,e.data,'politics');
      }
      s.remaining=s.seats.map(a=>({seatId:a.id,points:a.weeklyActionLimit}));
      c.lanes=s.cities.map(a=>{
        const route=controlled(s,a)?logisticsRoute(s,a.ownerId,a.capitalId,a.id):null;
        const siege=facts.some(f=>f.kind==='siege'&&f.cityId===a.id&&f.encirclement>=60);
        // Use the serving character only, never a pending successor or the previous holder's profile.
        const offices=s.domains.politics as PoliticsState|undefined;
        const governor=s.seats.find(x=>x.role==='governor'&&x.factionId===a.ownerId&&x.cityId===a.id&&x.politics!==undefined&&
          offices?.authority.some(o=>o.seatId===x.id&&o.role==='governor'&&o.limit>0&&o.cityIds.includes(a.id)));
        const loyalty=governor&&script.genesis.seats.some(x=>x.id===governor.id&&x.characterId===governor.characterId)?
          servingLoyalty(s.domains.intel,governor.id):undefined;
        const clarity=offices?.pools.find(x=>x.factionId===a.ownerId)?.governmentClarity;
        const binding=governor&&loyalty!==undefined&&clarity!==undefined?{politics:governor.politics!,loyalty,governmentClarity:clarity}:undefined;
        const factors=routedEfficiency(a,route,siege,binding),e=factors.governanceEfficiencyPermille;
        emit(c,phase,'authority','governed',{cityId:a.id,route,efficiency:e,siege,...(binding?{factors}:{})});
        return {cityId:a.id,efficiency:e,siege};
      });
      c.attacks=s.encounters.map(({battleId,attackerUnitId,targetUnitId,assault,pursue})=>({battleId,attackerUnitId,targetUnitId,sustain:true,assault:!!assault,pursue:!!pursue}));
      const original=s.units;
      s.units=[...original];s.letters={...s.letters};
      const added=new Map<string,bigint>();
      for(const lock of c.locks){
        const ci=s.cities.findIndex(x=>x.id===lock.cityId),ui=s.units.findIndex(x=>x.id===lock.unitId),ri=s.rosters.findIndex(x=>x.unitId===lock.unitId);
        const city=s.cities[ci]!;
        const result=!admitted(s,lock.unitId,s.domains.economy)||liquid(s,city.id)<(lock.gold??lock.amount)?null:fulfillMuster(lock,city,s.units[ui]!,s.rosters[ri]!,s.letters[city.id]!,locked(c,lock.unitId)||!controlled(s,city));
        if(!result){emit(c,phase,'material','musterReleased',lock);continue;}
        const mass=s.domains.registry?veteranMass(s.domains.registry,s.units[ui]!,s.rosters[ri]!,lock.amount,w):50n*BigInt(lock.amount);
        if(s.domains.registry){
          const recalled=recallVeterans(s.domains.registry,s.units[ui]!,s.rosters[ri]!,result.unit,result.roster,w);
          result.unit=recalled.unit;result.roster=recalled.roster;s.domains={...s.domains,registry:recalled.state};
        }
        s.cities[ci]=result.city;s.units[ui]=result.unit;s.rosters[ri]=result.roster;
        s.letters[city.id]=result.letters;c.expected.gold-=lock.gold??lock.amount;
        added.set(lock.unitId,(added.get(lock.unitId)??0n)+mass);
        emit(c,phase,'material','mustered',{...lock,persons:lock.amount,paid:lock.gold??lock.amount});
      }
      c.locks=[];
      const masses=new Map<number,bigint>();
      for(const [id,n] of added){const ui=original.findIndex(x=>x.id===id),u=original[ui]!;masses.set(ui,BigInt(u.troopCount)*BigInt(u.morale)+n);}
      rejoin(c,rules,masses);
      exchange(c);
      // One canonical arbitration order across ordinary and opt-in commands. Keep batches indivisible.
      const seen=new Set<string>();
      for(const i of c.orders){
        if(i.kind!=='act'){accept(c,i);continue;}
        if(signature(i).phase!=='W0')continue;
        const key=canonical([i.seatId,i.batchId??null,i.batchId?null:i.intentId]);if(seen.has(key))continue;seen.add(key);
        const group=i.batchId?c.orders.filter(j=>j.kind==='act'&&j.seatId===i.seatId&&j.batchId===i.batchId):[i];
        extensions(c,phase,w,digest,'orders',group);
      }
      // Manual content stays in the frozen input. Only a live W4 slot can claim WAL.
      extensions(c,phase,w,digest,'auto',c.orders,id=>id!=='life');
      break;
    }
    case 'W1': {
      const keep:Snapshot['shipments']=[];
      for(const lot of s.shipments){
        // One unit of travel per week; an interrupted edge restarts from its last reached node.
        if(lot.nodeId!==lot.toCityId){
          const path=logisticsRoute(s,lot.ownerId,lot.nodeId,lot.toCityId,lot);
          if(!path){lot.dueWeekIndex=null;lot.edgeId=null;lot.edgeLeft=0;keep.push(lot);continue;}
          const next=path.path[1]!;
          const edge=s.roads.filter(x=>x.open&&((x.from===lot.nodeId&&x.to===next)||(x.to===lot.nodeId&&x.from===next)))
            .sort((a,b)=>((a.id===lot.edgeId?lot.edgeLeft:a.cost)-(b.id===lot.edgeId?lot.edgeLeft:b.cost))||idOrder(a,b))[0]!;
          if(lot.edgeId!==edge.id){lot.edgeId=edge.id;lot.edgeLeft=edge.cost;}
          lot.dueWeekIndex=w+path.cost;
          if(--lot.edgeLeft===0){lot.nodeId=next;lot.edgeId=null;}
          keep.push(lot);continue;
        }
        if(controller(s,lot.toCityId)!==lot.ownerId){lot.dueWeekIndex=null;keep.push(lot);continue;}
        s.cities.find(a=>a.id===lot.toCityId)!.grain+=lot.amount;
        emit(c,phase,'material','delivered',{...lot});
      }
      s.shipments=keep;break;
    }
    case 'W2': {
      const source=plugin(rules,'W2.ration');
      for(const [j,a] of s.cities.entries()){
        const p=s.plans[j]!;invariant(p.cityId===a.id,'INVALID_PLAN');
        const grain=p.grain[monthWeek]!,gold=p.gold[monthWeek]!;
        a.grain+=grain;a.gold+=gold;c.expected.food+=grain;c.expected.gold+=gold;
        emit(c,phase,'material','produced',{cityId:a.id,grain,gold},plugin(rules,'M4.production'));
      }
      for(const [j,a] of s.cities.entries()){
        const units=s.units.filter(u=>u.cityId===a.id&&u.troopCount>0);
        const recipients=[...units,...careRecipients(s,a.id)];
        const bill=s.domains.registry?registryFeed(recipients,s.rosters,a.grain,k.grainPerThousand!):feed(recipients,a.grain,k.grainPerThousand!);
        invariant(bill.paid<=a.grain&&bill.paid<=bill.need&&bill.paid*1000===sum(bill.shares.map(x=>x.paidMilli))+bill.wasteMilli,'RATION_MISMATCH');
        a.shortage=bill.shares.some(x=>!x.id.startsWith('@care:')&&x.hungry);a.grain-=bill.paid;c.expected.food-=bill.paid;c.lanes[j]!.ration=bill;
        emit(c,phase,'material','fed',{cityId:a.id,...bill},source);
        if(s.domains.war||recipients.some(u=>u.forceId)){
          // Attach each care row to its real parent force without granting another ration.
          const groups:Record<string,string[]>=Object.create(null);
          for(const u of recipients)(groups[u.forceId??('@unit:'+u.ownerId+':'+u.rationLineId)]??=[]).push(u.id);
          const corps=summarizeCorps(groups,bill);
          emit(c,phase,'information','supplySummary',{cityId:a.id,militaryControlId:controller(s,a.id),mapVersion:s.mapVersion,accessVersion:s.accessVersion,corps});
        }
      }
      break;
    }
    case 'W3': {
      // Freeze the encounter round (not calendar week) and its actual first side once.
      if(s.initiative!==undefined)c.attacks=c.attacks.map(a=>{
        const round=(s.encounters.find(e=>e.battleId===a.battleId)?.round??0)+1;
        return {...a,order:battleOrder(s,a.attackerUnitId,a.targetUnitId,round,c.gameplay?.initiative)};
      });
      const participants=c.attacks.flatMap(fieldMembers);
      invariant(new Set(participants).size===participants.length,'UNIT_BUSY');
      if(participants.length)emit(c,phase,'authority','fieldLocked',{participants});
      break;
    }
    case 'W4': resolveWaves(c,rules,digest,evaluation);break;
    case 'W5': {
      extensions(c,phase,w,digest,'all',c.orders,id=>id==='war');
      for(const proposal of c.taken){
        const task=c.siegeAtStart.find(t=>s.units.some(u=>u.id===t.targetUnitId&&u.cityId===proposal.cityId));
        if(task&&!s.units.some(u=>u.id===task.attackerUnitId&&u.troopCount>0))continue;
        s.controls=s.controls.map(q=>q.cityId===proposal.cityId?proposal:q);
        emit(c,'W5','authority','cityTaken',{...proposal,weekIndex:w});
      }
      for(const point of observations(rules,s.worldSeed,s.randomProfile,w,digest))emit(c,phase,'information','weatherObserved',point.data,point.source);
      const source=plugin(rules,'W5.attrition');
      const outstanding=remainingHunger(w,c.hunger,s.rosters,k.hungerLoss!);
      for(const [j,a] of s.cities.entries()){
        const lane=c.lanes[j]!,bill=lane.ration!;
        const active=s.units.filter(u=>u.cityId===a.id&&u.troopCount>0);
        if(active.length&&s.domains.registry){
          const tx=registryAttrition(s.domains.registry,active,s.rosters,bill,lane.siege,k.desertionPermille!,outstanding,w);
          s.domains={...s.domains,registry:tx.state};s.rosters=tx.rosters;
          for(const unit of tx.units)s.units[s.units.findIndex(x=>x.id===unit.id)]=unit;
        }else if(active.length){
          const next=attrition(active,bill,lane.siege,k.desertionPermille!,outstanding);
          for(const u of next){
            const index=s.units.findIndex(v=>v.id===u.id);invariant(index>=0,'UNKNOWN_UNIT');
            const ri=s.rosters.findIndex(r=>r.unitId===u.id);
            if(ri>=0)s.rosters[ri]=applyAttritionToRoster(s.units[index]!,u,s.rosters[ri]!);
            s.units[index]=u;
          }
        }
        // WAR-008 uses the remaining defenders, not a W2 shortage left by an exited unit.
        if(lane.siege&&bill.shares.some(x=>x.hungry&&active.some(u=>u.id===x.id)))a.cityMorale=Math.max(0,a.cityMorale-k.cityMoraleLoss!);
        emit(c,phase,'material','attrition',{cityId:a.id,cityMorale:a.cityMorale,units:s.units.filter(u=>u.cityId===a.id)},source);
        if(!s.domains.politics){
          const pressure=risk(a,lane.efficiency,a.shortage,lane.siege);
          s.samples[j]!.values.push(pressure);
          emit(c,phase,'relationship','pressure',{cityId:a.id,pressure});
        }
      }
      settleCare(c,rules);
      extensions(c,phase,w,digest,'all',c.orders,id=>id!=='war');
      for(const fact of facts)if(fact.kind==='road'){
        s.roads.find(x=>x.id===fact.roadId)!.open=fact.open;
        emit(c,phase,'information','roadChanged',fact);
      }
      break;
    }
    case 'W6': {
      extensions(c,phase,w,digest);
      const next:Snapshot['encounters']=[];
      for(const encounter of s.encounters){
        const a=s.units.find(u=>u.id===encounter.attackerUnitId)!;
        const b=s.units.find(u=>u.id===encounter.targetUnitId)!;
        if(a.troopCount&&b.troopCount&&encounter.round<30){next.push(encounter);continue;}
        const result=a.troopCount===0?(b.troopCount===0?'mutualExit':'defender'):b.troopCount===0?'attacker':'stalemate';
        s.rosters=finishEncounter(encounter,s.rosters);
        if(encounter.assault&&result==='attacker'&&!s.units.some(u=>u.cityId===b.cityId&&u.troopCount>0)&&
           !s.assaults.some(t=>s.units.find(u=>u.id===t.targetUnitId)!.cityId===b.cityId)){
          s.assaults=[...s.assaults,{battleId:encounter.battleId,attackerUnitId:a.id,targetUnitId:b.id,round:0}];
          emit(c,phase,'authority','assaultStarted',{battleId:encounter.battleId,cityId:b.cityId});
        }
        emit(c,phase,'material','battleEnded',{battleId:encounter.battleId,result,round:encounter.round},plugin(rules,'W4.battle'));
      }
      s.encounters=next;s.weekIndex++;break;
    }
    case 'C2':invariant(canonical(totalBalance(s))===canonical(c.expected),'MONTH_MISMATCH');break;
    case 'C3':{
      const owner=plugin(rules,'C3.governance'),politics=s.domains.politics as PoliticsState|undefined;
      const adjustments=new Map<string,AlienationAdjustment>();
      for(const e of c.events)if(e.kind==='alienationAdjustment'){
        const d=e.data as AlienationAdjustment;
        invariant(politics&&e.source==='politics'&&e.phase===phase&&e.ledger==='relationship'&&
          d.monthId===w/4-1&&!adjustments.has(d.cityId)&&Number.isSafeInteger(d.delta),'INVALID_ADJUSTMENT');
        adjustments.set(d.cityId,d);
      }
      for(const [j,a] of s.cities.entries()){
        const proposal=adjustments.get(a.id);
        if(politics&&!proposal)throw Error('INCOMPLETE_MONTH');
        const samples=politics?politics.samples.filter(x=>x.cityId===a.id).map(x=>x.twiceRisk):s.samples[j]!.values;
        const delta=proposal?.delta??monthlyRisk(samples.map(n=>2*n)).increase;
        const previous=a.alienation;
        a.alienation=Math.max(0,Math.min(100,previous+delta));
        emit(c,phase,'relationship','alienation',{cityId:a.id,alienation:a.alienation,samples,
          ...(proposal?{previous,delta,sampleScale:2}:{})},owner);
      }
      break;
    }
    case 'C1': {
      const before=s.controls;s.controls=settleControls(before);
      s.pendingAccess=s.controls.filter(x=>before.find(q=>q.cityId===x.cityId)!.legalOwnerId!==x.legalOwnerId).map(x=>x.cityId);
      s.cities=rebase(s.cities,s.controls);
      for(const control of s.controls)if(before.find(x=>x.cityId===control.cityId)!.legalOwnerId!==control.legalOwnerId){
        emit(c,phase,'authority','controlSettled',control);
      }
      break;
    }
    case 'M1':case 'M2':case 'M3':case 'C4':case 'C5':case 'C6':break;
    default: {const neverPhase:never=phase;throw Error('UNKNOWN_PHASE:'+neverPhase);}
  }
  if(['M0','M1','M2','M3','W1','W2','C1','C4','C5','C6'].includes(phase))extensions(c,phase,actualWeek,digest);
}
function seal(s:Session,c:Candidate,phase:'W6'|'C6',digest:Digest):{entry:Commit;history:Visibility} {
  const state=c.state,month=phase==='C6',period=month?state.weekIndex/4-1:state.weekIndex-1;
  const tail=month?s.commits.slice(-4):[];
  if(month)invariant(tail.length===4&&tail.every((q,j)=>q.kind==='week'&&q.period===period*4+j),'WEEK_CHAIN');
  assertRosterLocks(state);
  state.pluginState=updatePluginState(s.rules,s.state.pluginState,phase,c.events);
  validateLedgers(state,c.events);
  const pathIds=month&&state.domains.life ? [...s.rules.gameplay!.paths!.cards.map(card=>card.id),'ab'] : undefined;
  const history=capture(s.history,state,c.events,phase,pathIds,s.state.court);
  state.visibility=visibilityHead(history);
  for(const city of state.cities)invariant(liquid(state,city.id)>=0,'OVERDRAWN_RESERVATION');
  const totals=totalBalance(state);invariant(canonical(totals)===canonical(c.expected),'UNBALANCED_LEDGER');
  verifyRosters(state.units,state.rosters);
  const detainees=new Set<string>();
  for(const row of state.custody){
    const roster=state.rosters.find(r=>r.unitId===row.unitId)!;
    const counts=row.cohortIds.map(id=>{
      const batch=roster.cohorts.find(x=>x.id===id&&x.status==='captured');
      invariant(batch&&!detainees.has(id),'CUSTODY_LEDGER_MISMATCH');detainees.add(id);return batch!.troopCount;
    });
    invariant(sum(counts)===row.count,'CUSTODY_LEDGER_MISMATCH');
  }
  const recipients=new Set<string>();
  for(const o of state.careOrders){
    const batch=state.rosters.find(r=>r.unitId===o.unitId)?.cohorts.find(b=>b.id===o.cohortId);
    invariant(batch&&batch.status===o.pool&&batch.troopCount===o.troopCount&&!recipients.has(o.cohortId),'CARE_LEDGER_MISMATCH');
    recipients.add(o.cohortId);
  }
  const engaged=new Set<string>();
  for(const e of state.encounters)for(const id of [e.attackerUnitId,e.targetUnitId]){
    invariant(!engaged.has(id)&&state.units.some(u=>u.id===id&&u.troopCount>0),'ENCOUNTER_LOCK');
    engaged.add(id);
  }
  state.balances=totals;
  const kind=month?'month' as const:'week' as const;
  // C5 replies belong to the month even though their revision names the last week.
  const inputs=month?s.script.intents.filter(i=>i.weekIndex===state.weekIndex-1&&(isChoice(i)||i.kind==='act'&&signature(i).phase.startsWith('C'))):
    {intents:c.orders.filter(i=>!isChoice(i)),facts:s.script.facts.filter(i=>i.weekIndex===period)};
  const inputHash=digest(canonical(inputs));
  const body={kind,period,prevHash:s.commits.at(-1)?.hash??s.genesisHash,inputHash,stateHash:digest(canonical(state)),events:c.events,weekRefs:tail.map(x=>x.hash)};
  return {entry:{...body,hash:digest(canonical(body))},history};
}
// A draft may span multiple phases; only the published head is visible to query callers.
export function advance(s:Session,digest:Digest,evaluation:'forward'|'reverse'='forward'):Session {
  const phase=schedule[s.steps%schedule.length]!;

  // Only clone fields written in this phase. Frozen city/army rows remain shared until touched.
  const prior=s.candidate, prev=prior?.state??s.state;
  const state:Snapshot={...prev};
  if(['W0','W1','W2','W5','C3'].includes(phase))state.cities=prev.cities.map(a=>({...a}));
  if(phase==='W0'||phase==='W1')state.shipments=prev.shipments.map(x=>({...x}));
  if(phase==='W0'||phase==='W4'||phase==='W5'){
    state.careOrders=[...prev.careOrders];
    state.units=[...prev.units];
    // Military reducers replace rows; an unchanged cohort keeps its frozen identity.
    state.rosters=prev.rosters.slice();
  }
  if(phase==='W5'){
    state.roads=prev.roads.map(x=>({...x}));
    state.samples=prev.samples.map(x=>({...x,values:[...x.values]}));
  }
  const draft:Candidate={state,coefficients:s.rules.coefficients,gameplay:s.rules.gameplay,
    ...(s.rules.era&&s.rules.scenario?.roadKinds?{eraRoads:s.rules.scenario.roadKinds}:{}),
    ...(s.rules.tacticalAI?{tacticalAI:s.rules.tacticalAI}:{}),siegeAtStart:prior?.siegeAtStart??[],orders:prior?.orders??[],locks:prior?.locks??[],inquiries:phase==='W0'?[]:prior?.inquiries??[],taken:phase==='W4'?[]:prior?.taken??[],events:[...(prior?.events??[])],lanes:phase==='W2'?prior!.lanes.map(x=>({...x})):prior?.lanes??[],
    hunger:prior?.hunger??[],
    attacks:phase==='W0'?[]:prior?.attacks??[],rests:phase==='W0'?[]:prior?.rests??[],expected:{...(prior?.expected??prev.balances)}};
  runPhase(draft,phase,s.script,s.rules,digest,evaluation);
  if(phase==='W5'||phase==='C1'){
    const changedCities=state.controls.filter(x=>prev.controls.find(y=>x.cityId===y.cityId)?.militaryControlId!==x.militaryControlId).map(x=>x.cityId);
    const changedRoads=state.roads.filter(x=>prev.roads.find(y=>x.id===y.id)?.open!==x.open).map(x=>x.id);
    if(changedCities.length||changedRoads.length){
      state.mapVersion++;
      emit(draft,phase,'authority','mapRevised',{mapVersion:state.mapVersion,changedCities,changedRoads});
    }
    if(phase==='C1')state.pendingAccess=state.controls.filter(x=>prev.controls.find(y=>y.cityId===x.cityId)?.legalOwnerId!==x.legalOwnerId).map(x=>x.cityId);
  }
  if(phase==='W6'||phase==='C6'){
    let pathArchive=s.pathArchive;
    if(phase==='W6'&&state.domains.life&&state.weekIndex%12===1){
      const closed=archiveClosedPaths(state.domains.life as LifeState,pathArchive,state.weekIndex);
      if(closed.archive!==pathArchive){
        state.domains={...state.domains,life:closed.state};
        pathArchive=closed.archive;
      }
    }
    const {entry,history}=seal(s,draft,phase,digest);
    return deepFreeze({...s,steps:s.steps+1,state:draft.state,history,pathArchive,candidate:null,commits:[...s.commits,entry]});
  }
  return deepFreeze({...s,steps:s.steps+1,candidate:draft});
}
export function advanceBy(s:Session,n:number,digest:Digest):Session {
  invariant(Number.isSafeInteger(n)&&n>=0,'INVALID_STEPS');
  for(let i=0;i<n;i++)s=advance(s,digest);return s;
}
export function project(s:Session,seatId:string):SeatView & {court:unknown;domains:States} {
  const seat=s.state.seats.find(a=>a.id===seatId);if(!seat)throw Error('NOT_AUTHORIZED');
  const cities=visibleCities(s.state,seat).filter(city=>!s.state.pendingAccess.includes(city.id));
  const units=visibleUnits(s.state,seat).filter(u=>!s.state.pendingAccess.includes(u.cityId));
  return {seatId,weekIndex:s.state.weekIndex,domains:views(s.state,seat,s.rules.gameplay,s.pathArchive),court:courtView(s.state.court,seat),cities,units,remaining:s.state.remaining.find(x=>x.seatId===seatId)?.points??0};
}
export function projectEvents(s:Session,seatId:string,after=0){
  const seat=s.state.seats.find(a=>a.id===seatId);if(!seat)throw Error('NOT_AUTHORIZED');
  return since(s.history,seat,after);
}
// Normalize the entire stream for ID conflicts, but only append to the open window.
function appendInputs(s:Session,orders:readonly Intent[],digest:Digest):Session{
  if(!orders.length)return s;
  const fresh=createWorld({...s.script,intents:[...s.script.intents,...orders]},s.rules,digest);
  invariant(fresh.genesisHash===s.genesisHash,'GENESIS_MISMATCH');
  return deepFreeze({...s,script:fresh.script});
}
export function enqueue(s:Session,orders:readonly Intent[],digest:Digest):Session{
  if(s.candidate||!['M0','W0'].includes(schedule[s.steps%schedule.length]!)||
    orders.some(i=>i.weekIndex!==s.state.weekIndex||isChoice(i)))throw Error('WINDOW_CLOSED');
  return appendInputs(s,orders,digest);
}
// Only the published season-end W6 head can accept the collector's C5 locks.
export function enqueueC5(s:Session,orders:readonly Intent[],digest:Digest):Session{
  const week=s.state.weekIndex-1,head=s.commits.at(-1);
  if(s.candidate||schedule[s.steps%schedule.length]!=='C1'||week%12!==11||head?.kind!=='week'||head.period!==week||
    orders.some(i=>i.weekIndex!==week||!isChoice(i)))throw Error('WINDOW_CLOSED');
  const next=appendInputs(s,orders,digest),locked=new Set<string>();
  for(const i of next.script.intents)if(i.weekIndex===week&&isChoice(i)){
    invariant(!locked.has(i.seatId),'invalidChoice');locked.add(i.seatId);
  }
  return next;
}
// Replay-backed archive. Reconstruct the candidate too; never trust an incoming state object.
export function save(s:Session,digest:Digest){return {version,scriptHash:digest(canonical(s.script)),manifestHash:s.rules.manifestHash,lock:s.rules.lock,genesisHash:s.genesisHash,script:s.script,steps:s.steps,state:s.state,commits:s.commits};}
export function restore(raw:unknown,rules:CompiledRuleset,digest:Digest):Session {
  const archive=raw as ReturnType<typeof save>;
  invariant(archive&&archive.version===version&&archive.manifestHash===rules.manifestHash&&canonical(archive.lock)===canonical(rules.lock),'RULESET_MISMATCH');
  invariant(Number.isSafeInteger(archive.steps)&&archive.steps>=0&&archive.steps<=39000,'INVALID_STEPS');
  invariant(archive.scriptHash===digest(canonical(archive.script)),'INPUT_MISMATCH');
  const result=advanceBy(createWorld(archive.script,rules,digest),archive.steps,digest);
  invariant(canonical(save(result,digest))===canonical(raw),'ARCHIVE_MISMATCH');return result;
}
