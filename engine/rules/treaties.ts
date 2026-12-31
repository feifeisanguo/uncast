import type {Action,Argument,Context,Domain,Frame,Notice,Params,Signatures} from '../../protocol/domain.ts';
import type {Seat} from '../../protocol/model.ts';
import {specs} from '../../protocol/domains/treaties.ts';
import {canonical,compare} from '../core/canonical.ts';

type Fields<T> = {[K in keyof T]:T[K] extends readonly string[] ? T[K][number] :
  T[K] extends 'flag' ? boolean : T[K] extends 'int'|'score'|'positive' ? number : string};
type DraftSpec = typeof specs.draftTreaty;
type Terms = Omit<Fields<DraftSpec['fields']>,'counterpartyId'> & Partial<Fields<DraftSpec['optional']>>;
type Identity = {seatId:string;characterId:string|null;factionId:string};
type Draft = {terms:Terms;key:string;author:Identity;other:string;week:number;phase:'M1'|'M2'|'M3';signature:string|null};
type Status = 'pending'|'grace'|'fulfilled'|'exempt'|'breach'|'missingReceipt';
type Agreement = {terms:Terms;key:string;beneficiary:string;revokedAt:number|null;delivered:number;due:number;
  status:Status;withdrawal:string|null;disrupted:boolean;receipts:string[]};
type Strength = 'confirmed'|'suspected';
type Copy = {holder:Identity;strength:Strength;incidentId:string};
type Grant = {releasePhase:'W5'|'C4';releaseMonthIndex:number};
type Responsibility = {responsibilityId:string;actor:string;victim:string;week:number;behaviorRef:string;
  labels:string[];assessed:number;grant:Grant|null;applied:boolean;noticeId:string|null;copies:Copy[];cause:boolean};
type Declaration = {declarationId:string;claimantId:string;targetId:string;effectiveWeekIndex:number;cost:number;ended:number|null};
type Campaign = {campaignId:string;targetId:string;sponsorId:string;noticeId:string;responseType:string;count:number;
  responses:{responderId:string;decision:string;willingness:number}[]};
export interface TreatyState {
  drafts:Draft[];agreements:Agreement[];declarations:Declaration[];cases:Responsibility[];campaigns:Campaign[];
  previews:{claimant:Identity;targetId:string;incidentId:string;version:string;week:number}[];
  copies:{responsibilityId:string;actor:string;holder:Identity;strength:Strength;incidentId:string}[];
  receipts:string[];ticks:Record<string,number>;
}
const month=(week:number)=>Math.floor(week/4);
const identity=(s:Seat):Identity=>({seatId:s.id,characterId:s.characterId??null,factionId:s.factionId});
const holds=(h:Identity,s:Seat)=>h.seatId===s.id && h.factionId===s.factionId && h.characterId===(s.characterId??null);
const pair=(a:string,b:string)=>[a,b].sort(compare);
const samePair=(a:string,b:string,x:string,y:string)=>(a===x&&b===y)||(a===y&&b===x);
const between=(g:Agreement,a:string,b:string)=>samePair(g.terms.obligorId,g.beneficiary,a,b);
const active=(g:Agreement,w:number)=>g.terms.startWeekIndex<=w && w<=g.terms.endWeekIndex && (g.revokedAt===null||w<g.revokedAt);
const clauseKey=(t:Pick<Terms,'treatyId'|'revision'|'clauseId'>)=>canonical([t.treatyId,t.revision,t.clauseId]);
const locked=(t:Terms)=>['peace','truce','nonAggression'].includes(t.actionType);
const military=(t:Terms)=>['aid','jointAttack','protection'].includes(t.actionType);
const payment=(t:Terms)=>['grain','gold','tribute'].includes(t.actionType);
const fighting=(s:TreatyState,a:string,b:string,w:number)=>s.declarations.some(d=>samePair(a,b,d.claimantId,d.targetId)&&
  d.effectiveWeekIndex<=w&&(d.ended===null||w<d.ended));
function emit(events:Notice[],kind:string,data:unknown,ledger:Notice['ledger']='relationship') {
  events.push({kind,data,ledger});
}
function controlled(world:Frame,id:string,owner:string) {
  const c=world.controls.find(x=>x.cityId===id);
  return c?.legalOwnerId===owner && c.administrationId===owner && c.militaryControlId===owner &&
    world.cities.some(x=>x.id===id&&x.ownerId===owner);
}

// The map still checks the actual road and its controller. Passage never implies
// mutual access or an edge via a third faction. Helpers work before the W0 tick.
export function canPass(state:unknown,from:string,through:string,weekIndex:number):boolean {
  const s=state as TreatyState|undefined;
  return !!s?.agreements?.some(g=>g.terms.actionType==='passage'&&g.terms.obligorId===through&&
    g.beneficiary===from&&active(g,weekIndex))&&!fighting(s,from,through,weekIndex);
}
export function blocksAttack(state:unknown,from:string,target:string,weekIndex:number):boolean {
  return !!(state as TreatyState|undefined)?.agreements?.some(g=>locked(g.terms)&&between(g,from,target)&&active(g,weekIndex));
}

