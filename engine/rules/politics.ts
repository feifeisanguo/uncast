import type {Action,Context,Domain,Frame,Notice,Params,Signatures} from '../../protocol/domain.ts';
import type {Phase,Seat} from '../../protocol/model.ts';
import {specs} from '../../protocol/domains/politics.ts';
import {canonical,compare} from '../core/canonical.ts';
import {capital,openWorkOrders} from '../domain/authority.ts';
import {efficiency,findRoute} from './domain.ts';

// ROLE-001/003. The core selects this profile only for scripts with politics enabled.
// Seat has no facilities or theatre list. Count distinct effective groups/conditions,
// never a sum of bonuses submitted by the person issuing a command.
const offices = {
  ruler:     {rank:0,base:6,cap:9,divisor:40,skill:2,facility:2,situation:2,votes:5},
  commander: {rank:1,base:5,cap:7,divisor:40,skill:2,facility:1,situation:1,votes:3},
  governor:  {rank:2,base:3,cap:5,divisor:40,skill:2,facility:2,situation:1,votes:2},
  minister:  {rank:3,base:3,cap:5,divisor:40,skill:2,facility:1,situation:1,votes:1},
  general:   {rank:4,base:2,cap:3,divisor:50,skill:1,facility:0,situation:1,votes:0},
  free:      {rank:5,base:2,cap:4,divisor:50,skill:2,facility:2,situation:1,votes:0},
};
type Office=keyof typeof offices;
function bounded(n:number,min:number,max:number){return Number.isSafeInteger(n)&&n>=min&&n<=max;}
function safe(n:number){if(!Number.isSafeInteger(n))throw Error('INTEGER_OVERFLOW');return n;}
export function rank(seat:Seat):number {return offices[seat.role??'free'].rank;}
export function budget(role:Office,ability:number,clarity:number,facilities:readonly string[]=[],conditions:readonly string[]=[]):number {
  if(!bounded(ability,0,100)||!bounded(clarity,0,100))throw Error('invalidBudgetInput');
  const row=offices[role];
  const bonus=Math.min(row.skill,Math.floor(ability/row.divisor))+Math.min(row.facility,new Set(facilities).size)+
    Math.min(row.situation,new Set(conditions).size);
  return Math.max(row.base,Math.min(row.cap,row.base+bonus-(clarity<40&&row.rank<4?1:0)));
}
export function weeklyLimit(seat:Seat):number {
  // Unbound legacy seats retain the scripted limit. Missing secondary skills
  // give no skill bonus; politics is not leadership or intelligence.
  if(!seat.role)return seat.weeklyActionLimit;
  return budget(seat.role,seat.role==='governor'||seat.role==='ruler'?seat.politics??90:0,70);
}
export function voteWeight(role:Office,merit:number,fame:number,relationPermille:number,titleBonusPermille:number):number {
  if(![merit,fame,relationPermille,titleBonusPermille].every(Number.isSafeInteger)||relationPermille<0)throw Error('voteInputMissing');
  const n=BigInt(offices[role].votes)*BigInt(Math.max(0,safe(500+merit)))*BigInt(Math.max(0,safe(200+fame)))*
    BigInt(relationPermille)*BigInt(1000+Math.min(150,Math.max(0,titleBonusPermille)));
  const d=500n*200n*1000n*1000n;
  return safe(Number((n+d/2n)/d));
}
type Regime=NonNullable<Context['states']['regimes']>['enabled'][number];
export function decide(regime:Regime,yes:number,total:number,ruler:boolean,commander:boolean){
  if(!bounded(total,0,Number.MAX_SAFE_INTEGER)||!bounded(yes,0,total))throw Error('voteInputMissing');
  const required=regime==='military'?Number((2n*BigInt(total)+2n)/3n):regime==='council'?Math.floor(total/2)+1:0;
  const missingApproval=regime==='monarchy'&&!ruler?'ruler':regime==='military'&&!commander?'commander':null;
  return {passed:total>0&&!missingApproval&&yes>=required,missingApproval,shortfall:Math.max(0,required-yes)};
}

type Pool={factionId:string;regime:Regime|null;commanderId:string|null;reserveGrant:number;adviserBonus:number;institutionBonus:number;
  governmentClarity:number;seasonId:number;factionQuota:number;tacticalReserve:number;unity:boolean};
type Binding={seatId:string;characterId:string;factionId:string};
type Authority=Binding & {role:Office;cityIds:string[];limit:number;politicalMerit:number};
type Plan=Binding & {planId:string;templateId:string;unitId:string;enabled:boolean;active:boolean};
type Appointment=Binding & {appointmentId:string;cityId:string;nodeId:string;edgeId:string|null;edgeLeft:number;
  startWeekIndex:number;etaWeekIndex:number|null;status:'travel'|'stranded'|'arrived'|'invalid'};
type Elector=Binding & {office:Office;weight:number;choice:string|null};
type Charge={charge:string;evidenceId:string;sanction:string};
type Motion={motionId:string;topic:string;factionId:string;seasonId:number;receiptId:string;initiatorId:string;
  cityId:string|null;target:Binding|null;orderId:string|null;charge:Charge|null;electors:Elector[];
  passed:boolean|null;used:boolean;yesWeight:number;totalWeight:number};
type Command=Binding & {orderId:string;unitId:string;status:'pending'|'obey'|'petition'|'refuse'|'ratified'|'cancelled';
  responseId:string|null;reviewed:boolean};
