import type {Frame,Notice,Scalar} from '../../protocol/domain.ts';
import type {Seat} from '../../protocol/model.ts';
import type {CourtState} from '../rules/court.ts';
import type {PoliticsState} from '../rules/politics.ts';
import type {LifeState} from '../rules/life.ts';
import {battleFacts} from '../domain/battle-facts.ts';
import {compare} from './canonical.ts';

type Seal='W6'|'C6';
type RecordData=Record<string,unknown>;
type Reading=Record<string,Scalar>;
type Entry={kind:string;data:Reading};
type Page={weekIndex:number;phase:Seal;start:number;entries:Entry[]};
type Stream={length:number;pages:Page[]};
type Inbox=Stream & {seatId:string;characterId:string;factionId:string;cities:string[];units:string[]};
export type Visibility={public:Stream;inboxes:Inbox[]};

export function blankVisibility():Visibility {
  return {public:{length:0,pages:[]},inboxes:[]};
}

function record(value:unknown):value is RecordData {
  return value!==null && typeof value==='object' && !Array.isArray(value);
}
function count(value:unknown):value is number {
  return typeof value==='number' && Number.isSafeInteger(value) && value>=0 && !Object.is(value,-0);
}
function oneOf(value:unknown,choices:readonly string[]):value is string {
  return typeof value==='string' && choices.includes(value);
}
// Numeric and boolean readings only. References and enums need their own policy.
function readings(d:RecordData,fields:readonly string[]):Reading {
  const out:Reading={};
  for(const field of fields){
    const value=d[field];
    if(count(value)||typeof value==='boolean')out[field]=value;
  }
  return out;
}

// The journal may be ordered by secret keys. Order only the redacted, fixed-shape
// records; the page's implicit sequence numbers count no other recipient's events.
function append(stream:Stream,weekIndex:number,phase:Seal,entries:Entry[]):Stream {
  if(!entries.length)return stream;
  const sorted=entries.map(entry=>({entry,key:JSON.stringify(entry)}))
    .sort((a,b)=>compare(a.key,b.key)).map(x=>x.entry);
  const page={weekIndex,phase,start:stream.length+1,entries:sorted};
  return {length:stream.length+entries.length,pages:[...stream.pages,page]};
}

function samePerson(box:Inbox,seat:Seat){
  return box.seatId===seat.id && box.characterId===(seat.characterId??'') && box.factionId===seat.factionId;
}

type ScopeWorld=Pick<Frame,'cities'|'units'|'controls'|'seats'> & {
  domains?:Record<string,unknown>;pendingAccess?:readonly string[];court?:CourtState;
};
type Scope={cities:Set<string>;units:Set<string>;active:boolean};

// Occupation, a pending C1 transfer or stale legal title cannot grant accounts
// or command. Build this index just once for the whole set of W6/C6 inboxes.
function administered(world:ScopeWorld,legal=new Map(world.cities.map(c=>[c.id,c.ownerId])),pending=new Set(world.pendingAccess)){
  const owners=new Map<string,string>();
  for(const c of world.controls)if(legal.get(c.cityId)===c.legalOwnerId && c.administrationId===c.legalOwnerId &&
    c.militaryControlId===c.legalOwnerId && !pending.has(c.cityId))owners.set(c.cityId,c.legalOwnerId);
  return owners;
}

type WindowSeal={phase:Seal;prior:Inbox|undefined;grant:RecordData|undefined};