// Economy needs only the first qualifying right's stable key, not the terms or parties.
export function tradeRight(state:unknown,a:string,b:string,week:number,openRoadIds:readonly string[],allowAlliance:boolean) {
  const s=state as TreatyState|undefined;
  return s?.agreements.find(g=>between(g,a,b)&&active(g,week)&&
    ((allowAlliance&&g.terms.actionType==='alliance')||
      (g.terms.actionType==='trade'&&g.terms.roadId!==undefined&&openRoadIds.includes(g.terms.roadId))))?.key;
}

function validateTerms(t:Terms,parties:string[],ctx:Context):string|undefined {
  const {startWeekIndex:start,endWeekIndex:end,etaWeekIndex:eta,actionType:kind}=t;
  if(!parties.includes(t.obligorId))return 'unauthorizedParty';
  if(start<ctx.weekIndex||start>end||eta!==undefined&&(eta<start||eta>end))return 'outsideTerm';
  if(t.exit==='notice'&&kind!=='passage')return 'incompleteClause';
  if(t.targetCityId!==undefined&&!military(t)&&!payment(t)&&kind!=='cession')return 'incompleteClause';
  if(t.roadId!==undefined&&!['passage','trade'].includes(kind)&&!military(t)&&!payment(t))return 'incompleteClause';
  if(t.roadId!==undefined&&!ctx.world.roads.some(x=>x.id===t.roadId))return 'unknownRoad';
  if(kind==='trade') {
    if(!t.roadId||t.tariffPermille===undefined||t.tariffPermille<0||t.tariffPermille>1000)return 'incompleteClause';
  } else if(t.tariffPermille!==undefined)return 'incompleteClause';
  if(kind==='passage'&&t.roadId!==undefined) {
    const r=ctx.world.roads.find(x=>x.id===t.roadId)!;
    if(!controlled(ctx.world,r.from,t.obligorId)||!controlled(ctx.world,r.to,t.obligorId))return 'unauthorizedParty';
    // The host asks for a faction right, not an edge. Do not silently turn a
    // one-road grant into transit on unrelated roads owned by the grantor.
    if(ctx.world.roads.some(edge=>edge.id!==r.id&&[edge.from,edge.to].some(id=>controlled(ctx.world,id,t.obligorId))))return 'unsupportedAccessScope';
  }
  if(military(t)) {
    if(t.theaterId&&!ctx.states.inTheater?.(t.theaterId))return 'unknownTheater';
    if(t.targetCityId&&!ctx.world.cities.some(c=>c.id===t.targetCityId))return 'invalidTarget';
    if(!!t.targetCityId===!!t.theaterId||!t.enemyId||parties.includes(t.enemyId)||eta===undefined)return 'incompleteClause';
  } else if(t.enemyId!==undefined||t.theaterId!==undefined||eta!==undefined)return 'incompleteClause';
  if(payment(t)||military(t)) {
    if(!t.required)return 'incompleteClause';
    if(payment(t)&&(!t.targetCityId||!controlled(ctx.world,t.targetCityId,parties.find(p=>p!==t.obligorId)!)))return 'invalidRecipient';
  } else if(t.required!==undefined)return 'incompleteClause';
  if(kind==='cession'&&(!t.targetCityId||end%4!==3||!controlled(ctx.world,t.targetCityId,t.obligorId)))return 'invalidCession';
  if(t.experimentalFlex||t.minimumPermille!==undefined||t.graceWeeks!==undefined) {
    if(!['aid','grain'].includes(kind)||!t.minimumPermille||t.minimumPermille>1000||!t.graceWeeks||
      t.excuse!=='closure'||!t.roadId)return 'invalidFlexClause';
  }
  if(t.excuse==='closure'&&!t.roadId)return 'incompleteClause';
}