type MeritKind='production'|'defeated'|'recommended'|'spyDetected'|'cityDefended'|'lostCity'|'disobedience';
type Credit={sourceEventId:string;characterId:string;meritKind:MeritKind;revisionId:string;value:number};
type Change=Binding & {reason:string;due:number};
type Relief={reliefEventId:string;cityId:string;factionId:string;amount:number;weekIndex:number;recorded:boolean};
export type AlienationAdjustment={cityId:string;monthId:number;delta:number;vacuumWeeks:number};
export type PoliticsState={
  pools:Pool[];authority:Authority[];plans:Plan[];appointments:Appointment[];changes:Change[];suspended:Binding[];
  motions:Motion[];commands:Command[];endorsements:{signer:Binding;key:string}[];relief:Relief[];
  disputes:{factionId:string;sourceEventId:string;loss:number}[];credits:Credit[];merits:{characterId:string;politicalMerit:number}[];
  evidence:{evidenceId:string;charge:string;characterId:string}[];pending:Action[];receipts:{seatId:string;intentId:string;payload:string}[];
  samples:{cityId:string;weekIndex:number;twiceRisk:number}[];
  openedWeek:number;last:Partial<Record<Context['phase'],number>>;
};
// A batch can start with a linked debit and then run any other action in
// the same window. Own the union of phase writes, never just the first leaf.
// Authority is read-only until W0 replaces it; previous samples are filtered
// into a fresh array before appending. Historical receipts are append-only.
export function draftPolitics(previous:unknown,phase:Phase,_action?:string):PoliticsState {
  const p=previous as PoliticsState;
  const s={...p,last:{...p.last}};
  if(phase==='M0'||phase==='M4'||phase==='W0') s.receipts=p.receipts.slice();
  if(phase==='M0'||phase==='W0'||phase==='C3') s.pools=p.pools.map(x=>({...x}));
  if(phase==='W0'||phase==='W1'||phase==='W5') s.appointments=p.appointments.map(x=>travelling(x)?{...x}:x);
  if(phase==='M4'||phase==='W0'||phase==='C4') {
    s.commands=p.commands.map(x=>({...x}));
    s.motions=p.motions.map(m=>phase==='M4'&&m.passed===null?
      {...m,electors:m.electors.map(e=>({...e}))}:{...m});
  }
  switch(phase){
    case 'M4':
      s.pending=p.pending.slice();s.changes=p.changes.slice();s.appointments=p.appointments.slice();
      break;
    case 'W0':
      s.plans=p.plans.map(x=>({...x}));s.disputes=p.disputes.map(x=>({...x}));
      s.suspended=p.suspended.slice();s.relief=p.relief.slice();
      s.endorsements=p.endorsements.slice();s.evidence=p.evidence.slice();
      break;
    case 'W5':
      s.relief=p.relief.map(x=>x.recorded?x:{...x});
      break;
    case 'C4':
      s.merits=p.merits.map(x=>({...x}));s.credits=p.credits.slice();
      s.changes=p.changes.slice();s.evidence=p.evidence.slice();
      break;
  }
  return s;
}
const byId=(a:{id:string},b:{id:string})=>compare(a.id,b.id);
const binding=(a:Seat):Binding=>({seatId:a.id,characterId:a.characterId??a.id,factionId:a.factionId});
const matches=(b:Binding,a:Seat)=>b.seatId===a.id&&b.factionId===a.factionId&&b.characterId===(a.characterId??a.id);
const available=(s:PoliticsState,a:Seat)=>!s.suspended.some(x=>matches(x,a));
const pool=(s:PoliticsState,f:string)=>s.pools.find(p=>p.factionId===f)!;
const merit=(s:PoliticsState,id:string)=>s.merits.find(x=>x.characterId===id)?.politicalMerit??0;
const emit=(out:Notice[],kind:string,data:unknown,ledger:Notice['ledger']='authority')=>out.push({kind,ledger,data});
function controls(w:Frame,f:string,id:string){
  return w.cities.some(c=>c.id===id&&c.ownerId===f)&&w.controls.some(c=>c.cityId===id&&c.administrationId===f&&c.militaryControlId===f);
}
// ROUTE-001 / DIP-003: borrowed nodes are transit only, never office scope.
function passable(c:Context,f:string,id:string){
  const holder=c.world.controls.find(x=>x.cityId===id)?.militaryControlId;
  return !!holder&&controls(c.world,holder,id)&&(holder===f||!!c.states.canPass?.(f,holder,c.weekIndex));
}
function route(c:Context,f:string,from:string,to:string,trip?:Appointment){
  const w=c.world;
  if(!controls(w,f,to)||(!trip&&!controls(w,f,from)))return null;
  const allowed=new Set(w.cities.filter(x=>passable(c,f,x.id)).map(x=>x.id));
  if(!allowed.has(from))return null;
  const roads=w.roads.filter(r=>r.open&&allowed.has(r.from)&&allowed.has(r.to))
    .map(r=>trip?.edgeId===r.id&&trip.edgeLeft>0?{...r,cost:trip.edgeLeft}:r);
  const best=findRoute(roads,from,to);
  if(!best)return null;
  const domestic=roads.filter(r=>controls(w,f,r.from)&&controls(w,f,r.to));
  const local=domestic.length===roads.length?best:findRoute(domestic,from,to);
  const path=local?.cost===best.cost?local:best;
  const next=path.path[1];
  const edge=roads.filter(r=>(r.from===from&&r.to===next)||(r.to===from&&r.from===next)).sort((a,b)=>a.cost-b.cost||byId(a,b))[0];
  return {path,next,edge};
}
function snapshot(s:PoliticsState,w:Frame,a:Seat,besieged:readonly string[]):Authority {
  const p=pool(s,a.factionId),role=p.commanderId===a.id?'commander':a.role??'free';
  const cityIds=w.cities.filter(c=>controls(w,a.factionId,c.id)&&
    (role==='ruler'||(role==='governor'&&a.cityId===c.id))).map(c=>c.id).sort(compare);
  const situations=cityIds.filter(id=>besieged.includes(id));
  const limit=!available(s,a)?0:!a.role?weeklyLimit(a):budget(role,role==='ruler'||role==='governor'?a.politics??90:0,
    p.governmentClarity,[],situations);
  return {...binding(a),role,cityIds,limit,politicalMerit:merit(s,a.characterId??a.id)};
}
function init(w:Frame):PoliticsState {
  const pools=[...new Set(w.seats.map(a=>a.factionId))].sort(compare).map(factionId=>({factionId,regime:null,commanderId:null,
    reserveGrant:2,adviserBonus:0,institutionBonus:0,governmentClarity:70,seasonId:-1,factionQuota:0,tacticalReserve:0,unity:false}));
  const s:PoliticsState={pools,authority:[],plans:[],appointments:[],changes:[],suspended:[],motions:[],commands:[],endorsements:[],
    relief:[],disputes:[],credits:[],merits:[],evidence:[],pending:[],receipts:[],samples:[],openedWeek:-1,last:{}};
  s.authority=[...w.seats].sort(byId).map(a=>snapshot(s,w,a,[]));
  return s;
}
function configure(s:PoliticsState,c:Context,a:Seat,args:Params){
  if(a.role!=='ruler')return 'outOfScope';
  const p=pool(s,a.factionId);
  if(c.weekIndex!==0||p.regime||p.seasonId!==-1)return 'trialLocked';
  const {regime,reserveGrant,adviserBonus=0,institutionBonus=0,governmentClarity=70,commanderId=null}=args;
  if(!bounded(reserveGrant as number,2,3)||!bounded(adviserBonus as number,0,1)||!bounded(institutionBonus as number,0,2)||
    !bounded(governmentClarity as number,0,100)||!specs.enableTrial.fields.regime.some(r=>r===regime))return 'invalidPoolInput';
  if(!c.states.regimes)throw Error('MISSING_HOOK:M0.regimes');
  const {enabled}=c.states.regimes;
  if(!Array.isArray(enabled)||!enabled.length||new Set(enabled).size!==enabled.length||
    enabled.some(r=>!specs.enableTrial.fields.regime.includes(r)))throw Error('INVALID_REGIMES');
  if(!enabled.some(r=>r===regime))return 'regimeDisabled';
  if(commanderId!==null&&!c.world.seats.some(x=>x.id===commanderId&&x.factionId===a.factionId&&x.role==='general'))return 'outOfScope';
  Object.assign(p,{regime,reserveGrant,adviserBonus,institutionBonus,governmentClarity,commanderId});
}
function openPools(s:PoliticsState,c:Context,out:Notice[]){
  if(c.weekIndex%12!==0)return;
  const w=c.world,seasonId=Math.floor(c.weekIndex/12);
  Object.assign(w.letters,openWorkOrders(w));
  for(const p of s.pools){
    const f=p.factionId,rulers=w.seats.filter(a=>a.factionId===f&&a.role==='ruler');
    if(rulers.length>1)throw Error('capitalConflict');
    if(p.seasonId===seasonId||!rulers.length)continue;
    const politics=rulers[0]!.politics??90;
    if(!bounded(politics,0,100)||!bounded(p.reserveGrant,2,3))throw Error('invalidPoolInput');
    const factionQuota=Math.min(7,4+Math.floor(politics/30)+p.adviserBonus+p.institutionBonus+Math.min(1,p.factionQuota));
    const cityWorkOrder=w.cities.filter(city=>city.ownerId===f).sort(byId)
      .map(city=>({cityId:city.id,letters:w.letters[city.id]!}));
    Object.assign(p,{seasonId,factionQuota,tacticalReserve:p.reserveGrant});
    emit(out,'poolsOpened',{factionId:f,seasonId,factionQuota,cityWorkOrder,tacticalReserve:p.reserveGrant});
  }
}