// A single-seat query need not build these tables. At seal time share them
// across seats, but still check the complete binding within each seat bucket.
function scopeIndex(world:ScopeWorld,pending:Set<string>,owners:Map<string,string>){
  const politics=world.domains?.politics as PoliticsState|undefined;
  const life=world.domains?.life as LifeState|undefined;
  const seats=new Map<string,Seat>(),lives=new Map<string,LifeState['lives'][number]>();
  for(const seat of world.seats)if(!seats.has(seat.id))seats.set(seat.id,seat);
  for(const row of life?.lives??[])if(!lives.has(row.id))lives.set(row.id,row);
  return {seats,lives,pending,
    authority:Map.groupBy(politics?.authority??[],x=>x.seatId),
    suspended:Map.groupBy(politics?.suspended??[],x=>x.seatId),
    commands:Map.groupBy(politics?.commands??[],x=>x.seatId),
    controls:Map.groupBy(world.controls,c=>c.cityId),
    citiesByOwner:Map.groupBy(owners,([,owner])=>owner),
    byCity:Map.groupBy(world.units,u=>u.cityId),byOwner:Map.groupBy(world.units,u=>u.ownerId),
    byUnit:Map.groupBy(world.units,u=>u.id)};
}

// The politics snapshot is the Genesis / most recent W0 grant. A caller's
// retained Seat (even with the same seatId) cannot authenticate its successor.
export function officeScope(world:ScopeWorld,seat:Seat,owners=administered(world),seal?:WindowSeal):Scope {
  return resolveScope(world,seat,owners,seal);
}

function resolveScope(world:ScopeWorld,seat:Seat,owners:Map<string,string>,seal?:WindowSeal,index?:ReturnType<typeof scopeIndex>):Scope {
  const cities=new Set<string>(),units=new Set<string>(),denied={cities,units,active:false};
  const current=index?index.seats.get(seat.id):world.seats.find(a=>a.id===seat.id);
  if(!current||current.characterId!==seat.characterId||current.factionId!==seat.factionId||current.role!==seat.role||
     current.cityId!==seat.cityId||current.weeklyActionLimit<=0||seat.weeklyActionLimit<=0||seat.factionId==='neutral')return denied;
  const politics=world.domains?.politics as PoliticsState|undefined;
  const matches=(x:PoliticsState['suspended'][number])=>x.seatId===seat.id && x.factionId===seat.factionId &&
    x.characterId===(seat.characterId??seat.id);
  const auth=(index?index.authority.get(seat.id):politics?.authority)?.find(matches);
  const suspended=index?index.suspended.get(seat.id):politics?.suspended;
  const life=index?(seat.characterId===undefined?undefined:index.lives.get(seat.characterId)):
    (world.domains?.life as LifeState|undefined)?.lives.find(x=>x.id===seat.characterId);
  if(life?.deathEventId||life?.suspended)return denied;
  if(world.domains && Object.hasOwn(world.domains,'politics')){
    if(!seat.role||!auth||!(auth.limit>0)||!Array.isArray(auth.cityIds)||suspended?.some(matches)||
       !(auth.role===seat.role||auth.role==='commander'&&seat.role==='general'))return denied;
  }
  const grant=seal?.grant,scope=grant?.scope;
  if(grant && (grant.characterId!==(seat.characterId??seat.id)||!Array.isArray(scope)||
     (grant.roles!==undefined&&(!Array.isArray(grant.roles)||!grant.roles.includes(auth?.role??seat.role)))))return denied;
  // Preserve the original faction/city snapshot contract only for legacy
  // scripts. Their event inboxes already used the narrower office policy.
  const legacy=!seal&&!politics;
  if(seat.role==='ruler'||legacy&&!seat.cityId){
    const authorized=auth&&new Set(auth.cityIds),granted=Array.isArray(scope)?new Set(scope):undefined;
    const previous=seal?.phase==='C6'?new Set(seal.prior?.cities):undefined;
    const sites=index?index.citiesByOwner.get(seat.factionId)??[]:owners;
    for(const [id,owner] of sites){
      if(owner!==seat.factionId||authorized&&!authorized.has(id)||granted&&!granted.has(id)||previous&&!previous.has(id))continue;
      cities.add(id);
    }
  }else if((legacy||seat.role==='governor')&&seat.cityId!==undefined){
    const id=seat.cityId;
    if(owners.get(id)===seat.factionId&&(!auth||auth.cityIds.includes(id))&&(!Array.isArray(scope)||scope.includes(id))&&
       (seal?.phase!=='C6'||seal.prior?.cities.includes(id)))cities.add(id);
  }
  // cityIds is an administrative scope, empty for generals. As in canDirect,
  // their posting and accepted, character-bound commands grant units, not L4/5.
  const commands=index?index.commands.get(seat.id):politics?.commands;
  const orders=new Set(seat.role==='general'?commands?.filter(x=>matches(x)&&x.status==='obey').map(x=>x.unitId):[]);
  let candidates=world.units;
  if(index){
    if(seat.role==='ruler')candidates=index.byOwner.get(seat.factionId)??[];
    else {
      candidates=seat.cityId===undefined?[]:index.byCity.get(seat.cityId)??[];
      if(orders.size)candidates=candidates.concat([...orders].flatMap(id=>index.byUnit.get(id)??[]));
    }
  }
  const previousUnits=seal?.phase==='C6'?new Set(seal.prior?.units):undefined;
  for(const u of candidates){
    if(u.ownerId!==seat.factionId||previousUnits&&!previousUnits.has(u.id))continue;
    if(index?index.pending.has(u.cityId):world.pendingAccess?.includes(u.cityId))continue;
    const posted=seat.role==='general'&&seat.cityId===u.cityId;
    if(owners.get(u.cityId)!==seat.factionId){
      const controls=index?index.controls.get(u.cityId):world.controls;
      const occupied=controls?.some(c=>c.cityId===u.cityId&&c.militaryControlId===seat.factionId&&c.legalOwnerId!==seat.factionId);
      if(occupied&&(seat.role==='ruler'||posted))units.add(u.id);
      continue;
    }
    if(cities.has(u.cityId)||posted||orders.has(u.id))units.add(u.id);
  }
  return {cities,units,active:true};
}