// Only individually accepted drafts and signatures enter this pipeline. Never
// inspect ctx.orders: it includes rejected orders and even rolled-back batches.
function negotiate(s:TreatyState,ctx:Context,o:Action,a:Seat,events:Notice[]):string|undefined {
  const {counterpartyId:other,...terms}=o.args as Fields<DraftSpec['fields']> & Partial<Fields<DraftSpec['optional']>>;
  const parties=pair(a.factionId,other),week=ctx.weekIndex;
  if(other===a.factionId||!ctx.world.seats.some(x=>x.factionId===other&&x.role==='ruler'))return 'unauthorizedParty';
  const key=canonical([parties,clauseKey(terms)]);
  const draft=s.drafts.find(d=>d.key===key&&d.author.factionId===a.factionId&&d.week===week);
  if(o.action==='draftTreaty') {
    const error=validateTerms(terms,parties,ctx);
    if(error)return error;
    if(draft||s.agreements.some(g=>g.terms.treatyId===terms.treatyId&&g.terms.clauseId===terms.clauseId&&
      between(g,a.factionId,other)&&(terms.revision<=g.terms.revision||terms.startWeekIndex<=g.terms.endWeekIndex)))return 'revisionConflict';
    s.drafts.push({terms,key,author:identity(a),other,week,phase:'M1',signature:null});
    emit(events,'treatyDrafted',{treatyId:terms.treatyId,revision:terms.revision,partyIds:parties,clauseIds:[terms.clauseId]});
  } else {
    if(!draft||draft.phase!=='M3'||!holds(draft.author,a))return 'invalidReveal';
    if(draft.signature!==null)return 'duplicateSignature';
    draft.signature=o.intentId;
  }
}
function match(s:TreatyState,ctx:Context,events:Notice[]) {
  const week=ctx.weekIndex;
  const pending=s.drafts.filter(d=>d.week===week&&d.signature!==null).sort((a,b)=>compare(a.key,b.key)||compare(a.author.factionId,b.author.factionId));
  for(const d of pending) {
    const t=d.terms,peer=pending.find(p=>p.key===d.key&&p.author.factionId===d.other&&p.other===d.author.factionId);
    if(!peer||canonical(peer.terms)!==canonical(t)||
      locked(t)&&s.declarations.some(x=>x.effectiveWeekIndex===week&&samePair(x.claimantId,x.targetId,d.author.factionId,d.other))||![peer,d].every(p=>ctx.world.seats.some(a=>a.role==='ruler'&&holds(p.author,a)))||
      s.agreements.some(g=>g.terms.treatyId===t.treatyId&&g.terms.clauseId===t.clauseId&&between(g,d.other,d.author.factionId)&&
        g.key!==d.key&&g.terms.endWeekIndex>=t.startWeekIndex)) {
      emit(events,'agreementUnmatched',{orderId:d.signature,counterpartyId:d.other});continue;
    }
    if(compare(d.author.factionId,d.other)>0)continue;
    const beneficiary=t.obligorId===d.other?d.author.factionId:d.other;
    const g:Agreement={terms:t,key:d.key,beneficiary,revokedAt:null,delivered:0,due:t.endWeekIndex,status:'pending',
      withdrawal:null,disrupted:false,receipts:[]};
    s.agreements.push(g);
    emit(events,'agreementMatched',{treatyId:t.treatyId,revision:t.revision,clauseId:t.clauseId,partyIds:pair(beneficiary,t.obligorId),
      actionType:t.actionType,obligationIds:[g.key],startWeekIndex:t.startWeekIndex,endWeekIndex:t.endWeekIndex,etaWeekIndex:t.etaWeekIndex??null});
  }
  s.drafts=[];
}

function perform(s:TreatyState,ctx:Context,o:Action,a:Seat,events:Notice[]):string|undefined {
  const w=ctx.weekIndex,world=ctx.world;
  const matches=s.agreements.filter(g=>clauseKey(g.terms)===clauseKey(o.args as Terms)&&g.terms.obligorId===a.factionId);
  if(matches.length!==1)return 'unauthorizedParty';
  const g=matches[0]!,t=g.terms;
  if(w<t.startWeekIndex||w>g.due||!['pending','grace'].includes(g.status)||g.withdrawal)return 'outsideTerm';
  if(o.action==='revokeAccess') {
    const at=Number(o.args.effectiveWeekIndex);
    if(t.actionType!=='passage'||t.exit!=='notice'||g.revokedAt!==null)return 'invalidRevocation';
    if(at<w+4)return 'noticeTooShort';
    if(at>t.endWeekIndex)return 'outsideTerm';
    g.revokedAt=at;
    emit(events,'accessNotice',{clauseId:t.clauseId,effectiveWeekIndex:at});
  } else if(o.action==='withdrawAid') {
    if(!military(t))return 'invalidObligation';
    g.withdrawal=canonical([o.seatId,o.intentId]);
    emit(events,'aidWithdrawn',{obligationId:g.key,behaviorRef:g.withdrawal});
  } else {
    const src=world.cities.find(c=>c.id===o.args.fromCityId),dst=world.cities.find(c=>c.id===t.targetCityId);
    const asset=t.actionType==='grain'?'grain':'gold',amount=Number(o.args.amount);
    if(!payment(t)||!src||!dst||!controlled(world,src.id,a.factionId)||!controlled(world,dst.id,g.beneficiary))return 'unauthorizedDelivery';
    if(!Number.isSafeInteger(amount)||amount<=0||amount>t.required!-g.delivered||src[asset]<amount||!Number.isSafeInteger(dst[asset]+amount))return 'invalidAmount';
    if(t.roadId&&!world.roads.some(r=>r.id===t.roadId&&r.open))return 'routeClosed';
    const receiptId=canonical([o.seatId,o.intentId]);
    world.cities[world.cities.indexOf(src)]={...src,[asset]:src[asset]-amount};
    world.cities[world.cities.indexOf(dst)]={...dst,[asset]:dst[asset]+amount};
    g.delivered+=amount;g.receipts.push(receiptId);
    emit(events,'deliveryAccepted',{receiptId,obligationId:g.key,fromCityId:src.id,toCityId:dst.id,asset,amount},'material');
  }
}

