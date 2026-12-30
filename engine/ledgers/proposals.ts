import {signature} from '../../protocol/actions.ts';
import {inquiryThreshold} from '../domain/authority.ts';
import type {Action,Frame,Notice} from '../../protocol/domain.ts';
import type {OrderEffect,TreatyEffect} from '../../protocol/effects.ts';
import type {Phase} from '../../protocol/model.ts';
import {canonical} from '../core/canonical.ts';

function check(ok:unknown):asserts ok {
  if(!ok)throw Error('INVALID_DOMAIN_RECEIPT');
}
function id(value:unknown):value is string {
  return typeof value==='string'&&value.length>0;
}
function count(value:unknown):value is number {
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0&&!Object.is(value,-0);
}

// Only this leaf's raw notices are evidence. No lookup in history, and no
// caller-supplied effect or owner is ever accepted by the posting path.
export function proposeLinkedEffect(world:Readonly<Frame>,order:Readonly<Action>,events:readonly Notice[]):OrderEffect|undefined {
  const {domain,action,seatId,intentId,weekIndex,sequence,args}=order;
  const inquiry=domain==='intel'&&action==='inquire',migration=domain==='economy'&&action==='migrate';
  const rows=events.filter(e=>e.kind==='inquiryAccepted'||e.kind==='personsMoved');
  if(!inquiry&&!migration){check(!rows.length);return;}
  const row=rows[0];
  check(rows.length===1&&row&&(!('source' in row)||row.source===domain));
  const {phase,wal}=signature(order),{worldId}=world,batchId=order.batchId??null;
  // W6 has already advanced the frame when C2 closes the last week.
  check(order.kind==='act'&&id(worldId)&&id(seatId)&&id(intentId)&&count(sequence)&&count(weekIndex)&&
    (batchId===null||id(batchId))&&world.weekIndex===weekIndex+(migration?1:0)&&(!('phase' in row)||row.phase===phase));
  const actor=world.seats.find(a=>a.id===seatId);
  check(actor&&id(actor.factionId));
  const {factionId}=actor,origin={worldId,weekIndex,seatId,factionId,intentId,sequence,batchId};
  // Changing the quote, method, destination or leaf ordinal cannot buy a second posting.
  const businessKey=canonical([worldId,phase,weekIndex,seatId,intentId]);
  function ownedCity(cityId:string){
    const city=world.cities.find(c=>c.id===cityId),control=world.controls.find(c=>c.cityId===cityId);
    check(city&&city.ownerId===factionId&&(!control||control.administrationId===factionId&&
      control.militaryControlId===factionId&&control.legalOwnerId===factionId));
    return city;
  }
  const {cityId}=args;
  check(id(cityId));
  const from=ownedCity(cityId);
  if(inquiry){
    const {caseId,method,letters}=args;
    check(phase==='W0'&&row.kind==='inquiryAccepted'&&row.ledger==='information'&&id(caseId));
    check(method==='open'||method==='covert'||method==='cross');
    check(method==='open'?count(letters)&&letters>=1&&letters<=3:letters===undefined);
    const cityWorkOrder=letters??0,factionQuota=method==='covert'?1:0;
    check(typeof cityWorkOrder==='number');
    const threshold=method==='open'?inquiryThreshold(cityWorkOrder):null;
    check(canonical(row.data)===canonical({inquiryId:intentId,caseId,method,threshold,applicantId:seatId,cityWorkOrder,factionQuota}));
    const source={...origin,domain,action,ledger:row.ledger,receiptKind:row.kind,inquiryId:intentId,caseId,cityId} as const;
    if(method==='open')return {kind:'spendCityWorkOrder',businessKey,phase,source:{...source,method},
      owner:{ledger:'authority',account:'letters',cityId},cost:{wal,cityWorkOrder}};
    if(method==='covert')return {kind:'spendFactionQuota',businessKey,phase,source:{...source,method},
      owner:{ledger:'authority',account:'politics',factionId},cost:{wal,factionQuota:1}};
    return; // Cross-checks have only the host's ordinary WAL cost.
  }
  const {toCityId,persons}=args,flowId=canonical([seatId,intentId]);
  check(migration&&phase==='C2'&&row.kind==='personsMoved'&&row.ledger==='material');
  check(id(toCityId)&&toCityId!==cityId&&count(persons)&&persons>0);
  check(canonical(row.data)===canonical({flowId,fromCityId:cityId,toCityId,persons}));
  const remainingPersons=from.populationPersons,received=ownedCity(toCityId).populationPersons;
  check(count(remainingPersons)&&count(remainingPersons+persons)&&count(received)&&received>=persons);
  return {kind:'relocateVeterans',businessKey,phase,source:{...origin,domain,action,ledger:row.ledger,receiptKind:row.kind,flowId},
    owner:{ledger:'material',account:'registry',fromCityId:cityId,toCityId},cost:{wal,persons},remainingPersons};
}

// Host-produced IDs encode [world, liable faction, behavior]. Standalone
// receipts can also use opaque IDs; never reinterpret a malformed tuple as one.
function matchesLiability(key:string,factionId:string):boolean {
  if(!key.startsWith('['))return true;
  try{
    const parts:unknown=JSON.parse(key);
    return Array.isArray(parts)&&parts.length===3&&id(parts[0])&&parts[1]===factionId&&id(parts[2])&&canonical(parts)===key;
  }catch{return false;}
}

// Only the current module window is evidence. W5 and C4 grants are not
// assessments; treaties alone determines when an authorized case is due.
export function proposeTreatyEffects(signals:readonly (Notice & {source:string})[],phase:Phase,weekIndex:number):TreatyEffect[] {
  const effects:TreatyEffect[]=[];
  for(const signal of signals){
    if(signal.kind!=='treatyPenalty')continue;
    const {source,ledger,kind,data}=signal;
    if(source!=='treaties'||ledger!=='information'||phase!=='C3'||!count(weekIndex)||weekIndex%4!==3||
      ('phase' in signal&&signal.phase!==phase)||('weekIndex' in signal&&signal.weekIndex!==weekIndex)||
      !data||typeof data!=='object')throw Error('INVALID_TREATY_PENALTY');
    const {factionId,responsibilityId,amount}=data as Record<string,unknown>;
    if(!id(factionId)||!id(responsibilityId)||!count(amount)||amount===0||!matchesLiability(responsibilityId,factionId)||
      canonical(data)!==canonical({factionId,responsibilityId,amount}))throw Error('INVALID_TREATY_PENALTY');
    effects.push({kind:'debitCredibility',businessKey:responsibilityId,phase,
      source:{domain:source,ledger,receiptKind:kind,weekIndex,factionId,responsibilityId},
      owner:{ledger,account:'court',factionId},cost:{wal:0,assessed:amount}});
  }
  return effects;
}