// No implicit publication by ledger, faction membership or presence of a seatId.
function publicReading(key:string,d:RecordData,phase:Seal,legal:Map<string,string>):Reading|undefined {
  if(key==='information:lossObserved' && count(d.loss))return {loss:d.loss};
  if(phase!=='C6')return;
  if(key==='authority:controlSettled' && typeof d.cityId==='string' && typeof d.legalOwnerId==='string' &&
     legal.get(d.cityId)===d.legalOwnerId)return {cityId:d.cityId,legalOwnerId:d.legalOwnerId};
  if(key==='authority:meritPublished' && typeof d.publicFactId==='string' && /^merit\.[1-9]\d*$/.test(d.publicFactId) &&
     typeof d.characterId==='string' && d.characterId && d.meritKind==='spyDetected' && count(d.delta))
    return {publicFactId:d.publicFactId,characterId:d.characterId,meritKind:d.meritKind,delta:d.delta};
  if(key==='information:credibilityClosed' && typeof d.factionId==='string' && count(d.deduction) && count(d.next) &&
     d.next<=100 && oneOf(d.tier,['卓著','可盟','观望','难信','共伐之']))
    return {factionId:d.factionId,deduction:d.deduction,next:d.next,tier:d.tier};
  if((key==='information:casePublished'||key==='information:credibilityBasis') && typeof d.publicFactId==='string' && /^court\.[1-9]\d*$/.test(d.publicFactId)){
    const facts=d.publicFacts;
    if(record(facts) && facts.actionType==='ambush' && typeof facts.liableFactionId==='string' && count(facts.assessed))
      return {publicFactId:d.publicFactId,actionType:facts.actionType,liableFactionId:facts.liableFactionId,assessed:facts.assessed};
  }
}