// DIP-004/009. The event identity, not a label, witness or contract, owns the
// penalty. An omission has its own deadline receipt; changing evidence never
// reopens one. Local case numbers are allocated only among a holder's copies.
function addCopy(s:TreatyState,r:Responsibility,holder:Seat,strength:Strength) {
  const prior=r.copies.find(c=>holds(c.holder,holder));
  if(prior) {
    if(strength==='confirmed')prior.strength=strength;
    return prior;
  }
  const n=s.cases.flatMap(x=>x.copies).filter(c=>holds(c.holder,holder)).length+1;
  const copy={holder:identity(holder),incidentId:`treaty.${n}`,strength};
  r.copies.push(copy);
  return copy;
}
function establish(s:TreatyState,ctx:Context,events:Notice[],actor:string,victim:string,behaviorRef:string,
  labels:string[],assessed:number,declaration=false,cause=true) {
  const week=ctx.weekIndex,responsibilityId=canonical([ctx.world.worldId,actor,behaviorRef]);
  const prior=s.cases.find(x=>x.responsibilityId===responsibilityId);
  if(prior)return;
  const grant=declaration?{releasePhase:'W5' as const,releaseMonthIndex:month(week)}:null;
  const r:Responsibility={responsibilityId,actor,victim,behaviorRef,week,labels:[...new Set(labels)].sort(compare),assessed,
    grant,applied:false,noticeId:null,copies:[],cause};
  s.cases.push(r);
  if(!declaration)emit(events,'breachCandidate',{incidentId:behaviorRef,behaviorRef,labels:r.labels},'information');
  if(cause)for(const seat of ctx.world.seats.filter(x=>x.role==='ruler'&&x.factionId===victim)) {
    const copy=addCopy(s,r,seat,'confirmed');
    emit(events,'evidenceFrozen',{incidentId:copy.incidentId,holderId:seat.id,actorId:actor,establishedWeekIndex:week},'information');
  }
  emit(events,'responsibilityEstablished',{responsibilityId,liableFactionId:actor,occurredWeekIndex:week,
    establishedWeekIndex:week,establishedPhase:'W5',proofRef:behaviorRef,publicationEligible:!!grant},'information');
}
function observed(g:Agreement,w:number,behaviorRef:string,status:Status,events:Notice[]) {
  g.status=status;
  emit(events,'performanceObserved',{obligationId:g.key,status,behaviorRef,occurredWeekIndex:w});
}
function observeAttack(s:TreatyState,ctx:Context,events:Notice[],actor:string,victim:string,ref:string) {
  const w=ctx.weekIndex,declared=fighting(s,actor,victim,w);
  const obligations=s.agreements.filter(g=>active(g,w)&&between(g,actor,victim)&&g.terms.actionType!=='cession'&&
    !payment(g.terms)&&(g.terms.actionType!=='trade'||!declared));
  const labels:string[]=[];
  let maximum=0;
  if(!declared) { labels.push('surprise');maximum=25; }
  for(const g of obligations) {
    const t=g.terms,backstab=military(t)||t.actionType==='alliance';
    maximum=Math.max(maximum,t.penalty*(backstab?2:1));labels.push(backstab?'backstab':t.actionType);
    observed(g,w,ref,'breach',events);
  }
  if(labels.length)establish(s,ctx,events,actor,victim,ref,labels,maximum);
}
function evaluate(s:TreatyState,ctx:Context,events:Notice[]) {
  const w=ctx.weekIndex;
  for(const d of s.declarations.filter(d=>d.effectiveWeekIndex===w)) {
    establish(s,ctx,events,d.claimantId,d.targetId,canonical(['declaration',d.declarationId]),['declaration'],d.cost,true,d.cost===20);
  }
  for(const e of ctx.events) {
    // An attack order or an untriggered interception is not a battle receipt.
    if(e.ledger==='material'&&(e.kind==='battleResolved'||e.kind==='battleRound')) {
      const b=e.data as {battleId:string;attackerUnitId:string;defenderUnitId:string;round:number};
      if(b.round!==1||!b.battleId)continue;
      const a=ctx.world.units.find(x=>x.id===b.attackerUnitId),v=ctx.world.units.find(x=>x.id===b.defenderUnitId);
      if(a&&v&&a.ownerId!==v.ownerId)observeAttack(s,ctx,events,a.ownerId,v.ownerId,canonical(['battle',b.battleId]));
    }
    if(e.ledger==='material'&&e.kind==='forceAdmitted') {
      const p=e.data as {unitId:string;cityId:string;weekIndex:number};
      const u=ctx.world.units.find(x=>x.id===p.unitId&&x.cityId===p.cityId&&x.troopCount>0);
      if(!u||p.weekIndex!==w)continue;
      const receipt=canonical(['force',u.id]);
      if(s.agreements.some(g=>g.receipts.includes(receipt)))continue;
      const g=s.agreements.filter(g=>military(g.terms)&&g.terms.obligorId===u.ownerId&&g.terms.startWeekIndex<=w&&w<=g.due&&
        (g.terms.targetCityId===p.cityId||g.terms.theaterId&&ctx.states.inTheater?.(g.terms.theaterId,p.cityId))&&
        (g.status==='pending'||g.status==='grace')&&g.delivered<g.terms.required!&&!g.withdrawal)
        .sort((a,b)=>a.due-b.due||compare(a.key,b.key))[0];
      if(g) { g.delivered+=u.troopCount;g.receipts.push(receipt); }
    }
  }
  for(const g of s.agreements) {
    const t=g.terms;
    if(!['pending','grace'].includes(g.status)||w<t.startWeekIndex||w>g.due||t.actionType==='cession')continue;
    const due=canonical(['deadline',g.key,g.due]);
    if(t.roadId&&ctx.events.some(e=>{
      if(e.ledger!=='information'||e.kind!=='roadChanged')return false;
      const d=e.data as {roadId:string;open:boolean;weekIndex:number;actorId?:string};
      // Core road facts are exogenous; a participant's own closure never qualifies.
      return d.roadId===t.roadId&&!d.open&&d.weekIndex===w&&d.actorId!==t.obligorId;
    }))g.disrupted=true;
    if(!payment(t)&&!military(t)) {
      if(w===g.due||g.revokedAt===w)observed(g,w,due,'fulfilled',events);
      continue;
    }
    const required=t.required!,remaining=Math.max(0,required-g.delivered);
    let status=g.status;
    if(g.withdrawal)status='breach';
    else if(!remaining)status='fulfilled';
    else if(w===g.due) {
      if(t.experimentalFlex&&g.disrupted&&w===t.endWeekIndex&&g.delivered*1000>=required*t.minimumPermille!) {
        status='grace';g.due+=t.graceWeeks!;
      } else if(!t.experimentalFlex&&t.excuse==='closure'&&t.minimumPermille===undefined&&g.disrupted)status='exempt';
      else status='breach';
    }
    const ref=g.withdrawal??(status==='fulfilled'?g.receipts.at(-1)!:due);
    observed(g,w,ref,status,events);
    if(t.experimentalFlex)emit(events,'performanceWindowEvaluated',{obligationId:g.key,delivered:g.delivered,remaining,
      effectiveDueWeekIndex:g.due,status});
    if(status==='breach')establish(s,ctx,events,t.obligorId,g.beneficiary,ref,[g.withdrawal?'withdrawal':'nonperformance'],
      Math.max(t.penalty,military(t)?20:0));
  }
}