// GOV-003: a travel receipt never grants office. Only a completed W1 move
// (or zero distance at dispatch) is eligible at the following W0 boundary.
const travelling=(x:Appointment)=>x.status==='travel'||x.status==='stranded';
function invalidate(x:Appointment,out:Notice[]){
  x.status='invalid';x.etaWeekIndex=null;
  emit(out,'appointmentInvalid',{appointmentId:x.appointmentId,reason:'APPOINTMENT_INVALID'});
}
function travel(s:PoliticsState,c:Context,out:Notice[]){
  for(const x of s.appointments.filter(travelling)){
    if(!controls(c.world,x.factionId,x.cityId)){invalidate(x,out);continue;}
    if(x.nodeId===x.cityId)continue;
    const r=route(c,x.factionId,x.nodeId,x.cityId,x);
    if(!r?.edge||!r.next){x.status='stranded';x.etaWeekIndex=null;}
    else {
      if(x.edgeId!==r.edge.id){x.edgeId=r.edge.id;x.edgeLeft=r.edge.cost;}
      x.status='travel';x.etaWeekIndex=safe(c.weekIndex+r.path.cost);
      // Keep the last borrowed approach pending until the W0 admission check.
      if(--x.edgeLeft===0&&(r.next!==x.cityId||controls(c.world,x.factionId,x.nodeId))){
        x.nodeId=r.next;x.edgeId=null;
      }
    }
    emit(out,'officerAdvanced',{...x});
  }
}
function applyChanges(s:PoliticsState,c:Context,out:Notice[]){
  const w=c.world;
  for(const x of s.changes.filter(x=>x.due<=c.weekIndex)){
    const a=w.seats.find(a=>matches(x,a));
    if(!a)continue;
    for(const j of s.appointments.filter(j=>travelling(j)&&matches(j,a)))invalidate(j,out);
    if(x.reason==='imprison')s.suspended.push(binding(a));
    if(x.reason==='restrict'||x.reason==='demote'||x.reason==='imprison'||a.role==='governor')a.role='general';
    if(pool(s,a.factionId).commanderId===a.id)pool(s,a.factionId).commanderId=null;
    emit(out,'officeChanged',{...x});
  }
  s.changes=s.changes.filter(x=>x.due>c.weekIndex);
  for(const x of s.appointments.filter(travelling)){
    const a=w.seats.find(a=>matches(x,a));
    if(!a||!available(s,a)||!controls(w,x.factionId,x.cityId)||a.role==='ruler'||a.role==='governor'||
      w.seats.some(b=>b.factionId===x.factionId&&b.cityId===x.cityId&&b.role==='governor')){invalidate(x,out);continue;}
    if(x.nodeId!==x.cityId){
      if(x.edgeId!==null&&x.edgeLeft===0){
        const edge=w.roads.find(r=>r.id===x.edgeId&&r.open);
        x.edgeId=null;
        if(edge&&passable(c,x.factionId,x.nodeId)&&
          ((edge.from===x.nodeId&&edge.to===x.cityId)||(edge.to===x.nodeId&&edge.from===x.cityId)))x.nodeId=x.cityId;
      }
      if(x.nodeId!==x.cityId){
        const r=route(c,x.factionId,x.nodeId,x.cityId,x);
        x.status=r?'travel':'stranded';x.etaWeekIndex=r?safe(c.weekIndex+r.path.cost):null;
        continue;
      }
    }
    if(x.etaWeekIndex===null||x.etaWeekIndex>c.weekIndex)continue;
    x.status='arrived';a.cityId=x.cityId;a.role='governor';
    const reliefEventId=canonical(['arrival',x.seatId,x.appointmentId,x.startWeekIndex]);
    s.relief.push({reliefEventId,cityId:x.cityId,factionId:x.factionId,amount:5,weekIndex:c.weekIndex,recorded:false});
    emit(out,'officerArrived',{...x,reliefEventId,weekIndex:c.weekIndex});
  }
}
export function openPoliticalWeek(s:PoliticsState,c:Context):Notice[]{
  const out:Notice[]=[];
  if(c.phase!=='W0'||s.openedWeek===c.weekIndex)return out;
  // A LIFE succession or founding can introduce a faction after Genesis.
  for(const factionId of [...new Set(c.world.seats.map(a=>a.factionId))].sort(compare)){
    if(!pool(s,factionId))s.pools.push({factionId,regime:null,commanderId:null,reserveGrant:2,adviserBonus:0,institutionBonus:0,
      governmentClarity:70,seasonId:-1,factionQuota:0,tacticalReserve:0,unity:false});
  }
  applyChanges(s,c,out);
  s.openedWeek=c.weekIndex;
  for(const p of s.pools)p.unity=c.besiegedIds.some(id=>c.world.cities.some(city=>city.id===id&&city.ownerId===p.factionId));
  s.authority=[...c.world.seats].sort(byId).map(a=>snapshot(s,c.world,a,c.besiegedIds));
  for(const a of s.authority){
    const seat=c.world.seats.find(x=>x.id===a.seatId)!;
    seat.weeklyActionLimit=a.limit;
    const {seatId,characterId,role,cityIds,limit}=a,weekIndex=c.weekIndex;
    emit(out,'authorityFrozen',{seatId,weekIndex,characterId,roles:[role],scope:cityIds});
    emit(out,'weekBudgetOpened',{seatId,weekIndex,weeklyActionLimit:limit,weeklyActionsLeft:limit});
    const plans=s.plans.filter(x=>x.seatId===seatId&&x.enabled).sort((x,y)=>compare(x.planId,y.planId));
    let left=Math.ceil(limit/2);
    for(const plan of plans){
      const active=matches(plan,seat)&&left>0;
      if(active)left--;
      if(plan.active!==active)emit(out,'planAdmission',{seatId,planId:plan.planId,active,reason:active?'restored':'planLimitExceeded'});
      plan.active=active;
    }
  }
  return out;
}