function privateReading(key:string,d:RecordData,seat:Seat,scope:Scope,phase:Seal,pathIds:readonly string[]):Reading|undefined {
  const own=d.seatId===seat.id && (d.characterId===undefined||d.characterId===(seat.characterId??seat.id));
  if(own)switch(key){
    case 'authority:accepted':case 'authority:rejected': {
      // Only the issuer's own intent reference, never a target, batch or source key.
      if(typeof d.id!=='string'||!d.id)return;
      const receipt:Reading={id:d.id};
      if(key==='authority:accepted' && count(d.remaining))receipt.remaining=d.remaining;
      if(key==='authority:rejected')receipt.reason=oneOf(d.reason,['NO_WAL','ID_CONFLICT','quotaShort','outOfScope','approvalMissing'])?d.reason:'NOT_AUTHORIZED';
      return receipt;
    }
    case 'authority:weekBudgetOpened':return readings(d,['weeklyActionLimit','weeklyActionsLeft']);
    case 'authority:planAdmission':return readings(d,['active','limit']);
    case 'authority:tacticalRedirected':return readings(d,['tacticalReserve']);
    case 'relationship:pathChosen':
      if(phase==='C6' && seat.characterId && d.characterId===seat.characterId && oneOf(d.cardId,pathIds))
        return {cardId:d.cardId,...readings(d,['seasonIndex','pathRank'])};
      return;
    case 'information:inquiryAccepted':
      if(oneOf(d.method,['open','covert','cross']))return {method:d.method,...readings(d,['threshold'])};
      return;
  }
  if(key==='information:evidenceFrozen' && d.holderId===seat.id && count(d.establishedWeekIndex) &&
     (d.characterId===undefined||d.characterId===seat.characterId))return {establishedWeekIndex:d.establishedWeekIndex};
  if(key==='authority:meritPosted' && seat.characterId && d.characterId===seat.characterId)
    return readings(d,['delta','politicalMerit']);

  const cityId=d.cityId;
  if(typeof cityId==='string' && scope.cities.has(cityId)){
    switch(key){
      case 'authority:governed':return {cityId,...readings(d,['efficiency','siege'])};
      case 'material:produced':return {cityId,...readings(d,['grain','gold'])};
      case 'material:fed':return {cityId,...readings(d,['need','paid','wasteMilli'])};
      case 'material:attrition':return {cityId,...readings(d,['cityMorale'])};
      case 'material:populationClosed':return {cityId,...readings(d,['populationPersons'])};
      case 'material:bankFunded':return {cityId,...readings(d,['amount'])};
      case 'material:assaultRound':return {cityId,...readings(d,['round','gate','resistance'])};
      case 'authority:siegeSet':return {cityId,...readings(d,['encirclement'])};
      case 'relationship:pressure':return {cityId,...readings(d,['pressure'])};
      case 'relationship:alienation':return {cityId,...readings(d,['alienation'])};
    }
  }
  if(key==='material:dispatched'||key==='material:delivered'||key==='material:personsMoved'){
    const result:Reading={};
    if(typeof d.fromCityId==='string' && scope.cities.has(d.fromCityId))result.fromCityId=d.fromCityId;
    if(typeof d.toCityId==='string' && scope.cities.has(d.toCityId))result.toCityId=d.toCityId;
    if(Object.keys(result).length && (d.ownerId===undefined||d.ownerId===seat.factionId))
      return {...result,...readings(d,['amount','persons','dueWeekIndex'])};
  }
  const unitId=d.unitId;
  if(typeof unitId!=='string'||!scope.units.has(unitId))return;
  switch(key){
    case 'material:unitExited':return {unitId,...readings(d,['dead','wounded','captured','routed'])};
    case 'material:musterReserved':case 'material:musterReleased':case 'material:mustered':
      return {unitId,...readings(d,['amount','persons','paid'])};
    case 'material:trained':case 'material:rested':return {unitId,...readings(d,['paid','morale'])};
    case 'material:trainingReleased':case 'material:restReleased':return {unitId,...readings(d,['amount'])};
    case 'material:careStarted':case 'material:careProgress':case 'material:rejoined':
      return {unitId,...readings(d,['troopCount','progress','eligible','ready','paid'])};
    case 'material:serviceMoved':case 'material:rosterReformed':return {unitId,...readings(d,['count'])};
    case 'authority:marchOrdered':case 'material:transitAdvanced':case 'information:reinforcementDelayed':
      return {unitId,...readings(d,['etaWeekIndex','edgeLeft'])};
    case 'information:routeLost':case 'information:contactFound':case 'information:reinforcementCancelled':return {unitId};
  }
}