function grant(r:Responsibility,phase:Grant['releasePhase'],week:number,events:Notice[]) {
  r.grant={releasePhase:phase,releaseMonthIndex:month(week)};
  emit(events,phase==='W5'?'publicationGranted':'responsibilityDeferred',{responsibilityId:r.responsibilityId,
    liableFactionId:r.actor,publicationEligible:true,...r.grant},'information');
}
// DIP-007. Court is the sole account writer and owns its original ambush
// responsibility keys. Only new assessments cross this boundary, before cap.
const dueMonth=(grant:Grant)=>grant.releaseMonthIndex+Number(grant.releasePhase==='C4');
function close(s:TreatyState,w:number,events:Notice[]) {
  const due=s.cases.filter(r=>!r.applied&&r.grant&&dueMonth(r.grant)===month(w));
  for(const r of due.sort((a,b)=>a.week-b.week||compare(a.responsibilityId,b.responsibilityId))) {
    r.applied=true;
    if(r.assessed>0)emit(events,'treatyPenalty',{factionId:r.actor,amount:r.assessed,responsibilityId:r.responsibilityId},'information');
  }
}
export const treatyPublicFacts=(r:Responsibility)=>({publicFactId:r.noticeId,liableFactionId:r.actor,
  actionType:r.labels.includes('declaration')?'declaration':r.labels.includes('backstab')?'backstab':r.labels[0]!,assessed:r.assessed});
function noticeData(r:Responsibility) {
  if(!r.noticeId)throw Error('MISSING_PUBLIC_BASIS');
  return {publicFactId:r.noticeId,publicFacts:treatyPublicFacts(r)};
}
function publish(s:TreatyState,monthIndex:number,events:Notice[]) {
  let count=s.cases.filter(r=>r.noticeId!==null).length;
  const notices=s.cases.filter(r=>r.grant?.releaseMonthIndex===monthIndex&&!r.noticeId);
  // Only public facts, use as a current basis and standing for sanctions can
  // distinguish aliases in this batch. Never number by the liability key.
  const current=(r:Responsibility)=>Number(r.applied&&r.assessed>0);
  notices.sort((a,b)=>compare(a.actor,b.actor)||compare(treatyPublicFacts(a).actionType,treatyPublicFacts(b).actionType)||
    a.assessed-b.assessed||current(b)-current(a)||Number(b.cause)-Number(a.cause));
  for(const r of notices) {
    r.noticeId=`diplomacy.${++count}`;
    emit(events,'casePublished',noticeData(r),'information');
  }
  // A prior C4 grant keeps its original alias. Only reissue the basis at
  // settlement, even when the cap reduced the actual debit to zero.
  const bases=s.cases.filter(r=>r.grant?.releasePhase==='C4'&&dueMonth(r.grant)===monthIndex&&r.applied&&r.assessed>0)
    .map(noticeData).sort((a,b)=>compare(a.publicFactId,b.publicFactId));
  for(const data of bases)emit(events,'credibilityBasis',data,'information');
}

