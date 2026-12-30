import type { Action, Context, Domain, Frame, Notice, Params, Result } from '../../protocol/domain.ts';
import type { Seat } from '../../protocol/model.ts';
import { specs } from '../../protocol/domains/intel.ts';
import { canonical, compare } from '../core/canonical.ts';
import { efficiency, findRoute } from './domain.ts';
import { inquiryThreshold } from '../domain/authority.ts';

const attributes = ['leadership','strength','intellect','politics','charm'] as const;
type Profile = {seatId:string; fame:number; loyalty:number; previousLoyalty:number; reputation:number;
  discernment:boolean; intellect:number} & Partial<Record<typeof attributes[number],number>>;
type Preference = {personId:string; envoyId:string; relation:number; hostile:boolean; wishMet:boolean};
type Clue = {observerId:string; personId:string; halfWidth:number; lastVisit:number|null;
  interval:{attributeId:string; low:number; high:number}[]; attitude:string|null; trend:string|null};
type Rumor = {observerId:string; subjectId:string; cityId:string; sourceId:string; clueId:string; bias:number; sign:boolean};

type Scope = {seatId:string; factionId:string; characterId:string|null};
type Voucher = {voucherId:string; cityId:string; factionId:string; weekIndex:number; actual:number|string;
  kind:string; actorId:string|null};
type Page = {pageId:string; voucherId:string; reportId:string; cityId:string; factionId:string; reporterId:string;
  readers:Scope[]; weekIndex:number; reported:number|string; difficulty:number; version:number; reviewed:boolean; moved:boolean};
type Check = {holder:Scope; pageId:string; voucherId:string; actual:number|string; difference:number|null; weekIndex:number};
type Proof = {caseId:string; holder:Scope; original:Scope; actorId:string; responsibilityId:string;
  establishedWeekIndex:number; source:'court'|'audit'};
type Inquiry = {id:string; holder:Scope; cityId:string; caseId:string; weekIndex:number; method:string; threshold:number|null};
type Bureau = {cityId:string; factionId:string; level:number; nodes:string[]; limit:number};
type Application = {id:string; owner:Scope; cityId:string; nodes:string[]; weekIndex:number; planted:boolean; drawnLimit?:number};
type Operation = {operationId:string; owner:Scope; victimId:string; targetCityId:string; voucherId:string;
  weekIndex:number; nodes:string[]; acquisition:number; exposure:number; dueMonthIndex:number;
  acquisitionTier:string|null; exposureTier:string|null; trueNodeIds:string[]; traced:boolean};