type Scoped={key:string;kind:string;data:RecordData;battle?:Entry};
type Buckets=Map<string,Scoped[]>;
function bucket(table:Buckets,id:unknown,row:Scoped){
  if(typeof id!=='string')return;
  const rows=table.get(id);
  if(rows)rows.push(row);
  else table.set(id,[row]);
}

// A route is only a candidate, never an authorization. Index each occurrence
// separately: a transfer can match twice but two equal notices must both count.
function noticeIndex(){
  const seats:Buckets=new Map(),characters:Buckets=new Map(),cities:Buckets=new Map(),units:Buckets=new Map();
  function add(row:Scoped,phase:Seal){
    const {key,kind,data}=row;
    if(key==='material:battleRound'||key==='material:battleResolved'){
      if(phase!=='W6')return;
      const facts=battleFacts(data),round=count(data.round)?{round:data.round}:{};
      for(const loss of facts.losses)bucket(units,loss.unitId,{...row,battle:{kind,data:{...loss,...round}}});
      // Contributions disclose an effective strike, never the opponent's split.
      for(const {unitId,loss} of facts.contributions)bucket(units,unitId,{...row,
        battle:{kind:'battleContribution',data:{unitId,...round,contributed:loss>0}}});
      return;
    }
    bucket(seats,data.seatId,row);
    bucket(seats,data.holderId,row);
    if(key==='authority:meritPosted')bucket(characters,data.characterId,row);
    bucket(cities,data.cityId,row);
    bucket(cities,data.fromCityId,row);
    bucket(cities,data.toCityId,row);
    bucket(units,data.unitId,row);
  }
  function candidates(seat:Seat,access:Scope){
    const found=new Set(seats.get(seat.id));
    if(seat.characterId)for(const row of characters.get(seat.characterId)??[])found.add(row);
    for(const id of access.cities)for(const row of cities.get(id)??[])found.add(row);
    for(const id of access.units)for(const row of units.get(id)??[])found.add(row);
    return found;
  }
  return {add,candidates};
}