function publicCause(s:TreatyState,ctx:Context,id:string,target:string) {
  return s.cases.some(r=>r.noticeId===id&&r.actor===target&&r.cause&&r.grant&&r.grant.releaseMonthIndex<month(ctx.weekIndex))||
    !!ctx.states.publicCause?.(id,target,month(ctx.weekIndex));
}
function evidence(s:TreatyState,ctx:Context,a:Seat,id:string,target:string) {
  if(publicCause(s,ctx,id,target))return {strength:'confirmed',version:canonical(['public',id])};
  const proof=ctx.states.heldProof?.(a,id,ctx.weekIndex,target);
  if(proof)return {strength:'confirmed',version:canonical([proof.responsibilityId,proof.establishedWeekIndex])};
  for(const r of s.cases) {
    if(!r.cause||r.actor!==target||r.week>=ctx.weekIndex)continue;
    const c=r.copies.find(x=>x.incidentId===id&&holds(x.holder,a));
    if(c)return {strength:c.strength,version:canonical([r.responsibilityId,c.strength])};
  }
  const copy=s.copies.find(c=>c.incidentId===id&&c.actor===target&&holds(c.holder,a));
  if(copy)return {strength:copy.strength,version:canonical([copy.responsibilityId,copy.strength])};
}
function proofOrder(s:TreatyState,ctx:Context,o:Action,a:Seat,events:Notice[]):string|undefined {
  const id=String(o.args.incidentId);
  const r=s.cases.find(r=>r.copies.some(c=>holds(c.holder,a)&&c.incidentId===id&&c.strength==='confirmed'));
  if(o.action!=='transferProof') {
    if(!r||r.victim!==a.factionId||a.role!=='ruler')return 'proofNotHeld';
    if(r.grant)return 'alreadyGranted';
    grant(r,o.action==='publishProof'?'W5':'C4',ctx.weekIndex,events);return;
  }
  const recipient=ctx.world.seats.find(x=>x.id===o.args.recipientId&&x.id!==a.id&&['ruler','minister'].includes(x.role??''));
  if(!recipient)return 'invalidRecipient';
  const strength=o.args.copy==='clue'?'suspected':'confirmed';
  if(r) {
    const old=r.copies.find(c=>holds(c.holder,recipient));
    if(old&&(old.strength==='confirmed'||strength==='suspected'))return 'duplicateProof';
    addCopy(s,r,recipient,strength);
  } else {
    // Court copies confer standing only. Never import a court penalty or alter its grant.
    const file=ctx.states.heldProof?.(a,id,ctx.weekIndex);
    if(!file)return 'proofNotHeld';
    const {responsibilityId}=file;
    const old=s.copies.find(c=>holds(c.holder,recipient)&&c.responsibilityId===responsibilityId);
    if(old&&(old.strength==='confirmed'||strength==='suspected'))return 'duplicateProof';
    if(old)old.strength=strength;
    else s.copies.push({holder:identity(recipient),responsibilityId,actor:file.actorId,strength,incidentId:id});
  }
  emit(events,'proofTransferred',{holderId:a.id,recipientId:recipient.id,strength},'information');
}
function diplomacy(s:TreatyState,ctx:Context,o:Action,a:Seat,events:Notice[]):string|undefined {
  const targetId=String(o.args.targetId),claimantId=a.factionId,w=ctx.weekIndex;
  if(targetId===claimantId||!ctx.world.cities.some(c=>c.ownerId===targetId))return 'invalidTarget';
  const incidentId=String(o.args.incidentId??'');
  const proof=evidence(s,ctx,a,incidentId,targetId);
  if(o.action==='classifyCause') {
    if(proof)s.previews.push({week:w,claimant:identity(a),targetId,incidentId,version:proof.version});
    emit(events,'causeClassified',{claimantId,targetId,incidentId,strength:proof?.strength??'none',proofRefs:proof?[incidentId]:[]},'information');
    return;
  }
  if(o.args.cause!=='fabricated') {
    const preview=s.previews.find(p=>p.week===w&&p.incidentId===incidentId&&p.targetId===targetId&&holds(p.claimant,a));
    if(!preview)return 'invalidCause';
    if(!proof||proof.version!==preview.version)return 'staleCause';
    if(proof.strength!==o.args.cause)return 'invalidCause';
  } else if(incidentId)return 'invalidCause';
  if(fighting(s,claimantId,targetId,w))return 'alreadyAtWar';
  if(blocksAttack(s,claimantId,targetId,w))return 'treatyActive';
  const cost=o.args.cause==='fabricated'?20:o.args.cause==='suspected'?5:0;
  const declarationId=canonical([a.id,o.intentId]);
  s.declarations.push({declarationId,claimantId,targetId,effectiveWeekIndex:w,cost,ended:null});
  emit(events,'warDeclared',{declarationId,claimantId,targetId,effectiveWeekIndex:w});
  emit(events,'declarationCostRecorded',{declarationId,claimantId,cost},'information');
}
function sanction(s:TreatyState,ctx:Context,o:Action,a:Seat,events:Notice[]):string|undefined {
  const campaignId=String(o.args.campaignId),existing=s.campaigns.find(c=>c.campaignId===campaignId);
  if(o.action==='sanction') {
    const targetId=String(o.args.targetId),noticeId=String(o.args.noticeId);
    if(existing)return 'duplicateMobilization';
    if(targetId===a.factionId||!publicCause(s,ctx,noticeId,targetId))return 'noticeRequired';
    const count=1+s.campaigns.filter(c=>c.targetId===targetId).length;
    s.campaigns.push({campaignId,targetId,sponsorId:a.factionId,noticeId,responseType:String(o.args.responseType),count,responses:[]});
    emit(events,'sanctionRequested',{campaignId,targetId,noticeId});
  } else {
    const responderId=a.factionId;
    if(!existing||[existing.targetId,existing.sponsorId].includes(responderId))return 'unauthorizedParty';
    if(existing.responses.some(r=>r.responderId===responderId))return 'duplicateMobilization';
    const n=existing.count,rate=n<=3?1000:n===4?700:n===5?500:300;
    const willingness=Math.floor((Number(o.args.baseWillingness)*rate+500)/1000);
    const response={responderId,decision:String(o.args.decision),willingness};
    existing.responses.push(response);emit(events,'sanctionResponded',{campaignId,...response});
  }
}