function canDirect(s:PoliticsState,c:Context,a:Seat,unitId:string){
  const u=c.world.units.find(u=>u.id===unitId&&u.ownerId===a.factionId&&u.troopCount>0);
  if(!u)return false;
  const auth=s.authority.find(x=>matches(x,a));
  return !!auth&&((auth.role==='ruler'||auth.role==='governor')&&auth.cityIds.includes(u.cityId)&&controls(c.world,a.factionId,u.cityId)||
    (auth.role==='general'||auth.role==='commander')&&a.cityId===u.cityId||
    s.commands.some(x=>matches(x,a)&&x.unitId===unitId&&x.status==='obey'));
}
function manage(s:PoliticsState,c:Context,a:Seat,i:Action,out:Notice[]){
  const {planId,operation}=i.args as Record<string,string>;
  const own=s.plans.filter(x=>matches(x,a)),prior=own.find(x=>x.planId===planId);
  const unitId=String(i.args.unitId??prior?.unitId??''),templateId=String(i.args.templateId??prior?.templateId??'');
  if(!planId||!canDirect(s,c,a,unitId))return 'outOfScope';
  if(i.action==='redirect'){
    if(!prior?.active||prior.unitId!==unitId)return 'planUnavailable';
    const p=pool(s,a.factionId);
    if(!p.tacticalReserve)return 'quotaShort';
    p.tacticalReserve--;
    emit(out,'tacticalRedirected',{seatId:a.id,planId,unitId,templateId:prior.templateId,tacticalReserve:p.tacticalReserve});
    return;
  }
  if(operation==='create'?!!prior:!prior)return 'invalidPlan';
  const active=operation!=='disable',limit=Math.ceil(a.weeklyActionLimit/2);
  if(active&&!prior?.active&&own.filter(x=>x.active).length>=limit)return 'planLimitExceeded';
  if(active&&!templateId||!active&&(i.args.unitId!==undefined||i.args.templateId!==undefined))return 'invalidPlan';
  const next={...binding(a),planId,unitId,templateId,enabled:active,active};
  if(prior)Object.assign(prior,next);else s.plans.push(next);
  emit(out,'planAdmission',{seatId:a.id,planId,active,limit,reason:operation});
}
function dispute(s:PoliticsState,factionId:string,sourceEventId:string,loss:number){
  if(!bounded(loss,3,8))throw Error('disputeLossInvalid');
  const prior=s.disputes.find(x=>x.factionId===factionId&&x.sourceEventId===sourceEventId);
  if(prior)prior.loss=Math.max(prior.loss,loss);else s.disputes.push({factionId,sourceEventId,loss});
}
function closeClarity(s:PoliticsState,c:Context,out:Notice[]){
  for(const p of s.pools){
    const {factionId,unity}=p;
    for(const item of s.disputes.filter(d=>d.factionId===factionId)){
      if(!bounded(item.loss,3,8))throw Error('disputeLossInvalid');
      p.governmentClarity=Math.max(0,p.governmentClarity-item.loss);
    }
    const governmentClarity=p.governmentClarity;
    emit(out,'clarityChanged',{factionId,governmentClarity,unity});
    if(governmentClarity<40)for(const city of c.world.cities.filter(city=>city.ownerId===factionId).sort(byId))
      emit(out,'moraleAdjustment',{factionId,cityId:city.id,monthId:Math.floor(c.weekIndex/4),delta:-1,reason:'lowClarity'});
  }
  s.disputes=[];
}
function canOpen(s:PoliticsState,p:Pool,motionId:string){
  if(p.unity)return 'unityLock';
  if(s.motions.some(x=>x.factionId===p.factionId&&x.motionId===motionId))return 'duplicateMotion';
  if(p.regime&&s.motions.filter(x=>x.factionId===p.factionId&&x.seasonId===p.seasonId).length>=3)return 'motionLimitExceeded';
}
function openMotion(s:PoliticsState,c:Context,a:Seat,receiptId:string,motionId:string,topic:string,cityId:string|null,
  target:Binding|null,orderId:string|null,charge:Charge|null,out:Notice[]){
  const {factionId}=a,p=pool(s,factionId);
  const reason=canOpen(s,p,motionId);
  if(reason)return reason;
  const electors:Elector[]=[];
  for(const auth of s.authority.filter(x=>x.factionId===factionId&&offices[x.role].votes>0&&x.limit>0)){
    const seat=c.world.seats.find(x=>matches(auth,x));
    if(!seat||!available(s,seat))continue;
    const life=c.states.voteModifiers?.(auth.characterId);
    const weight=voteWeight(auth.role,auth.politicalMerit,life?.fame??0,1000,life?.titleBonusPermille??0);
    electors.push({...binding(seat),office:auth.role,weight,choice:null});
  }
  if(!electors.length)return 'notElector';
  s.motions.push({motionId,topic,factionId,seasonId:p.seasonId,receiptId,initiatorId:a.id,cityId,target,orderId,charge,
    electors,passed:null,used:false,yesWeight:0,totalWeight:0});
  emit(out,'motionOpened',{motionId,receiptId,topic,seatId:a.id});
}
function propose(s:PoliticsState,c:Context,a:Seat,i:Action,out:Notice[]){
  const {topic,motionId,cityId,targetSeatId}=i.args as Record<string,string>;
  const auth=s.authority.find(x=>matches(x,a)),target=c.world.seats.find(x=>x.id===targetSeatId&&x.factionId===a.factionId);
  if(!auth||!offices[auth.role].votes||!cityId||!topic||!motionId||!controls(c.world,a.factionId,cityId)||
    (topic==='pacify'?!!targetSeatId:!target||!available(s,target)))return 'outOfScope';
  return openMotion(s,c,a,i.intentId,motionId,topic,cityId,target?binding(target):null,null,null,out);
}
function impeach(s:PoliticsState,c:Context,a:Seat,i:Action,out:Notice[]){
  const {caseId,targetSeatId,charge,evidenceId,sanction}=i.args as Record<string,string>;
  const p=pool(s,a.factionId),target=c.world.seats.find(x=>x.id===targetSeatId&&x.factionId===a.factionId);
  if(!target||target===a||!a.role||!available(s,target))return 'outOfScope';
  if(!caseId||!charge||!specs.impeach.fields.charge.some(v=>v===charge)||!evidenceId||!sanction||
    !specs.impeach.fields.sanction.some(v=>v===sanction))return 'invalidCharge';
  const reason=canOpen(s,p,caseId);
  if(reason)return reason;
  const key=canonical([binding(target),i.args]);
  if(i.action==='endorse'){
    if(!s.endorsements.some(x=>x.key===key&&matches(x.signer,a)))s.endorsements.push({key,signer:binding(a)});
    return;
  }
  const supported=s.endorsements.some(x=>x.key===key&&x.signer.characterId!==binding(a).characterId&&
    c.world.seats.some(b=>matches(x.signer,b)&&!!b.role&&available(s,b)));
  if(!supported&&(!p.regime||merit(s,binding(a).characterId)<50))return 'insufficientSupport';
  const error=openMotion(s,c,a,i.intentId,caseId,'impeachment',null,binding(target),null,{charge,evidenceId,sanction},out);
  if(error)return error;
  if(p.regime)dispute(s,p.factionId,caseId,['imprison','execute'].includes(sanction)?8:3);
}
function answer(s:PoliticsState,c:Context,a:Seat,i:Action,out:Notice[]){
  const x=s.commands.find(x=>matches(x,a)&&x.orderId===i.args.orderId);
  if(!x)return 'outOfScope';
  if(x.status!=='pending')return 'alreadyAnswered';
  const response=i.args.response,p=pool(s,x.factionId);
  if(response==='petition'){
    const reason=openMotion(s,c,a,i.intentId,x.orderId,'petition',null,binding(a),x.orderId,null,out);
    if(reason)return reason;
  }else if(response==='refuse'){
    if(p.unity)return 'unityLock';
    if(!p.regime)return 'trialDisabled';
    dispute(s,x.factionId,x.orderId,3);
    s.evidence.push({evidenceId:x.orderId,charge:'disobedience',characterId:x.characterId});
    emit(out,'loyaltyAdjustment',{characterId:x.characterId,orderId:x.orderId,delta:-5},'relationship');
  }else if(response!=='obey')return 'invalidResponse';
  x.status=response;x.responseId=i.intentId;
  emit(out,'orderAnswered',{orderId:x.orderId,seatId:a.id,status:x.status});
}
function receipt(s:PoliticsState,m:Motion){return s.receipts.some(r=>r.seatId===m.initiatorId&&r.intentId===m.receiptId);}
function vote(s:PoliticsState,a:Seat,i:Action){
  const m=s.motions.find(x=>x.motionId===i.args.motionId&&x.factionId===a.factionId);
  if(!m||!receipt(s,m)||m.passed!==null)return 'motionUnavailable';
  if(pool(s,a.factionId).unity)return 'unityLock';
  const elector=m.electors.find(x=>matches(x,a));
  if(!elector)return 'notElector';
  if(elector.choice!==null)return 'duplicateVote';
  elector.choice=String(i.args.choice);
}
function countVotes(s:PoliticsState,c:Context,out:Notice[]){
  for(const m of s.motions.filter(m=>m.passed===null&&receipt(s,m))){
    const {motionId,factionId}=m,p=pool(s,factionId);
    if(p.unity)continue;
    let ruler=false,commander=false;
    for(const e of m.electors){
      const a=c.world.seats.find(a=>matches(e,a)&&available(s,a));
      m.totalWeight=safe(m.totalWeight+e.weight);
      if(a&&e.choice==='yes'){
        m.yesWeight=safe(m.yesWeight+e.weight);
        if(e.office==='ruler'&&a.role==='ruler')ruler=true;
        if(e.office==='commander'&&p.commanderId===a.id)commander=true;
      }
      emit(out,'voteWeighted',{motionId,seatId:e.seatId,voteWeight:e.weight});
    }
    const regime=['appointment','dismissal','transfer'].includes(m.topic)?p.regime??'council':'council';
    const result=decide(regime,m.yesWeight,m.totalWeight,ruler,commander);
    m.passed=result.passed;
    emit(out,'motionDecided',{motionId,regime,yesWeight:m.yesWeight,totalWeight:m.totalWeight,...result});
    const command=s.commands.find(x=>x.orderId===m.orderId&&x.factionId===factionId);
    if(command&&m.topic==='petition'){
      command.status=m.passed?'cancelled':'obey';m.used=true;
      emit(out,'orderReviewed',{orderId:m.orderId,status:command.status});
    }
    if(command&&m.topic==='ratification'){
      m.used=true;
      if(m.passed&&command.status==='refuse'){
        command.status='ratified';
        emit(out,'loyaltyAdjustment',{characterId:command.characterId,orderId:command.orderId,delta:5},'relationship');
      }
    }
  }
}