export function capture(prior:Visibility,world:Frame & ScopeWorld,events:readonly Notice[],phase:'W6'|'C6',
  pathIds:readonly string[]=['a','b','c']):Visibility {
  // W6 has already advanced the world cursor; C6 closes the same fourth week.
  const weekIndex=Math.max(0,world.weekIndex-1);
  const legal=new Map(world.cities.map(c=>[c.id,c.ownerId])),pending=new Set(world.pendingAccess);
  const owners=administered(world,legal,pending),index=scopeIndex(world,pending,owners);
  const frozen=new Map<string,RecordData>(),shared:Entry[]=[];
  const scoped=noticeIndex();
  for(const {kind,ledger,data} of events){
    if(!record(data))continue;
    const key=ledger+':'+kind;
    if(key==='authority:authorityFrozen' && typeof data.seatId==='string')frozen.set(data.seatId,data);
    const visible=publicReading(key,data,phase,legal);
    if(visible)shared.push({kind,data:visible});
    else scoped.add({key,kind,data},phase);
  }
  // Match this month's assessments, not the number of notices: a new C4
  // grant for the same faction may coexist with a debit due today.
  for(const row of shared)if(row.kind==='credibilityClosed'){
    const applied=events.filter(e=>e.ledger==='information' && e.kind==='responsibilityApplied' &&
      record(e.data) && e.data.liableFactionId===row.data.factionId);
    if(!applied.length)throw Error('MISSING_PUBLIC_BASIS');
    for(const {data} of applied){
      if(!record(data))throw Error('MISSING_PUBLIC_BASIS');
      const proof=world.court?.cases.find(c=>c.actorId===data.liableFactionId &&
        c.proof?.responsibilityId===data.responsibilityId)?.proof;
      if(!proof?.grant || proof.appliedMonthIndex!==Math.floor(weekIndex/4) ||
         !shared.some(e=>(e.kind==='casePublished'||e.kind==='credibilityBasis') &&
           e.data.publicFactId===proof.publicFactId && e.data.liableFactionId===data.liableFactionId &&
           e.data.assessed===data.assessed))throw Error('MISSING_PUBLIC_BASIS');
    }
  }
  const previous=new Map(prior.inboxes.map(box=>[box.seatId,box]));
  const inboxes=world.seats.map(seat=>{
    const last=previous.get(seat.id);
    const old=last && samePerson(last,seat)?last:undefined;
    const grant=frozen.get(seat.id);
    const access=resolveScope(world,seat,owners,{phase,prior:old,grant},index);
    const entries=[...shared];
    for(const {key,kind,data,battle} of scoped.candidates(seat,access)){
      // A bare seat reference cannot bind a predecessor's receipt. After W0
      // the new occupant can still receive current city and unit reports.
      const personal=data.seatId===seat.id||data.holderId===seat.id;
      if((!access.active || (last && !old && (phase==='C6'||personal&&world.domains?.politics))) &&
         (!seat.characterId || data.characterId!==seat.characterId))continue;
      if(battle){
        entries.push({kind:battle.kind,data:{...battle.data}});
        continue;
      }
      const reading=privateReading(key,data,seat,access,phase,pathIds);
      if(!reading)continue;
      // Unit command is not a grant to inspect the treasury or its releases.
      if(world.domains?.politics && seat.role==='general' && typeof reading.unitId==='string'){
        delete reading.paid;
        delete reading.amount;
      }
      // An invalid value is not a zero or a placeholder notification. Only
      // explicitly defined status changes can stand on a unit reference alone.
      const status=key==='material:careStarted'||key==='information:routeLost'||
        key==='information:contactFound'||key==='information:reinforcementCancelled';
      if(status || Object.keys(reading).some(field=>!['cityId','unitId','fromCityId','toCityId'].includes(field)))
        entries.push({kind,data:reading});
    }
    // On succession restart from public history, not even the previous private cursor.
    const stream=append(old??prior.public,weekIndex,phase,entries);
    return {seatId:seat.id,characterId:seat.characterId??'',factionId:seat.factionId,
      cities:[...access.cities].sort(compare),units:[...access.units].sort(compare),length:stream.length,pages:stream.pages};
  });
  return {public:append(prior.public,weekIndex,phase,shared),inboxes};
}

export function since(v:Visibility,seat:Seat,after:number):unknown[] {
  if(!count(after))return [];
  const stream=v.inboxes.find(box=>samePerson(box,seat));
  if(!stream||after>=stream.length)return [];
  // Pages are contiguous but variable-sized. Find the first one containing
  // an unread seq without walking the already acknowledged history.
  const pages=stream.pages;
  let lo=0,hi=pages.length;
  while(lo<hi){
    const mid=Math.floor((lo+hi)/2),page=pages[mid]!;
    if(page.start+page.entries.length-1<=after)lo=mid+1;
    else hi=mid;
  }
  const result:unknown[]=[];
  for(let p=lo;p<pages.length;p++){
    const {start,entries,phase,weekIndex}=pages[p]!;
    for(let i=Math.max(0,after-start+1);i<entries.length;i++){
      const {kind,data}=entries[i]!;
      result.push({seatId:seat.id,seq:start+i,phase,weekIndex,kind,data:{...data}});
    }
  }
  return result;
}