function access(s:TreatyState,ctx:Context,events:Notice[]) {
  const w=ctx.weekIndex;
  for(const g of s.agreements) {
    const t=g.terms;
    if(t.actionType==='peace'&&t.startWeekIndex===w)for(const d of s.declarations) {
      if(d.ended===null&&between(g,d.claimantId,d.targetId))d.ended=w;
    }
  }
  const seen=new Set<string>();
  for(const g of s.agreements) {
    const t=g.terms,from=g.beneficiary,through=t.obligorId,key=canonical([from,through]);
    if(t.actionType!=='passage'||seen.has(key))continue;
    const allowed=canPass(s,from,through,w);
    if(allowed===canPass(s,from,through,w-1)||(!active(g,w)&&!active(g,w-1)))continue;
    seen.add(key);
    const edgeIds=ctx.world.roads.filter(r=>t.roadId?r.id===t.roadId:[r.from,r.to].some(id=>
      ctx.world.controls.some(c=>c.cityId===id&&c.militaryControlId===through))).map(r=>r.id).sort(compare);
    emit(events,'accessChanged',{clauseId:t.clauseId,from,through,edgeIds,effectiveWeekIndex:w,allowed});
  }
}
function cede(s:TreatyState,ctx:Context,events:Notice[]) {
  const w=ctx.weekIndex;
  for(const g of s.agreements.filter(g=>g.terms.actionType==='cession'&&g.due===w&&g.status==='pending')) {
    const city=ctx.world.cities.find(c=>c.id===g.terms.targetCityId)!;
    const control=ctx.world.controls.find(c=>c.cityId===city.id)!;
    if(!controlled(ctx.world,city.id,g.terms.obligorId)||ctx.besiegedIds.includes(city.id)||ctx.world.units.some(u=>u.cityId===city.id&&u.troopCount>0)) {
      observed(g,w,g.key,'missingReceipt',events);continue;
    }
    control.legalOwnerId=control.administrationId=control.militaryControlId=city.ownerId=g.beneficiary;
    const cities=ctx.world.cities;
    for(const owner of [g.terms.obligorId,g.beneficiary]) {
      const owned=cities.filter(c=>c.ownerId===owner).sort((a,b)=>compare(a.id,b.id));
      const capital=owned.find(c=>c.id===c.capitalId&&c!==city)??owned[0];
      if(capital)for(const c of owned)c.capitalId=capital.id;
    }
    observed(g,w,g.key,'fulfilled',events);
    emit(events,'cityCeded',{cityId:city.id,factionId:g.beneficiary},'authority');
  }
}
function tick(s:TreatyState,ctx:Context,events:Notice[]) {
  const {phase,weekIndex:w}=ctx;
  if((s.ticks[phase]??-1)>=w)return;
  s.ticks[phase]=w;
  switch(phase) {
    case 'M2':case 'M3':
      for(const d of s.drafts)if(d.week===w&&d.phase===(phase==='M2'?'M1':'M2'))d.phase=phase;
      break;
    case 'M4':
      match(s,ctx,events);s.previews=[];
      for(const d of s.declarations.filter(x=>x.effectiveWeekIndex===w))for(const g of s.agreements) {
        if(g.terms.actionType==='alliance'&&active(g,w)&&[g.terms.obligorId,g.beneficiary].includes(d.claimantId)&&!between(g,d.claimantId,d.targetId))
          emit(events,'allyNotified',{declarationId:d.declarationId,allyId:g.beneficiary===d.claimantId?g.terms.obligorId:g.beneficiary,mandatory:d.cost===0});
      }
      break;
    case 'W0':access(s,ctx,events);break;
    case 'W5':evaluate(s,ctx,events);break;
    case 'C1':cede(s,ctx,events);break;
    case 'C3':close(s,w,events);break;
    case 'C4':publish(s,month(w),events);break;
  }
}
function valid(v:Params[string]|undefined,type:Argument) {
  if(typeof type!=='string')return typeof v==='string'&&type.includes(v);
  if(type==='flag')return typeof v==='boolean';
  if(type==='int'||type==='positive'||type==='score')return typeof v==='number'&&Number.isSafeInteger(v)&&
    v>=(type==='int'?0:type==='positive'?1:0)&&v<=(type==='score'?100:1_000_000_000);
  return typeof v==='string'&&v.length>0;
}
function submit(s:TreatyState,ctx:Context,o:Action,events:Notice[]):string|undefined {
  const a=ctx.actor,spec=(specs as Signatures)[o.action];
  if(o.domain!=='treaties'||!Object.hasOwn(specs,o.action)||!spec||spec.phase!==ctx.phase||o.weekIndex!==ctx.weekIndex)return 'wrongPhase';
  if(!a||a.id!==o.seatId||!ctx.world.seats.some(x=>holds(identity(a),x)&&x.role===a.role)||
    (a.role!=='ruler'&&!(o.action==='transferProof'&&a.role==='minister')))return 'unauthorizedParty';
  const fields={...spec.fields,...spec.optional};
  if(Object.keys(spec.fields).some(k=>!Object.hasOwn(o.args,k))||Object.entries(o.args).some(([k,v])=>!Object.hasOwn(fields,k)||!valid(v,fields[k]!)))return 'incompleteClause';
  const receipt=canonical([o.seatId,o.intentId]);
  if(s.receipts.includes(receipt))return 'duplicateOrder';
  let reason:string|undefined;
  switch(o.action) {
    case 'draftTreaty':case 'signTreaty':reason=negotiate(s,ctx,o,a,events);break;
    case 'deliver':case 'revokeAccess':case 'withdrawAid':reason=perform(s,ctx,o,a,events);break;
    case 'classifyCause':case 'declareWar':reason=diplomacy(s,ctx,o,a,events);break;
    case 'transferProof':case 'publishProof':case 'reviewProof':reason=proofOrder(s,ctx,o,a,events);break;
    case 'sanction':case 'respondSanction':reason=sanction(s,ctx,o,a,events);break;
    default:return 'unknownAction';
  }
  if(!reason)s.receipts.push(receipt);
  return reason;
}
export const treaties:Domain<TreatyState>={
  id:'treaties',specs,phases:['M2','M3','M4','W0','W5','C1','C3','C4'],
  init:()=>({drafts:[],agreements:[],cases:[],declarations:[],campaigns:[],previews:[],copies:[],receipts:[],ticks:{}}),
  apply(state,ctx,order) {
    const events:Notice[]=[];
    if(ctx.phase.startsWith('M')&&ctx.weekIndex%4!==0||ctx.phase.startsWith('C')&&ctx.weekIndex%4!==3||
      order&&(state.ticks[ctx.phase]??-1)>=ctx.weekIndex)return {state,events,reject:'wrongWindow'};
    if(order) {
      const reject=submit(state,ctx,order,events);
      if(reject)return {state,events:[],reject};
    } else tick(state,ctx,events);
    return {state,events};
  },
  view(s,seat) {
    const agreements=s.agreements.flatMap(g=>{
      const {proofRef,...terms}=g.terms;
      const party=seat.role==='ruler'&&[g.terms.obligorId,g.beneficiary].includes(seat.factionId);
      if(!party&&terms.disclosure==='secret')return [];
      return [{...terms,beneficiary:g.beneficiary,revokedAt:g.revokedAt,...(party?{proofRef,delivered:g.delivered,due:g.due,status:g.status}:{})}];
    });
    const permitted=seat.role==='ruler'||seat.role==='minister';
    const evidence=s.cases.flatMap(r=>r.copies.filter(c=>permitted&&holds(c.holder,seat)).map(c=>({incidentId:c.incidentId,strength:c.strength,
      ...(c.strength==='confirmed'?{actorId:r.actor}:{suspectId:r.actor})})));
    for(const c of s.copies)if(permitted&&holds(c.holder,seat))evidence.push({incidentId:c.incidentId,strength:c.strength,
      ...(c.strength==='confirmed'?{actorId:c.actor}:{suspectId:c.actor})});
    const notices=s.cases.filter(r=>r.noticeId).map(treatyPublicFacts).sort((a,b)=>compare(a.publicFactId!,b.publicFactId!));
    const declarations=s.declarations.map(({claimantId,targetId,effectiveWeekIndex,ended})=>({claimantId,targetId,effectiveWeekIndex,ended}));
    return {agreements,evidence,notices,declarations,campaigns:structuredClone(s.campaigns)};
  },
};