// Do not trust an order's claimed rank. Scope and sponsorship are rechecked
// against the previous W0 and the current administration before arbitration.
const precedence=['decree','resolution','office','charter','merit'] as const;
type Candidate={basis:typeof precedence[number];politicalMerit:number;seatId:string;intentId:string;sequence:number};
export function authorityOrder(a:Candidate,b:Candidate){
  return precedence.indexOf(a.basis)-precedence.indexOf(b.basis)||b.politicalMerit-a.politicalMerit||
    compare(a.seatId,b.seatId)||a.sequence-b.sequence||compare(a.intentId,b.intentId);
}
function monthly(s:PoliticsState,c:Context,a:Seat,i:Action){
  const w=c.world,p=pool(s,a.factionId),auth=s.authority.find(x=>matches(x,a));
  const target=w.seats.find(b=>b.id===i.args.targetSeatId&&b.factionId===a.factionId);
  if(!auth||!target||!available(s,target)||!target.role||target.role==='ruler'||target.id===a.id)return 'outOfScope';
  const ruler=a.role==='ruler'&&auth.role==='ruler';
  if(!ruler&&!(a.role==='minister'&&auth.role==='minister'&&i.args.motionId))return 'outOfScope';
  const journey=s.appointments.find(x=>matches(x,target)&&travelling(x));
  let cityId:string|undefined,topic:string;
  if(i.action==='command'){
    if(s.commands.some(x=>x.orderId===i.args.orderId&&x.factionId===p.factionId))return 'duplicateOrder';
    cityId=w.units.find(u=>u.id===i.args.unitId&&u.ownerId===p.factionId&&u.troopCount>0)?.cityId;
    topic='transfer';
  }else if(i.action==='dismiss'){
    if(!journey&&target.role!=='governor')return 'APPOINTMENT_INVALID';
    cityId=journey?.cityId??target.cityId;topic='dismissal';
  }else {
    cityId=String(i.args.cityId);topic='appointment';
    if(cityId===capital(w,p.factionId))return 'capitalConflict';
    if(journey||target.role==='governor'||p.commanderId===target.id||
      s.appointments.some(j=>j.cityId===cityId&&travelling(j))||
      w.seats.some(b=>b.factionId===p.factionId&&b.role==='governor'&&b.cityId===cityId))return 'APPOINTMENT_INVALID';
  }
  const executive=s.authority.find(x=>x.factionId===p.factionId&&x.role==='ruler'&&w.seats.some(b=>matches(x,b)&&b.role==='ruler'));
  if(!cityId||!executive?.cityIds.includes(cityId)||!controls(w,p.factionId,cityId))return 'outOfScope';
  const from=capital(w,p.factionId);
  if(!from)return 'outOfScope';
  if(topic!=='transfer'&&!journey){
    const city=w.cities.find(city=>city.id===cityId)!;
    if(efficiency(city,route(c,p.factionId,from,cityId)?.path??null,c.besiegedIds.includes(cityId))<650)return 'CITY_ISOLATED';
  }
  const m=s.motions.find(m=>m.motionId===i.args.motionId&&m.factionId===p.factionId);
  if(i.args.motionId!==undefined){
    if(!m||!receipt(s,m)||m.used||m.passed===false||m.topic!==topic||!m.target||!matches(m.target,target)||m.cityId!==cityId)
      return 'approvalMissing';
  }else if(p.regime&&p.regime!=='monarchy')return 'approvalMissing';
  if(p.unity&&m?.passed===null)return 'unityLock';
  s.pending.push({...i,args:{...i.args}});
}
function ruleMonthly(s:PoliticsState,c:Context,out:Notice[]){
  countVotes(s,c,out);
  const submitted=s.pending.length;
  const candidates=s.pending.flatMap(i=>{
    const a=c.world.seats.find(x=>x.id===i.seatId)!,target=c.world.seats.find(x=>x.id===i.args.targetSeatId)!;
    const auth=s.authority.find(x=>matches(x,a))!;
    const motion=s.motions.find(m=>m.motionId===i.args.motionId&&m.factionId===a.factionId);
    if(motion&&!motion.passed){
      emit(out,'authorityDenied',{intentId:i.intentId,reason:'approvalMissing'});return [];
    }
    const basis:Candidate['basis']=a.role==='ruler'?'decree':'resolution';
    const keys=i.action==='command'?['unit:'+i.args.unitId,canonical([a.factionId,i.args.orderId])]:['seat:'+target.id];
    if(i.action==='appoint')keys.push('city:'+i.args.cityId);
    return [{...i,basis,keys,politicalMerit:auth.politicalMerit,a,target,motion}];
  }).sort(authorityOrder);
  s.pending=[];
  const winners:typeof candidates=[];
  const losers=new Map<string,string[]>();
  for(const i of candidates){
    const winner=winners.find(x=>x.keys.some(key=>i.keys.includes(key)));
    if(winner){losers.get(winner.intentId)!.push(i.intentId);continue;}
    winners.push(i);losers.set(i.intentId,[]);
  }
  for(const i of winners){
    const {target,motion,intentId,basis,args}=i,who=binding(target);
    if(motion)motion.used=true;
    emit(out,'authorityRuled',{conflictId:i.keys[0],winnerId:intentId,basis,rejectedIds:losers.get(intentId)!});
    if(i.action==='command'){
      const x:Command={...who,orderId:String(args.orderId),unitId:String(args.unitId),status:'pending',responseId:null,reviewed:false};
      s.commands.push(x);emit(out,'orderIssued',{...x});
    }else if(i.action==='dismiss'){
      s.changes.push({...who,reason:'dismiss',due:c.weekIndex});
      emit(out,'dismissalOrdered',{...who,weekIndex:c.weekIndex});
    }else {
      const cityId=String(args.cityId),nodeId=target.cityId??capital(c.world,who.factionId)!;
      const r=route(c,who.factionId,nodeId,cityId);
      const x:Appointment={...who,appointmentId:intentId,cityId,nodeId,edgeId:null,edgeLeft:0,startWeekIndex:c.weekIndex,
        etaWeekIndex:r?safe(c.weekIndex+r.path.cost):null,status:r?'travel':'stranded'};
      s.appointments.push(x);emit(out,'appointmentIssued',{...x});
    }
  }
  if(!winners.length&&submitted)emit(out,'authorityDenied',{reason:'noValidOrder'});
}
function pacify(s:PoliticsState,c:Context,a:Seat,i:Action,out:Notice[]){
  const p=pool(s,a.factionId),city=c.world.cities.find(x=>x.id===i.args.cityId);
  const auth=s.authority.find(x=>matches(x,a));
  if(!city||!auth?.cityIds.includes(city.id)||a.role!=='ruler'||!controls(c.world,p.factionId,city.id))return 'outOfScope';
  if(p.factionQuota<=0)return 'quotaShort';
  const m=s.motions.find(m=>m.motionId===i.args.motionId&&m.factionId===a.factionId);
  const major=city.alienation>=60;
  if((major||i.args.motionId!==undefined)&&(!m||!receipt(s,m)||!m.passed||m.used||m.topic!=='pacify'||m.cityId!==city.id))return 'approvalMissing';
  if(!route(c,p.factionId,capital(c.world,p.factionId)!,city.id))return 'CITY_ISOLATED';
  if(m)m.used=true;
  p.factionQuota--;
  const x={reliefEventId:canonical(['pacify',a.id,i.intentId]),cityId:city.id,factionId:a.factionId,amount:major?10:15,weekIndex:c.weekIndex};
  s.relief.push({...x,recorded:false});
  emit(out,'pacificationOrdered',{...x,seatId:a.id,intentId:i.intentId,factionQuota:p.factionQuota});
}

