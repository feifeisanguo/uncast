// Authority-side helpers. Input is a frozen slice or the core's private candidate.
import type {City,Genesis,Intent,Seat,Unit, Roster, Road, Border} from '../../protocol/model.ts';
import {compare,canonical} from './canonical.ts';
import {canPass,blocksAttack} from '../rules/treaties.ts';
import {warCommitments} from '../rules/war.ts';
import {decide,plan,type Observation} from '../ai/decide.ts';
import {eraOrders,type WorksView} from '../ai/era.ts';
import {economy,portBlocked,type EconomyState} from '../rules/economy.ts';
import type {Frame} from '../../protocol/domain.ts';
import {domainFrame} from './slices.ts';
import type {Control} from '../rules/conquest.ts';
import {atPeace,canInvestigate,type CourtState} from '../rules/court.ts';
import {startCare,type CareOrder} from '../rules/recovery.ts';
import {hasActiveTroopType} from '../rules/formation.ts';
import {authorized,militaryOrder} from '../rules/muster.ts';
import {officeScope} from './visibility.ts';
import {findRoute} from '../rules/domain.ts';

export interface Front extends Genesis {
  pendingAccess?:readonly string[];
  domains:Record<string,unknown>;aiMemory:Record<string,unknown>;weekIndex:number;letters:Record<string,number>;controls:Control[];court:CourtState;rosters:Roster[];careOrders:CareOrder[];
  encounters:{attackerUnitId:string;targetUnitId:string}[];
  assaults:{attackerUnitId:string;targetUnitId:string}[];
}
export function controller(s:Front,cityId:string){return s.controls.find(c=>c.cityId===cityId)!.militaryControlId;}
export function controlled(s:Front,city:City){return controller(s,city.id)===city.ownerId;}
export function roadsFor(s:Front,faction:string):Road[]{
  const own=new Set(s.controls.filter(c=>c.militaryControlId===faction||canPass(s.domains.treaties,faction,c.militaryControlId,s.weekIndex)).map(c=>c.cityId));
  const economy=s.domains.economy as EconomyState|undefined;
  const trapped=new Set<string>();
  if(economy?.navy?.fleets.length)for(const city of own){
    if(portBlocked(economy,city,controller(s,city)))trapped.add(city);
  }
  return s.roads.filter(r=>{
    if(!own.has(r.from)||!own.has(r.to))return false;
    if(!trapped.has(r.from)&&!trapped.has(r.to))return true;
    return !economy?.works?.roads.some(e=>e.kind==='water'&&
      (e.from===r.from&&e.to===r.to||e.to===r.from&&e.from===r.to));
  });
}
// An open graph may include transit rights. Those never imply access to the host's stores.
export function logisticsRoute(s:Front,faction:string,from:string,to:string,edge?:{edgeId:string|null;edgeLeft:number}){
  const access=(id:string)=>controller(s,id)===faction||canPass(s.domains.treaties,faction,controller(s,id),s.weekIndex);
  if(!access(from)||controller(s,to)!==faction)return null;
  const roads=roadsFor(s,faction).map(r=>edge?.edgeId===r.id?{...r,cost:edge.edgeLeft}:r);
  const best=findRoute(roads,from,to);
  if(!best||!s.domains.treaties)return best;
  const local=findRoute(roads.filter(r=>controller(s,r.from)===faction&&controller(s,r.to)===faction),from,to);
  return local?.cost===best.cost?local:best;
}
export function passagePairs(s:Front):string[]{
  if(!s.domains.treaties)return [];
  const factions=[...new Set([...s.seats.map(a=>a.factionId),...s.controls.map(c=>c.militaryControlId)])].sort(compare);
  return factions.flatMap(a=>factions.filter(b=>a!==b&&canPass(s.domains.treaties,a,b,s.weekIndex)).map(b=>canonical([a,b])));
}
export function inCombat(s:Front){return [...s.encounters,...s.assaults].flatMap(e=>[e.attackerUnitId,e.targetUnitId]);}
export function visibleCities(s:Front,seat:Seat):City[]{
  const {cities}=officeScope(s,seat);
  return s.cities.filter(c=>cities.has(c.id));
}
export function visibleUnits(s:Front,seat:Seat):Unit[]{
  const {units}=officeScope(s,seat);
  return s.units.filter(u=>units.has(u.id));
}
// Only the original, non-political ruleset grants automatic border contact.
// Redact on the authority side; never pass enemy rows to a controller.
function legacyContacts(s:Front,seat:Seat,borders:Border[],sites:Set<string>):Observation['contacts']{
  const other=new Set(borders.flatMap(b=>[b.fromCityId,b.toCityId]).filter(id=>!sites.has(id)&&!s.pendingAccess?.includes(id)));
  return s.units.filter(u=>other.has(u.cityId)&&u.ownerId!==seat.factionId&&u.troopCount>0&&controller(s,u.cityId)===u.ownerId)
    .map(u=>({unitId:u.id,cityId:u.cityId,factionId:u.ownerId,strengthBand:Number((BigInt(u.troopCount)+99n)/100n)*100,
      defenseKnown:s.cities.find(c=>c.id===u.cityId)!.cityDefense!==undefined}));
}
export function observe(s:Front,seat:Seat,incidentIds:readonly string[]):Observation {
  const access=officeScope(s,seat),sites=access.cities;
  const cities=s.cities.filter(c=>sites.has(c.id)),units=s.units.filter(u=>access.units.has(u.id));
  const borders=(s.borders??[]).filter(b=>sites.has(b.fromCityId)||sites.has(b.toCityId));
  const contacts=s.domains.politics?[]:legacyContacts(s,seat,borders,sites);
  const lockedUnitIds=[...inCombat(s),...warCommitments(s.domains.war)].filter(id=>units.some(u=>u.id===id));
  const recoverableUnitIds=units.filter(u=>{
    const roster=s.rosters.find(r=>r.unitId===u.id);
    return roster&&startCare(u,roster,'preview').some(item=>!s.careOrders.some(o=>o.cohortId===item.cohortId));
  }).map(u=>u.id);
  return {seat,weekIndex:s.weekIndex,cities,units,contacts,borders,lockedUnitIds,recoverableUnitIds,
    remainingOrders:Object.fromEntries(cities.map(x=>[x.id,s.letters[x.id]??0])),
    rangedIds:s.rosters.filter(r=>units.some(u=>u.id===r.unitId)&&hasActiveTroopType(r,'crossbow')).map(r=>r.unitId),
    ...(!access.active?{unavailable:true}:{}),
    incidentIds:!access.active?[]:incidentIds.filter(id=>canInvestigate(s.court,seat,id,s.weekIndex)),
    roads:roadsFor(s,seat.factionId).filter(r=>sites.has(r.from)&&sites.has(r.to)),
    peaceFactionIds:[...new Set(contacts.map(x=>x.factionId))].filter(f=>atPeace(s.court,seat.factionId,f,s.weekIndex)||blocksAttack(s.domains.treaties,seat.factionId,f,s.weekIndex))};
}
// Only the economy display query can grant works. Omit unrelated policy rows:
// quoting their defence modifiers requires a gameplay hook not held by gather.
function planWorks(s:Front & Frame,view:Observation,drafts:Intent[]){
  const {seat,cities,units}=view;
  const state=s.domains.economy as EconomyState|undefined;
  if(!state?.works||seat.controller!=='ai'||seat.role!=='ruler'||!seat.characterId||view.unavailable||!cities.length)return;
  const frame=domainFrame(s,'economy','view');
  if(!frame.seats||!frame.units)return;
  const inputs={accessPending:(id:string)=>!!s.pendingAccess?.includes(id),
    worksAccess:(id:string,cityId:string,unitId?:string)=>id===seat.id&&cities.some(c=>c.id===cityId)&&
      (unitId===undefined||units.some(u=>u.id===unitId&&u.cityId===cityId))};
  const {works,charges}=economy.view({...state,policies:[]},seat,frame,inputs) as {
    works?:WorksView;charges:EconomyState['charges']};
  if(!works)return;
  // The public city balance is gross. Subtract only visible, outstanding
  // reservations; never inspect the economy's private holds or receipts.
  const available=cities.map(city=>({...city,gold:city.gold-charges.filter(q=>q.status==='reserved'&&
    q.walletId==='city:'+city.id).reduce((sum,q)=>sum+q.amount,0)}));
  const key=canonical(['era',seat.id,seat.characterId,seat.factionId]);
  const last=s.aiMemory[key];
  const extra=eraOrders({...view,cities:available},works,drafts,typeof last==='number'?last:undefined);
  if(extra.some(i=>i.action==='equip'))s.aiMemory={...s.aiMemory,[key]:s.weekIndex};
  drafts.push(...extra);
}
export function gather(s:Front & Frame,commands:readonly Intent[],incidentIds:readonly string[],rate:number):Intent[]{
  const orders=commands.filter(x=>x.weekIndex===s.weekIndex);
  // One local AI delegate per faction / office / scope. Never inspect other seats' pending inputs.
  const offices=new Set<string>(), proposed=new Set<string>(), worksFactions=new Set<string>();
  if(s.domains.politics)s.aiMemory={...s.aiMemory};
  for(const seat of [...s.seats].sort((a,b)=>compare(a.id,b.id)))if(seat.controller==='ai'){
    const office=canonical([seat.factionId,seat.role??'legacy',seat.cityId??'',seat.weeklyActionLimit]);
    if(offices.has(office))continue;
    offices.add(office);
    const view=observe(s,seat,incidentIds);view.grainPerThousand=rate;
    view.domains=Object.keys(s.domains).sort(compare);
    const strategy=s.domains.politics?plan(view,s.aiMemory[seat.id]):null;
    if(strategy)s.aiMemory[seat.id]=strategy.memory;
    const drafts=strategy?.orders??decide(view);
    if(seat.role==='ruler'&&!view.unavailable&&view.cities.length&&!worksFactions.has(seat.factionId)){
      worksFactions.add(seat.factionId);
      planWorks(s,view,drafts);
    }
    for(const i of drafts){
      if(i.seatId!==seat.id||i.weekIndex!==s.weekIndex)throw Error('AI_SCOPE');
      const {intentId,seatId,sequence,...payload}=i;
      const key=canonical([seat.factionId,payload]);
      if(proposed.has(key))continue;
      proposed.add(key);orders.push(i);
    }
  }
  return orders.sort((a,b)=>compare(a.seatId,b.seatId)||a.sequence-b.sequence||compare(a.intentId,b.intentId));
}
export function permitted(s:Front,seat:Seat,u:Unit,kind:'attack'|'rest'|'recover'|'hold'){
  const city=s.cities.find(x=>x.id===u.cityId)!;
  if(kind==='attack'||kind==='hold')return militaryOrder(seat,u,city,controller(s,city.id));
  return u.ownerId===seat.factionId&&controlled(s,city)&&authorized(seat,city,kind);
}
export function rebase(cities:readonly City[],controls:readonly Control[]):City[]{
  const next=cities.map(c=>({...c,ownerId:controls.find(x=>x.cityId===c.id)!.legalOwnerId}));
  for(const city of next){
    const own=next.filter(x=>x.ownerId===city.ownerId);
    const capital=own.find(x=>x.capitalId===x.id&&cities.find(y=>y.id===x.id)!.ownerId===city.ownerId)??own[0]!;
    city.capitalId=capital.id;
  }
  return next;
}
export function assertRosterLocks(s:Front){
  const ids=new Set<string>();
  for(const id of inCombat(s)){if(ids.has(id))throw Error('DUPLICATE_LOCK:'+canonical(id));ids.add(id);}
}