type IntelState = {
  profiles:Profile[]; preferences:Preference[]; clues:Clue[]; rumors:Rumor[];
  contacts:{envoyId:string; personId:string; contactId:string; delta:number}[];
  pending:Action[]; vouchers:Voucher[]; pages:Page[]; checks:Check[]; inquiries:Inquiry[];
  risk:{cityId:string; rumor:number; checkCount:number; transferred:boolean}[];
  budgets:{season:number; factionId:string; cityId:string; letters:number; quota:number}[];
  incidents:{incidentId:string; occurredWeekIndex:number}[]; proofs:Proof[];
  notices:{responsibilityId:string; publicFactId:string; releaseMonthIndex:number; actorId:string}[];
  bureaus:Bureau[]; applications:Application[]; operations:Operation[];
  receipts:{key:string; payload:string}[]; lastTick:Record<string,number>;
};
// Authority query for GOV-001. Never return the profile, its preferences or its history.
export function servingLoyalty(state:unknown,seatId:string):number|undefined {
  return (state as IntelState|undefined)?.profiles.find(row=>row.seatId===seatId)?.loyalty;
}
function init():IntelState {
  return {profiles:[],preferences:[],clues:[],rumors:[],contacts:[],pending:[],vouchers:[],pages:[],checks:[],inquiries:[],
    risk:[],budgets:[],incidents:[],proofs:[],notices:[],bureaus:[],applications:[],operations:[],receipts:[],lastTick:{}};
}
function identity(a:Seat):Scope {
  return {seatId:a.id,factionId:a.factionId,characterId:a.characterId??null};
}
function holds(scope:Scope,a:Seat) {
  return scope.seatId===a.id && scope.factionId===a.factionId && scope.characterId===(a.characterId??null);
}
function owner(w:Frame,cityId:string) {
  return w.controls.find(c=>c.cityId===cityId)?.administrationId ?? w.cities.find(c=>c.id===cityId)?.ownerId;
}
function authorized(w:Frame,a:Seat,cityId:string) {
  const control=w.controls.find(c=>c.cityId===cityId);
  return (!control || (control.militaryControlId===a.factionId && control.legalOwnerId===a.factionId)) &&
    owner(w,cityId)===a.factionId && (a.role==='ruler' || (a.role==='governor' && a.cityId===cityId));
}
function emit(events:Notice[],kind:string,data:unknown) {
  events.push({ledger:'information',kind,data});
}
class Rejection extends Error {}
function check(ok:unknown,reason:string):asserts ok {
  if (!ok) throw new Rejection(reason);
}
function draw(ctx:Context,point:string,scope:string,index:number,range:number) {
  if (!ctx.draw) throw Error('ROLL_UNREGISTERED');
  const value=ctx.draw(point,scope,index,range);
  if (!Number.isSafeInteger(value) || value<0 || value>=range) throw Error('ROLL_RANGE');
  return value;
}
function roundDiv(n:number,d:number) {
  const value=Math.floor((Math.abs(n)+d/2)/d);
  return value && n<0 ? -value : value;
}
function personView(s:IntelState,c:Clue) {
  const {observerId,personId,interval,halfWidth,trend}=c;
  const signs=new Set(s.rumors.filter(r=>r.observerId===observerId && r.subjectId===personId && r.sign).map(r=>r.sourceId)).size;
  return {personId,interval,halfWidth,trend,attitude:c.attitude && signs>=2 ? '难测' : c.attitude,
    signFlags:{resentful:signs>=1,unreadable:signs>=2,prerequisiteMet:signs>=3}};
}
function observe(s:IntelState,events:Notice[],observerId:string,p:Profile,contact:number,week:number) {
  const personId=p.seatId;
  let clue=s.clues.find(c=>c.observerId===observerId && c.personId===personId);
  if (!clue) {
    const halfWidth=Math.max(5,Math.min(30,roundDiv(300-3*p.fame,10)));
    clue={observerId,personId,halfWidth,lastVisit:null,interval:[],attitude:null,trend:null};
    s.clues.push(clue);
  }
  if (contact) {
    const skill=s.profiles.find(a=>a.seatId===observerId)?.discernment ? 600 : 1000;
    clue.halfWidth=Math.max(2,roundDiv(clue.halfWidth*contact*skill,1000000));
    if (contact===720) clue.lastVisit=week;
  }
  // A recommendation narrows the estimates but is not a personal meeting.
  if (contact===720 || contact===650) {
    const l=p.loyalty, change=l-p.previousLoyalty;
    clue.attitude=l>=80?'倾心':l>=60?'安分':l>=40?'观望':l>=20?'离心':'难测';
    clue.trend=Math.abs(change)<5 ? null : change>0 ? '↑' : '↓';
  }
  const width=clue.halfWidth;
  clue.interval=attributes.flatMap(attributeId=>{
    const v=p[attributeId];
    return v===undefined ? [] : [{attributeId,low:Math.max(0,v-width),high:Math.min(100,v+width)}];
  });
  emit(events,'personClueUpdated',{observerId,...personView(s,clue)});
}
function contact(s:IntelState,ctx:Context,o:Action,events:Notice[]) {
  const {seatId:envoyId,intentId:contactId,args}=o, personId=args.personId as string;
  const person=s.profiles.find(a=>a.seatId===personId)!;
  if (o.action!=='recruit') {
    observe(s,events,envoyId,person,o.action==='visit'?720:750,ctx.weekIndex);
    return;
  }
  const envoy=s.profiles.find(a=>a.seatId===envoyId)!;
  const pref=s.preferences.find(a=>a.personId===personId && a.envoyId===envoyId)!;
  const delta=roundDiv(3*envoy.reputation+3*pref.relation+2*envoy.intellect+(pref.wishMet?200:0)
    -4*person.loyalty-(pref.hostile?150:0),10);
  s.contacts.push({envoyId,personId,contactId,delta});
  emit(events,'recruitmentScored',{contactId,delta});
}
function conflict(s:IntelState,r:Rumor) {
  return s.rumors.some(other=>other.observerId===r.observerId && other.subjectId===r.subjectId &&
    (other.cityId!==r.cityId || other.bias*r.bias<0));
}
// Only receipts issued by the other ledgers establish facts. An unbound page
// stays pending; submitting another version cannot fill in a missing original.
function fileReport(s:IntelState,ctx:Context,a:Seat,o:Action) {
  const {cityId,pageId,voucherId,reported,difficulty}=o.args as {
    cityId:string; pageId:string; voucherId:string; reported:number; difficulty:number};
  check(authorized(ctx.world,a,cityId),'outOfScope');
  check(reported>=0,'invalidReport');
  check(!s.pages.some(p=>p.pageId===pageId),'duplicatePage');
  const prior=s.pages.filter(p=>p.cityId===cityId && p.factionId===a.factionId && p.voucherId===voucherId);
  const readers=ctx.world.seats.filter(r=>authorized(ctx.world,r,cityId)).map(identity);
  s.pages.push({pageId,voucherId,cityId,reportId:o.intentId,reporterId:a.id,factionId:a.factionId,readers,
    weekIndex:ctx.weekIndex,reported,difficulty,version:prior.length+1,reviewed:false,moved:false});
}
function original(s:IntelState,p:Page) {
  return s.vouchers.find(v=>v.cityId===p.cityId && v.factionId===p.factionId && v.voucherId===p.voucherId && v.weekIndex<=p.weekIndex);
}
function receive(s:IntelState,ctx:Context) {
  const {weekIndex,world:w}=ctx;
  for (const e of ctx.events) {
    const d=e.data as Params;
    if (e.ledger==='information' && e.kind==='incidentOpened') {
      const incidentId=d.incidentId as string;
      if (!s.incidents.some(i=>i.incidentId===incidentId)) s.incidents.push({incidentId,occurredWeekIndex:d.occurredWeekIndex as number});
    }
    if (e.ledger==='information' && e.kind==='evidenceFrozen' && s.incidents.some(i=>i.incidentId===d.incidentId)) {
      const a=w.seats.find(x=>x.id===d.holderId);
      if (!a || typeof d.actorId!=='string') continue;
      const holder=identity(a),caseId=d.incidentId as string;
      if (!s.proofs.some(p=>p.caseId===caseId && holds(p.holder,a))) s.proofs.push({holder,caseId,original:holder,
        actorId:d.actorId,responsibilityId:canonical([d.actorId,caseId]),establishedWeekIndex:d.establishedWeekIndex as number,source:'court'});
    }
    const fraud=e.ledger==='information' && e.kind==='falseReportFiled';
    const diversion=e.ledger==='material' && e.kind==='diversionPosted';
    const payment=e.ledger==='material' && e.kind==='paymentPosted';
    const payroll=e.ledger==='material' && e.kind==='payrollVerified';
    if (!fraud && !diversion && !payment && !payroll) continue;
    if (payment && d.walletId!=='city:'+d.cityId) continue;
    const cityId=fraud ? w.units.find(u=>u.id===d.unitId)?.cityId : d.cityId as string;
    const factionId=cityId && owner(w,cityId);
    if (!cityId || !factionId) continue;
    const voucherId=(fraud?d.intentId:diversion?d.caseId:payment?d.chargeId:d.sourceVoucherId) as string;
    const actual=(fraud?d.actual:diversion?d.amount:payment?d.paid:(d.authorized as number)-(d.paid as number)) as number|string;
    if (!voucherId || !(typeof actual==='string' || Number.isSafeInteger(actual))) continue;
    const prior=s.vouchers.find(v=>v.voucherId===voucherId && v.cityId===cityId && v.factionId===factionId);
    if (prior) {
      if (diversion && prior.kind===e.kind && prior.weekIndex===weekIndex && prior.actorId===d.seatId) {
        const sum=Number(prior.actual)+Number(actual);
        check(Number.isSafeInteger(sum),'invalidAmount');
        prior.actual=sum;
      }
      continue;
    }
    const actorId=fraud || diversion ? d.seatId as string : null;
    s.vouchers.push({voucherId,cityId,factionId,weekIndex,actual,actorId,kind:e.kind});
    if (!actorId) continue;
    const readers=w.seats.filter(a=>authorized(w,a,cityId)).map(identity);
    const pageId=s.pages.some(p=>p.pageId===voucherId) ? canonical([e.kind,voucherId,cityId,weekIndex]) : voucherId;
    s.pages.push({pageId,reportId:voucherId,voucherId,cityId,factionId,reporterId:actorId,readers,weekIndex,
      reported:fraud?d.reported as number|string:0,difficulty:0,version:1,reviewed:false,moved:false});
  }
}
function current(p:Page,week:number) {
  return week>=p.weekIndex && week-p.weekIndex<24;
}
function request(s:IntelState,ctx:Context,a:Seat,o:Action,events:Notice[]) {
  const {cityId,caseId,method,letters}=o.args as {cityId:string;caseId:string;method:string;letters?:number};
  const {world:w,weekIndex}=ctx, holder=identity(a), {factionId}=a;
  check(authorized(w,a,cityId),'outOfScope');
  const target=s.pages.find(p=>p.pageId===caseId && p.cityId===cityId && p.factionId===factionId && p.readers.some(r=>holds(r,a)));
  check(target,'missingInquiry');
  check(current(target,weekIndex),'windowExpired');
  const open=method==='open', covert=method==='covert';
  check(open || covert || method==='cross','missingInquiry');
  if (open) check(!w.units.some(u=>u.cityId===cityId && ctx.lockedIds.includes(u.id)),'battleInspectionLocked');
  check(open ? letters && letters>=1 && letters<=3 : letters===undefined,'insufficientBudget');
  if (covert) check(w.randomProfile!=='full' || ctx.draw,'unregisteredRoll');
  const threshold=open ? inquiryThreshold(letters!) : null;
  const season=Math.floor(weekIndex/12),spent=s.budgets.filter(b=>b.season===season);
  const used=spent.reduce((n,b)=>n+(b.cityId===cityId?b.letters:0),0);
  const usedQuota=spent.reduce((n,b)=>n+(b.factionId===factionId?b.quota:0),0);
  const ruler=w.seats.find(x=>x.factionId===factionId && x.role==='ruler');
  const quota=ctx.states.factionQuota?.(factionId) ?? Math.min(7,4+Math.floor((ruler?.politics??0)/30));
  check(!open || (ctx.states.sharedBudget?0:used)+letters!<=(w.letters[cityId]??0),'insufficientBudget');
  check(!covert || (ctx.states.sharedBudget&&ctx.states.factionQuota?0:usedQuota)<quota,'insufficientBudget');
  s.budgets.push({season,factionId,cityId,letters:letters??0,quota:covert?1:0});
  s.inquiries.push({id:o.intentId,holder,caseId,cityId,weekIndex,method,threshold});
  emit(events,'inquiryAccepted',{inquiryId:o.intentId,caseId,method,threshold,applicantId:a.id,cityWorkOrder:letters??0,factionQuota:covert?1:0});
}
function freeze(s:IntelState,ctx:Context,q:Inquiry,page:Page,events:Notice[]) {
  const v=original(s,page), {holder}=q;
  if (!v || s.checks.some(c=>c.pageId===page.pageId && canonical(c.holder)===canonical(holder))) return;
  const difference=typeof v.actual==='number' && typeof page.reported==='number' ? v.actual-page.reported : null;
  const result={holder,pageId:page.pageId,voucherId:v.voucherId,weekIndex:ctx.weekIndex,actual:v.actual,difference};
  s.checks.push(result);
  emit(events,'pageChecked',result);
  // Only the signed, linked act supplies an actor. A discrepancy in an
  // arbitrary submitted copy does not establish the voucher owner's guilt.
  if (v.actual===page.reported || !v.actorId || page.reporterId!==v.actorId || page.reportId!==v.voucherId) return;
  const responsibilityId=canonical([ctx.world.worldId,v.kind,v.voucherId,v.actorId,v.weekIndex]);
  const first=s.proofs.find(p=>p.responsibilityId===responsibilityId);
  const proof:Proof={caseId:page.pageId,holder,original:holder,actorId:v.actorId,responsibilityId,
    source:'audit',establishedWeekIndex:first?.establishedWeekIndex??ctx.weekIndex};
  s.proofs.push(proof);
  emit(events,'evidenceFrozen',{incidentId:canonical([responsibilityId,holder]),holderId:holder.seatId,
    actorId:v.actorId,establishedWeekIndex:proof.establishedWeekIndex,confidence:'确证',source:'查实通报'});
}
function inspect(s:IntelState,ctx:Context,q:Inquiry,events:Notice[]) {
  const {cityId,id:inquiryId}=q;
  const pages=s.pages.filter(p=>p.cityId===cityId && p.factionId===q.holder.factionId && current(p,ctx.weekIndex) &&
    p.readers.some(r=>canonical(r)===canonical(q.holder))).sort((a,b)=>compare(a.pageId,b.pageId));
  if (q.method!=='covert') {
    const page=pages.find(p=>p.pageId===q.caseId);
    if (page && (q.threshold===null || page.difficulty<=q.threshold)) freeze(s,ctx,q,page,events);
    return;
  }
  let risk=s.risk.find(r=>r.cityId===cityId);
  if (!risk) {
    risk={cityId,rumor:0,checkCount:0,transferred:false};
    s.risk.push(risk);
  }
  const available=pages.filter(p=>!p.moved);
  const scope=canonical([cityId,q.holder.seatId,inquiryId]);
  const read=available.length ? Array.from({length:20},(_,i)=>{
    const index=ctx.world.randomProfile==='full' ? draw(ctx,'intel.covert',scope,i,available.length) : i%available.length;
    return available[index]!;
  }) : [];
  const originals=new Set<string>();
  for (const page of read) {
    if (originals.has(page.voucherId)) continue;
    originals.add(page.voucherId);
    freeze(s,ctx,q,page,events);
  }
  risk.rumor+=15;
  risk.checkCount++;
  emit(events,'covertChecked',{inquiryId,pageRefs:read.map(p=>p.pageId),rumor:risk.rumor,checkCount:risk.checkCount});
  if (!risk.transferred && risk.rumor>=60) {
    risk.transferred=true;
    for (const page of available) page.moved=true;
    emit(events,'ledgerTransferTriggered',{cityId,inquiryId});
  }
}
function nodes(args:Params) {
  return [...new Set([args.nodeId,args.secondNodeId].filter((v):v is string=>typeof v==='string'))].sort(compare);
}
function governed(ctx:Context,a:Seat,cityId:string) {
  const city=ctx.world.cities.find(c=>c.id===cityId);
  check(city && authorized(ctx.world,a,cityId),'outOfScope');
  const signal=ctx.events.find(e=>e.ledger==='authority' && e.kind==='governed' && (e.data as Params).cityId===cityId);
  const roads=ctx.world.roads.filter(r=>owner(ctx.world,r.from)===a.factionId && owner(ctx.world,r.to)===a.factionId);
  const rate=signal ? (signal.data as Params).efficiency as number :
    efficiency(city,findRoute(roads,city.capitalId,city.id),ctx.besiegedIds.includes(cityId));
  check(rate>=650,'CITY_ISOLATED');
}
function decoy(s:IntelState,ctx:Context,a:Seat,o:Action,events:Notice[]) {
  const {weekIndex}=ctx, {factionId}=a;
  const planting=o.action==='plantDecoy';
  const application=s.applications.find(d=>d.id===o.args.applicationId && holds(d.owner,a));
  check(weekIndex%4===0 && (!planting || (application && !application.planted && application.weekIndex===weekIndex)),'decoyLocked');
  const cityId=application?.cityId ?? o.args.cityId as string;
  check(authorized(ctx.world,a,cityId),'outOfScope');
  const b=s.bureaus.find(x=>x.cityId===cityId && x.factionId===factionId);
  check(b && (b.level>=2 || s.operations.some(x=>x.victimId===factionId && x.traced)),'decoyLocked');
  const requested=application?.nodes ?? nodes(o.args);
  const cap=Math.min(2,b.limit), full=ctx.world.randomProfile==='full';
  check(requested.length>=1 && requested.length<=cap && requested.every(id=>b.nodes.includes(id)),'invalidDecoyCount');
  check(!full || ctx.draw,'unregisteredRoll');
  if (!application) {
    check(!s.applications.some(d=>d.weekIndex===weekIndex && d.owner.factionId===factionId),'decoyLocked');
    // INF-012: lock the allowance with the application; W0 may only revalidate it.
    const entry:Application={id:o.intentId,cityId,nodes:requested,weekIndex,owner:identity(a),planted:false};
    if (full) {
      entry.drawnLimit=1+draw(ctx,'intel.decoyLimit',canonical([factionId,o.intentId]),0,cap);
      check(requested.length<=entry.drawnLimit,'invalidDecoyCount');
    }
    s.applications.push(entry);
    emit(events,'decoyApplied',{applicationId:o.intentId,cityId});
  } else {
    if (full) check(application.drawnLimit && requested.length<=application.drawnLimit,'invalidDecoyCount');
    governed(ctx,a,cityId);
    application.planted=true;
    emit(events,'decoysPlanted',{factionId,decoyRefs:requested.map(nodeId=>canonical([factionId,application.id,nodeId]))});
  }
}
function spy(s:IntelState,ctx:Context,a:Seat,o:Action) {
  const {cityId,targetCityId,acquisition,exposure,delayMonths,voucherId}=o.args as {
    cityId:string; targetCityId:string; acquisition:number; exposure:number; delayMonths:number; voucherId:string};
  governed(ctx,a,cityId);
  const victimId=owner(ctx.world,targetCityId), requested=nodes(o.args);
  check(ctx.world.randomProfile!=='full' || ctx.draw,'unregisteredRoll');
  check(victimId && victimId!==a.factionId && Number.isInteger(delayMonths) && delayMonths>=1 && delayMonths<=3 && requested.length &&
    [acquisition,exposure].every(n=>Number.isInteger(n) && n>=0 && n<=100),'missingSpyInputs');
  const bureau=s.bureaus.find(b=>b.cityId===targetCityId && b.factionId===victimId);
  check(requested.every(id=>bureau?.nodes.includes(id) || ctx.states.hasTechNode?.(victimId,id)),'missingSpyInputs');
  const paid=ctx.events.some(e=>{
    if (e.kind!=='paymentPosted' || e.ledger!=='material') return false;
    const d=e.data as Params;
    return d.chargeId===voucherId && d.cityId===cityId && d.seatId===a.id && d.purpose==='anonymousSpy' &&
      d.walletId==='private:'+a.id && d.status==='paid' && typeof d.paid==='number' && d.paid>0 && d.paid===d.amount;
  });
  check(paid && !s.operations.some(x=>x.voucherId===voucherId),'missingSpyInputs');
  s.operations.push({operationId:o.intentId,owner:identity(a),victimId,targetCityId,weekIndex:ctx.weekIndex,voucherId,
    acquisition,exposure,nodes:requested,dueMonthIndex:Math.floor(ctx.weekIndex/4)+delayMonths,
    acquisitionTier:null,exposureTier:null,trueNodeIds:[],traced:false});
}
function resolve(s:IntelState,ctx:Context,x:Operation,events:Notice[]) {
  const {operationId,acquisition,exposure,victimId}=x;
  // INF-011 declares only the trace delay (1–3 months), not random skill axes.
  if (ctx.world.randomProfile==='full' && exposure>=30) {
    const scope=canonical([x.targetCityId,x.owner.seatId,operationId]);
    x.dueMonthIndex=Math.floor(x.weekIndex/4)+1+draw(ctx,'intel.spyDelay',scope,0,3);
  }
  x.acquisitionTier=acquisition>=85?'完整链':acquisition>=65?'大部分':acquisition>=40?'部分经验':'无';
  x.exposureTier=exposure>=60?'确证活动':exposure>=30?'疑似活动':'未察觉';
  const materialRefs=acquisition>=40 ? x.nodes : [];
  x.trueNodeIds=materialRefs.filter(id=>!s.applications.some(d=>d.planted && d.cityId===x.targetCityId &&
    d.owner.factionId===victimId && d.nodes.includes(id)));
  emit(events,'spyResolved',{operationId,acquisition,acquisitionTier:x.acquisitionTier,materialRefs,
    trueNodeIds:x.trueNodeIds,victimId,factionId:x.owner.factionId});
}
function trace(s:IntelState,ctx:Context,events:Notice[]) {
  const month=Math.floor(ctx.weekIndex/4);
  for (const x of s.operations) if (!x.traced && x.exposure>=30 && x.exposureTier && x.dueMonthIndex<=month) {
    x.traced=true;
    emit(events,'spyTraceDue',{incidentId:canonical(['spy',x.owner.seatId,x.operationId]),
      exposureTier:x.exposureTier,dueMonthIndex:x.dueMonthIndex,victimId:x.victimId});
  }
}
function review(s:IntelState,events:Notice[]) {
  for (const p of s.pages) {
    const refs=s.checks.filter(c=>c.pageId===p.pageId);
    if (p.reviewed && !refs.length) continue;
    const previous=s.pages.find(old=>old.cityId===p.cityId && old.factionId===p.factionId && old.voucherId===p.voucherId && old.version===p.version-1);
    emit(events,'reportReviewed',{factId:original(s,p)?.voucherId??null,reportId:p.reportId,version:p.version,
      evidenceRefs:refs.map(c=>canonical([c.holder,c.pageId])),correctionOf:previous?.reportId??null});
    p.reviewed=true;
  }
}
function useProof(s:IntelState,ctx:Context,a:Seat,o:Action,events:Notice[]) {
  const proof=s.proofs.find(p=>p.caseId===o.args.caseId && holds(p.holder,a));
  check(proof && holds(proof.original,a),'insufficientProof');
  if (proof.source==='audit') {
    const page=s.pages.find(p=>p.pageId===proof.caseId)!;
    check(authorized(ctx.world,a,page.cityId),'outOfScope');
  } else check(a.role==='ruler' || a.role==='minister','outOfScope');
  if (o.action==='transfer') {
    const recipient=ctx.world.seats.find(x=>x.id===o.args.recipientId);
    check(recipient && recipient.id!==a.id,'outOfScope');
    if (!s.proofs.some(p=>p.responsibilityId===proof.responsibilityId && holds(p.holder,recipient))) {
      s.proofs.push({...proof,holder:identity(recipient)});
      emit(events,'evidenceTransferred',{caseId:proof.caseId,recipientId:recipient.id,responsibilityId:proof.responsibilityId});
    }
    return;
  }
  // Court alone owns grants, publication and sanctions for scripted incidents.
  check(proof.source==='audit' && a.role==='ruler' && proof.actorId!==a.id,'outOfScope');
  if (s.notices.some(n=>n.responsibilityId===proof.responsibilityId)) return;
  const publicFactId=`intel.${s.notices.length+1}`, releaseMonthIndex=Math.floor(ctx.weekIndex/4);
  s.notices.push({publicFactId,releaseMonthIndex,responsibilityId:proof.responsibilityId,actorId:proof.actorId});
  emit(events,'casePublished',{publicFactId,publicFacts:{actorId:proof.actorId,actionType:'audit'}});
}
function decay(s:IntelState,events:Notice[]) {
  for (const r of s.rumors) r.bias=r.bias<0 ? Math.min(0,r.bias+2) : Math.max(0,r.bias-2);
  for (const r of s.rumors) emit(events,'rumorDecayed',{observerId:r.observerId,clueId:r.clueId,bias:r.bias,conflict:conflict(s,r)});
}
function location(w:Frame,a:Seat) {
  return a.cityId ?? w.cities.find(c=>c.ownerId===a.factionId && c.capitalId===c.id)?.id;
}
function submit(s:IntelState,ctx:Context,o:Action,events:Notice[]) {
  const {actor:a,world:w,weekIndex}=ctx, {args,seatId}=o;
  check(a && a.id===seatId && o.weekIndex===weekIndex && o.domain==='intel' && Object.hasOwn(specs,o.action) &&
    specs[o.action as keyof typeof specs].phase===ctx.phase,'outOfScope');
  const {factionId}=a, cityId=args.cityId as string;
  switch (o.action) {
    case 'profile': {
      const old=s.profiles.find(p=>p.seatId===seatId);
      const profile={...args,seatId,previousLoyalty:old?.loyalty??args.previousLoyalty??args.loyalty} as Profile;
      if (old) Object.assign(old,profile);
      else s.profiles.push(profile);
      break;
    }
    case 'preference': {
      check(args.envoyId!==a.id,'contactForbidden');
      const pref={...args,personId:a.id} as Preference;
      const old=s.preferences.find(p=>p.personId===a.id && p.envoyId===args.envoyId);
      if (old) Object.assign(old,pref);
      else s.preferences.push(pref);
      break;
    }
    case 'visit': case 'recommend': case 'recruit': {
      const other=w.seats.find(x=>x.id===args.personId), from=location(w,a), to=other && location(w,other);
      check(other && other.id!==a.id && from && to && findRoute(w.roads,from,to) &&
        s.profiles.some(p=>p.seatId===other.id),'contactForbidden');
      if (o.action==='visit') {
        const last=s.clues.find(c=>c.personId===other.id && c.observerId===seatId)?.lastVisit;
        check((last==null || weekIndex-last>=4) && !s.pending.some(i=>i.action==='visit' && i.seatId===seatId &&
          i.args.personId===other.id),'visitCoolingDown');
      }
      if (o.action==='recruit') check((a.role==='ruler' || a.role==='minister' || a.role==='governor') &&
        s.profiles.some(p=>p.seatId===seatId) && s.preferences.some(p=>p.personId===other.id && p.envoyId===seatId),'contactForbidden');
      s.pending.push({...o,args:{...o.args}});
      break;
    }
    case 'rumor': {
      const {observerId,subjectId,bias}=args as {observerId:string;subjectId:string;bias:number};
      check(Math.abs(bias)>=5 && Math.abs(bias)<=15,'invalidBias');
      check(w.seats.some(r=>r.id===observerId && r.factionId===factionId),'outOfScope');
      s.rumors.push({observerId,subjectId,bias,cityId,sourceId:seatId,clueId:o.intentId,sign:args.sign===true});
      break;
    }
    case 'report': fileReport(s,ctx,a,o); break;
    case 'inquire': request(s,ctx,a,o,events); break;
    case 'transfer': case 'publish': useProof(s,ctx,a,o,events); break;
    case 'bureau': {
      check(authorized(w,a,cityId) && a.role==='ruler','outOfScope');
      const level=args.level as number,limit=args.decoyLimit as number;
      check(level>=0 && limit>0 && !s.bureaus.some(b=>b.factionId===factionId && b.cityId===cityId),'decoyLocked');
      s.bureaus.push({cityId,factionId,limit,level,nodes:nodes(args)});
      break;
    }
    case 'applyDecoy': case 'plantDecoy': decoy(s,ctx,a,o,events); break;
    case 'spy': spy(s,ctx,a,o); break;
  }
}
function tick(s:IntelState,ctx:Context,events:Notice[]) {
  const {weekIndex,phase}=ctx;
  if (s.lastTick[phase]===weekIndex) return;
  switch (phase) {
    case 'M0':
      if (weekIndex%12===0) decay(s,events);
      trace(s,ctx,events);
      break;
    case 'M4':
      for (const p of s.profiles) for (const a of ctx.world.seats) {
        if (a.id!==p.seatId && !s.clues.some(c=>c.observerId===a.id && c.personId===p.seatId)) observe(s,events,a.id,p,0,weekIndex);
      }
      break;
    case 'W0':
      // Economy runs before intel at W5. Carry the signed material to its
      // next W5 with the original acquisition week, not a new operation.
      for (const x of s.operations) if (x.weekIndex===weekIndex-1) for (const nodeId of x.trueNodeIds) {
        emit(events,'techMaterial',{nodeId,sourceId:x.operationId,factionId:x.owner.factionId,
          method:'spy',verified:true,weekIndex:x.weekIndex});
      }
      break;
    case 'W5':
      receive(s,ctx);
      for (const o of s.pending) contact(s,ctx,o,events);
      s.pending=[];
      for (const q of s.inquiries.filter(i=>i.weekIndex===weekIndex).sort((a,b)=>compare(a.cityId,b.cityId)||compare(a.id,b.id))) {
        inspect(s,ctx,q,events);
      }
      for (const x of s.operations) if (x.weekIndex===weekIndex && !x.acquisitionTier) resolve(s,ctx,x,events);
      break;
    case 'C4':
      receive(s,ctx);
      review(s,events);
      break;
  }
  s.lastTick[phase]=weekIndex;
}
function apply(state:IntelState,ctx:Context,order:Action|null):Result<IntelState> {
  const events:Notice[]=[];
  try {
    if (!order) tick(state,ctx,events);
    else {
      const key=canonical([ctx.world.worldId,order.seatId,order.intentId]), payload=canonical(order);
      const prior=state.receipts.find(r=>r.key===key);
      check(!prior || prior.payload===payload,'ID_CONFLICT');
      if (!prior) {
        submit(state,ctx,order,events);
        state.receipts.push({key,payload});
      }
    }
    return {state,events};
  } catch (error) {
    if (!(error instanceof Rejection)) throw error;
    return {state,events:[],reject:error.message};
  }
}
function view(s:IntelState,a:Seat,w:Frame) {
  const bound=w.seats.find(x=>x.id===a.id);
  check(bound && holds(identity(bound),a),'scopeUnavailable');
  a=bound;
  const visible=(cityId:string)=>authorized(w,a,cityId);
  const reports=s.pages.filter(p=>visible(p.cityId) && p.readers.some(r=>holds(r,a)))
    .map(({pageId,cityId,reported,version})=>({pageId,cityId,reported,version}));
  const checks=s.checks.filter(c=>holds(c.holder,a) && reports.some(r=>r.pageId===c.pageId))
    .map(({pageId,actual,difference})=>({pageId,actual,difference}));
  const evidence=s.proofs.filter(p=>holds(p.holder,a) && (!holds(p.original,a) || (p.source==='court' ?
    a.role==='ruler' || a.role==='minister' : reports.some(r=>r.pageId===p.caseId))))
    .map(({caseId,actorId,establishedWeekIndex})=>({caseId,actorId,establishedWeekIndex,confidence:'确证'}));
  return structuredClone({
    clues:s.clues.filter(c=>c.observerId===a.id).map(c=>personView(s,c)),
    contacts:s.contacts.filter(c=>c.envoyId===a.id).map(({personId})=>({personId,contacted:true})),
    rumors:s.rumors.filter(r=>r.observerId===a.id).map(r=>({subjectId:r.subjectId,cityId:r.cityId,bias:r.bias,conflict:conflict(s,r)})),
    reports,checks,evidence,
    inquiries:s.inquiries.filter(q=>holds(q.holder,a) && visible(q.cityId)).map(({caseId,threshold,method})=>({caseId,threshold,method})),
    transfers:s.risk.filter(r=>r.transferred && visible(r.cityId)).map(r=>r.cityId),
    notices:s.notices.map(({publicFactId,actorId})=>({publicFactId,actorId,actionType:'audit'})),
    decoys:s.applications.filter(d=>d.planted && holds(d.owner,a) && visible(d.cityId)).map(({cityId,nodes})=>({cityId,nodes})),
    operations:s.operations.filter(x=>x.acquisitionTier && holds(x.owner,a)).map(x=>({operationId:x.operationId,
      acquisitionTier:x.acquisitionTier,materialRefs:x.acquisition>=40?x.nodes:[]})),
    traces:s.operations.filter(x=>x.traced && x.victimId===a.factionId && visible(x.targetCityId))
      .map(({targetCityId,exposureTier,dueMonthIndex})=>({cityId:targetCityId,exposureTier,dueMonthIndex})),
  });
}
// Personal knowledge belongs to the occupant, not the office. A successor may
// arrive between two ticks, so apply the same boundary on read and on write.
type BoundState=IntelState & {occupants:Scope[]};
function synchronize(s:BoundState,w:Frame) {
  const changed=new Set(w.seats.filter(a=>!s.occupants.some(b=>holds(b,a))).map(a=>a.id));
  if (!changed.size) return;
  s.profiles=s.profiles.filter(p=>!changed.has(p.seatId));
  s.preferences=s.preferences.filter(p=>!changed.has(p.envoyId) && !changed.has(p.personId));
  s.contacts=s.contacts.filter(c=>!changed.has(c.envoyId));
  s.pending=s.pending.filter(o=>!changed.has(o.seatId) && !changed.has(o.args.personId as string));
  s.rumors=s.rumors.filter(r=>!changed.has(r.observerId) && !changed.has(r.subjectId));
  s.clues=s.clues.filter(c=>!changed.has(c.observerId) && !changed.has(c.personId));
  s.occupants=w.seats.map(identity);
}
export const intel:Domain<BoundState>={
  id:'intel',specs,phases:['M0','M4','W0','W5','C4'],
  init:w=>({...init(),occupants:w.seats.map(identity)}),
  apply(state,ctx,order) {
    synchronize(state,ctx.world);
    const result=apply(state,ctx,order);
    return {...result,state};
  },
  view(state,a,w) {
    const snapshot={...state};
    synchronize(snapshot,w);
    return view(snapshot,a,w);
  },
};