// Only verified internal facts enter 3b2. A revision replaces the *net* credit
// for its original quantity. Attribution changes reverse the old beneficiary first.
export type MeritFact={sourceEventId:string;characterId:string;meritKind:MeritKind;revisionId:string;
  gold?:number;grain?:number;defeated?:number;revoked?:boolean};
function creditValue(f:MeritFact){
  if(f.revoked)return 0;
  function hundred(n:number|undefined){if(n===undefined||!bounded(n,0,Number.MAX_SAFE_INTEGER))throw Error('invalidMerit');return Math.floor(n/100);}
  switch(f.meritKind){
    case 'production':return hundred(f.gold)+hundred(f.grain);
    case 'defeated':return hundred(f.defeated);
    case 'recommended':return 5;
    case 'spyDetected':return 8;
    case 'cityDefended':return 10;
    case 'lostCity':return -15;
    case 'disobedience':return -10;
    default:throw Error('invalidMerit');
  }
}
function post(s:PoliticsState,f:MeritFact,out:Notice[]){
  const {sourceEventId,characterId,meritKind,revisionId}=f;
  if(!sourceEventId||!characterId||!meritKind||!revisionId)throw Error('creditPending');
  const entries=s.credits.filter(x=>x.sourceEventId===sourceEventId&&x.meritKind===meritKind);
  if(entries.some(x=>x.revisionId===revisionId))return;
  const old=entries.at(-1),value=creditValue(f);
  function change(id:string,delta:number){
    if(!delta)return;
    let account=s.merits.find(m=>m.characterId===id);
    if(!account){account={characterId:id,politicalMerit:0};s.merits.push(account);}
    account.politicalMerit=safe(account.politicalMerit+delta);
    emit(out,'meritPosted',{sourceEventId,characterId:id,meritKind,revisionId,delta,politicalMerit:account.politicalMerit});
  }
  if(old&&old.characterId!==characterId)change(old.characterId,-old.value);
  change(characterId,value-(old?.characterId===characterId?old.value:0));
  s.credits.push({sourceEventId,characterId,meritKind,revisionId,value});
}
function review(s:PoliticsState,c:Context,out:Notice[]){
  for(const {kind,ledger,data} of c.events){
    if(!data||typeof data!=='object')continue;
    const d=data as Record<string,unknown>;
    if(kind==='meritConfirmed'&&ledger==='information'&&d.confirmed===true)post(s,data as MeritFact,out);
    // The legacy court already emitted this source. Mirror once, not a second
    // +8. If other credits exist, publish the combined balance for LIFE-001.
    if(kind==='meritPosted'&&ledger==='authority'&&d.meritKind==='spyDetected'&&d.delta===8&&!d.revisionId){
      const notices:Notice[]=[];
      post(s,{...data as MeritFact,revisionId:'court'},notices);
      if(merit(s,String(d.characterId))!==d.politicalMerit)out.push(...notices);
    }
    if(kind==='chargeConfirmed'&&ledger==='information'&&typeof d.evidenceId==='string'&&typeof d.characterId==='string'&&typeof d.charge==='string'){
      if(!s.evidence.some(x=>x.evidenceId===d.evidenceId))s.evidence.push({evidenceId:d.evidenceId,characterId:d.characterId,charge:d.charge});
    }
    if(kind==='outcomeConfirmed'&&ledger==='authority'&&d.success===true){
      const x=s.commands.find(x=>x.orderId===d.orderId&&x.status==='refuse'&&x.unitId===d.unitId&&x.characterId===d.characterId);
      const a=x&&c.world.seats.find(a=>matches(x,a));
      if(x&&a&&!x.reviewed&&x.responseId&&!openMotion(s,c,a,x.responseId,x.orderId,'ratification',null,binding(a),x.orderId,null,out))x.reviewed=true;
    }
  }
  for(const x of s.commands.filter(x=>x.status==='refuse'||x.status==='ratified')){
    const revoked=x.status==='ratified';
    post(s,{characterId:x.characterId,sourceEventId:canonical([x.factionId,x.orderId]),meritKind:'disobedience',
      revisionId:revoked?'ratified':'refused',revoked},out);
  }
  for(const m of s.motions){
    const {charge,target,motionId:caseId}=m;
    if(!charge||!target||m.used||m.passed===null||!receipt(s,m))continue;
    const {evidenceId,sanction}=charge;
    if(m.passed&&!s.evidence.some(e=>e.characterId===target.characterId&&e.charge===charge.charge&&e.evidenceId===evidenceId))continue;
    m.used=true;
    emit(out,'caseClosed',{caseId,verdictId:caseId,evidenceRefs:[evidenceId],passed:m.passed},'information');
    if(!m.passed)continue;
    emit(out,'sanctionOrdered',{caseId,sanction,...target});
    if(sanction==='execute')emit(out,'executionRequested',{...target,caseId,duePhase:'C1'});
    else if(sanction!=='reprimand')s.changes.push({...target,reason:sanction,due:c.weekIndex+1});
  }
}

function act(s:PoliticsState,c:Context,a:Seat,i:Action,out:Notice[]){
  switch(i.action){
    case 'enableTrial':return configure(s,c,a,i.args);
    case 'plan':case 'redirect':return manage(s,c,a,i,out);
    case 'propose':return propose(s,c,a,i,out);
    case 'endorse':case 'impeach':return impeach(s,c,a,i,out);
    case 'answer':return answer(s,c,a,i,out);
    case 'vote':return vote(s,a,i);
    case 'appoint':case 'dismiss':case 'command':return monthly(s,c,a,i);
    case 'reward':{
      // Payment is a prior economy leaf of this W0 batch. Never consume an
      // estimate, a partial payment or a charge that belongs to another seat.
      const cityId=String(i.args.cityId),reliefEventId=canonical(['reward',i.args.chargeId]);
      if(!controls(c.world,a.factionId,cityId)||!s.authority.some(x=>matches(x,a)&&x.cityIds.includes(cityId)))return 'outOfScope';
      const paymentId=c.states.rewardPaymentId?.(a.id,cityId,String(i.args.chargeId));
      if(!paymentId||s.relief.some(x=>x.reliefEventId===reliefEventId))return 'paymentRequired';
      s.relief.push({reliefEventId,cityId,factionId:a.factionId,amount:8,weekIndex:c.weekIndex,recorded:false});
      emit(out,'rewardOrdered',{cityId,reliefEventId,seatId:a.id,intentId:i.intentId,chargeId:i.args.chargeId,paymentId});return;
    }
    case 'pacify':return pacify(s,c,a,i,out);
    default:return 'invalidAction';
  }
}
// GOV-003 hands off doubled samples. Never write city.alienation here: C3
// belongs to GOV-002, which also consumes relief and handles the monthly clamp.
export function monthlyRisk(samples:readonly number[]){
  if(samples.length!==4||samples.some(n=>!bounded(n,0,32)))throw Error('INCOMPLETE_MONTH');
  return {increase:Math.ceil(samples.reduce((sum,n)=>sum+n,0)/8),vacuumWeeks:samples.filter(n=>n>0).length};
}
function sampleTravel(s:PoliticsState,c:Context,out:Notice[]){
  const weekIndex=c.weekIndex;
  s.samples=s.samples.filter(x=>Math.floor(x.weekIndex/4)===Math.floor(weekIndex/4));
  for(const city of [...c.world.cities].sort(byId)){
    const cityId=city.id;
    const lane=c.events.findLast(e=>e.kind==='governed'&&(e.data as {cityId:string}).cityId===cityId)?.data as {efficiency:number;siege:boolean}|undefined;
    if(!lane)continue;
    const remote=cityId!==capital(c.world,city.ownerId)&&!c.world.seats.some(a=>a.role==='governor'&&a.cityId===cityId&&a.factionId===city.ownerId);
    const base=!controls(c.world,city.ownerId,cityId)||lane.efficiency<400?6:remote&&lane.efficiency<650?3:remote&&lane.efficiency<850?1:0;
    const effective=s.appointments.some(x=>x.cityId===cityId&&x.status==='travel'&&x.factionId===city.ownerId);
    const extra=(city.shortage?2:0)+(city.cityMorale<30?2:0)+(lane.siege||c.besiegedIds.includes(cityId)?1:0);
    const twiceRisk=base===0?0:base*(effective?1:2)+2*extra;
    s.samples.push({cityId,weekIndex,twiceRisk});
    emit(out,'governanceSample',{cityId,weekIndex,twiceRisk,effective,base},'relationship');
  }
}
// A W0 order is not a recovery receipt. Only W5 can mark it effective.
export function alienationAdjustment(s:PoliticsState,cityId:string,ownerId:string,monthId:number):AlienationAdjustment {
  const start=monthId*4;
  const samples=s.samples.filter(x=>x.cityId===cityId);
  if(samples.some((x,i)=>x.weekIndex!==start+i))throw Error('INCOMPLETE_MONTH');
  const {increase,vacuumWeeks}=monthlyRisk(samples.map(x=>x.twiceRisk));
  const consumed=new Set<string>();
  let relief=0,pause=false;
  for(const x of s.relief){
    if(!x.recorded||x.cityId!==cityId||x.factionId!==ownerId||x.weekIndex<start||x.weekIndex>=start+4)continue;
    if(consumed.has(x.reliefEventId))throw Error('DUPLICATE_LEDGER_KEY');
    consumed.add(x.reliefEventId);
    pause ||= x.amount===10||x.amount===15;
    relief=safe(relief+x.amount);
  }
  return {cityId,monthId,delta:(pause?0:increase)-relief,vacuumWeeks};
}
function heartbeat(s:PoliticsState,c:Context,out:Notice[]){
  if(s.last[c.phase]===c.weekIndex)return;
  s.last[c.phase]=c.weekIndex;
  switch(c.phase){
    case 'M0':openPools(s,c,out);break;
    case 'M4':ruleMonthly(s,c,out);break;
    case 'W1':travel(s,c,out);break;
    case 'W5':{
      for(const x of s.relief){
        if(x.weekIndex!==c.weekIndex||x.recorded||!controls(c.world,x.factionId,x.cityId))continue;
        x.recorded=true;
        const {reliefEventId,cityId,factionId,amount,weekIndex}=x;
        emit(out,'reliefRecorded',{reliefEventId,cityId,factionId,amount,weekIndex,pauseIncrease:amount===10||amount===15},'relationship');
      }
      for(const x of s.appointments.filter(travelling)){
        if(!controls(c.world,x.factionId,x.cityId))invalidate(x,out);
        else emit(out,'appointmentSample',{cityId:x.cityId,weekIndex:c.weekIndex,effective:x.status==='travel'});
      }
      sampleTravel(s,c,out);
      break;
    }
    case 'C3':{
      closeClarity(s,c,out);
      const sampled=new Set(s.samples.map(x=>x.cityId));
      for(const city of [...c.world.cities].sort(byId))if(sampled.has(city.id)){
        const proposal=alienationAdjustment(s,city.id,city.ownerId,Math.floor(c.weekIndex/4));
        emit(out,'alienationAdjustment',proposal,'relationship');
      }
      break;
    }
    case 'C4':review(s,c,out);break;
  }
}
export const politics:Domain<PoliticsState>={
  id:'politics',specs,phases:['M0','M4','W0','W1','W5','C3','C4'],init,
  apply(state,c,i){
    const events:Notice[]=[];
    const fail=(reject:string)=>({state,events:[],reject});
    if(i){
      const sig=(specs as Signatures)[i.action];
      if(i.domain!=='politics'||!sig||sig.phase!==c.phase||i.weekIndex!==c.weekIndex)return fail('wrongWindow');
      if(!c.actor||c.actor.id!==i.seatId)return fail('seatUnavailable');
      const prior=state.receipts.find(r=>r.seatId===i.seatId&&r.intentId===i.intentId);
      if(prior)return prior.payload===canonical(i)?{state,events}:fail('ID_CONFLICT');
    }
    if(c.phase==='W0')events.push(...openPoliticalWeek(state,c));
    if(!i)heartbeat(state,c,events);
    else {
      const a=c.world.seats.find(a=>a.id===i.seatId);
      if(!a||!available(state,a)||!a.role||!state.authority.some(x=>matches(x,a)))return fail('seatUnavailable');
      const reject=act(state,c,a,i,events);
      if(reject)return fail(reject);
      state.receipts.push({seatId:a.id,intentId:i.intentId,payload:canonical(i)});
    }
    return {state,events};
  },
  view(s,a,w){
    const auth=s.authority.find(x=>matches(x,a)),p=pool(s,a.factionId);
    if(!auth||!p||!available(s,a)||!a.role)return {};
    const scope=auth.cityIds.filter(id=>controls(w,a.factionId,id));
    const plans=s.plans.filter(x=>matches(x,a)).map(x=>({...x}));
    return {scope,weeklyActionLimit:auth.limit,weeklyActionsLeft:w.remaining.find(x=>x.seatId===a.id)?.points??0,
      plans,planLimit:Math.ceil(auth.limit/2),activePlans:plans.filter(x=>x.active).length,
      politicalMerit:merit(s,auth.characterId),governmentClarity:p.governmentClarity,unity:p.unity,
      ...(auth.role==='ruler'?{factionQuota:p.factionQuota,tacticalReserve:p.tacticalReserve}:{}),
      letters:scope.map(cityId=>({cityId,letters:w.letters[cityId]??0})),
      appointments:s.appointments.filter(x=>matches(x,a)||auth.role==='ruler'&&x.factionId===a.factionId)
        .map(({appointmentId,cityId,status,etaWeekIndex})=>({appointmentId,cityId,status,etaWeekIndex})),
      commands:s.commands.filter(x=>matches(x,a)||auth.role==='ruler'&&x.factionId===a.factionId).map(x=>({...x})),
      motions:s.motions.filter(x=>x.electors.some(e=>matches(e,a))||x.initiatorId===a.id&&x.factionId===a.factionId)
        .map(({motionId,topic,passed,yesWeight,totalWeight})=>({motionId,topic,passed,yesWeight,totalWeight}))};
  },
};
