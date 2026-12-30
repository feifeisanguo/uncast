import type {Action,Context,Domain,Frame,Notice,Result} from '../../protocol/domain.ts';
import type {Seat,Unit} from '../../protocol/model.ts';
import {specs} from '../../protocol/domains/war.ts';
import {canonical,compare} from '../core/canonical.ts';
import {borderOf} from '../domain/border.ts';
import {authorized,militaryOrder} from './muster.ts';
import {findRoute} from './domain.ts';
import {activeTroopTypes,verifyRoster} from './roster.ts';
import {components,hasActiveTroopType} from './formation.ts';
import {movementBudget} from '../domain/movement.ts';

type Method = typeof specs.siege.fields.method[number];
type Opening = {campaignId:string|null;cityId:string;factionId:string;defenderId:string;method:'persuade'|'insider'};
type Front = {campaignId:string|null;unitId:string;cityId:string;factionId:string;defenderId:string;method:Method;
  encirclement:number;started:number;weeks:number;tunnelWeeks:number;initialEffect:string|null};
type Siege = {cityId:string;defenderId:string;encirclement:number;siegeWeeks:number;active:boolean;canForceSurrender:boolean};
type Campaign = {campaignId:string;seatId:string;theaterId:string;monthIndex:number;source:string;
  writeback:'full'|'story'|'mirror';ended:boolean;outcome:Opening|null;siege:Siege|null};
type Transit = {unitId:string;factionId:string;targetUnitId:string|null;toCityId:string;nodeId:string;
  edgeId:string|null;edgeLeft:number;etaWeekIndex:number|null;departure:number;policy:string;
  supplyCityId:string|null;contact:string|null};
type Intercept = {unitId:string;targetUnitId:string};
interface WarState {
  lastStep:Partial<Record<Context['phase'],number>>;
  transits:Transit[];intercepts:Intercept[];fronts:Front[];sieges:Siege[];openings:Opening[];campaigns:Campaign[];
}
export function onCampaign(state:unknown,seatId:string):boolean {
  return !!(state as WarState|undefined)?.campaigns.some(c=>!c.ended&&c.seatId===seatId);
}
export function marching(state:unknown):string[] {
  return ((state as WarState|undefined)?.transits??[]).map(t=>t.unitId).sort(compare);
}
// External actions cannot reuse a marching, intercepting or besieging unit.
// The war reducer still receives only competing locks so it can run/lift its own siege.
export function warCommitments(state:unknown):string[]{
  const s=state as WarState|undefined;
  if(!s)return [];
  return [...new Set([...marching(s),...(s.fronts??[]).map(f=>f.unitId),...(s.intercepts??[]).map(i=>i.unitId)])].sort(compare);
}
const notice=(kind:string,data:unknown,ledger:Notice['ledger']='material'):Notice=>({kind,data,ledger});
const byUnit=(a:{unitId:string},b:{unitId:string})=>compare(a.unitId,b.unitId);
const control=(w:Frame,id:string)=>w.controls.find(x=>x.cityId===id)?.militaryControlId;
const unit=(w:Frame,id:string)=>w.units.find(x=>x.id===id);
const roster=(w:Frame,id:string)=>w.rosters.find(x=>x.unitId===id);
const ready=(u:Unit|undefined):u is Unit=>!!u&&u.troopCount>0&&u.morale>0;
const surrounding=(m:Method)=>['blockade','persuade','insider','feint'].includes(m);
function hostile(ctx:Context,a:string,b:string){
  return !!a&&!!b&&a!==b&&!ctx.states.attackBlocked?.(a,b,ctx.weekIndex);
}
function commands(w:Frame,actor:Seat,u:Unit){
  const city=w.cities.find(c=>c.id===u.cityId);
  return !!city&&militaryOrder(actor,u,city,control(w,u.cityId));
}
function canReach(w:Frame,u:Unit,cityId:string){
  const border=borderOf(w,u.cityId,cityId);
  return !!border&&border.distance!==2&&control(w,u.cityId)===u.ownerId;
}
function compatible(w:Frame,u:Unit,target:Unit){
  const src=roster(w,u.id),dst=roster(w,target.id);
  if(!src||!dst||u.id===target.id||u.ownerId!==target.ownerId)return false;
  const types=activeTroopTypes(src);
  return types.length===1&&hasActiveTroopType(dst,types[0]!);
}

// ROUTE-001: two access ranks. Prefer an entirely domestic route on equal cost.
// A partially paid edge is measured from the last reached node, never from its far end.
function route(ctx:Context,t:Transit){
  const w=ctx.world,own=new Set<string>(),allowed=new Set<string>();
  for(const c of w.controls){
    const holder=c.militaryControlId;
    if(holder===t.factionId)own.add(c.cityId);
    if(holder&&(holder===t.factionId||ctx.states.canPass?.(t.factionId,holder,ctx.weekIndex)))allowed.add(c.cityId);
  }
  if(!own.has(t.toCityId)||!allowed.has(t.nodeId))return null;
  const roads=w.roads.filter(r=>r.open&&allowed.has(r.from)&&allowed.has(r.to))
    .map(r=>r.id===t.edgeId?{...r,cost:t.edgeLeft}:r);
  const domestic=roads.filter(r=>own.has(r.from)&&own.has(r.to));
  const best=findRoute(roads,t.nodeId,t.toCityId),local=findRoute(domestic,t.nodeId,t.toCityId);
  if(!best)return null;
  const chosen=local?.cost===best.cost?local:best;
  const next=chosen.path[1];
  const edge=roads.filter(r=>(r.from===t.nodeId&&r.to===next)||(r.to===t.nodeId&&r.from===next))
    .sort((a,b)=>a.cost-b.cost||compare(a.id,b.id))[0];
  return {cost:chosen.cost,next,edge};
}
function campaignOrder(s:WarState,ctx:Context,actor:Seat,o:Action,events:Notice[]){
  const a=o.args,id=String(a.campaignId),old=s.campaigns.find(x=>x.campaignId===id);
  if(o.action==='endCampaign'){
    if(!old||old.ended||old.seatId!==actor.id)return 'outOfScope';
    old.ended=true;s.fronts=s.fronts.filter(f=>f.campaignId!==id);events.push(notice('campaignEnded',{campaignId:id},'authority'));return;
  }
  const theater=String(a.theaterId),monthIndex=Math.floor(ctx.weekIndex/4);
  if(!ctx.world.cities.some(c=>c.id===theater)||actor.role&&actor.role!=='ruler' ||
    !ctx.world.controls.some(c=>c.militaryControlId===actor.factionId&&
      (c.cityId===theater||borderOf(ctx.world,c.cityId,theater))))return 'outOfScope';
  if(old||!specs.bindCampaign.fields.source.some(x=>x===a.source)||
    !specs.bindCampaign.fields.writeback.some(x=>x===a.writeback)||
    Object.keys(a).some(k=>!Object.hasOwn(specs.bindCampaign.fields,k)))return 'invalidOverride';
  if(a.source==='mainline'&&s.campaigns.some(x=>x.source==='mainline'&&x.theaterId===theater&&x.monthIndex===monthIndex))return 'campaignLimit';
  if(s.campaigns.some(x=>!x.ended&&x.seatId===actor.id))return 'seatSuspended';
  const binding:Campaign={campaignId:id,seatId:actor.id,theaterId:theater,source:String(a.source),monthIndex,
    writeback:a.writeback as Campaign['writeback'],ended:false,outcome:null,siege:null};
  s.campaigns.push(binding);
  events.push(notice('campaignBound',{...binding,suspendedSeats:[actor.id]},'authority'));
}
function siegeRules(ctx:Context){
  const config=ctx.states.siege;
  if(!config)throw Error('MISSING_HOOK:W0.siege');
  const {methods,tunnelWeeks}=config;
  if(!Array.isArray(methods)||!methods.length||methods.some(m=>!specs.siege.fields.method.includes(m))||
    new Set(methods).size!==methods.length||!Array.isArray(tunnelWeeks)||!tunnelWeeks.length||
    tunnelWeeks.some(n=>!Number.isSafeInteger(n)||n<2||n>4)||new Set(tunnelWeeks).size!==tunnelWeeks.length)
    throw Error('INVALID_SIEGE');
  return config;
}
function siegeOrder(s:WarState,ctx:Context,u:Unit,o:Action,scope:Campaign|undefined){
  const a=o.args,method=a.method as Method,cityId=String(a.cityId),w=ctx.world,defenderId=control(w,cityId);
  if(!specs.siege.fields.method.includes(method))return 'unknownMethod';
  const {methods,tunnelWeeks}=siegeRules(ctx);
  if(!methods.includes(method))return 'methodDisabled';
  if(!defenderId||!hostile(ctx,u.ownerId,defenderId)||!canReach(w,u,cityId))return 'outOfScope';
  const old=s.fronts.find(f=>f.unitId===u.id);
  if(scope?.outcome)return 'campaignEnded';
  if(old&&(old.campaignId!==(scope?.campaignId??null)||old.started===ctx.weekIndex))return 'unitLocked';
  const ring=surrounding(method);
  if(ring&&a.encirclement===undefined)return 'missingEncirclement';
  const encirclement=Number(a.encirclement??0);
  if(!Number.isSafeInteger(encirclement)||encirclement<0||encirclement>100)return 'missingEncirclement';
  if(ring&&encirclement<60&&!a.experimentalBands)return 'undefinedSiegeBand';
  if(!ring&&a.encirclement!==undefined)return 'invalidOverride';
  if(method==='tunnel'){
    if(typeof a.tunnelWeeks!=='number')return 'missingSiegeConfig';
    if(!tunnelWeeks.includes(a.tunnelWeeks))return 'tunnelWeeksDisabled';
  }else if(a.tunnelWeeks!==undefined)return 'missingSiegeConfig';
  const effect=method==='fire'?'igniteStores':method==='flood'?'breachLevee':undefined;
  if(a.initialEffect!==effect)return 'missingSiegeConfig';
  if(!ring&&w.cities.find(c=>c.id===cityId)?.cityDefense===undefined)return 'missingSiegeConfig';
  if(!ring&&!roster(w,u.id))return 'armyNotReady';
  if(!ring&&scope&&scope.writeback!=='full')return 'invalidOverride';
  if(old)s.fronts.splice(s.fronts.indexOf(old),1);
  s.fronts.push({campaignId:scope?.campaignId??null,unitId:u.id,factionId:u.ownerId,cityId,defenderId,method,encirclement,started:ctx.weekIndex,
    weeks:0,tunnelWeeks:Number(a.tunnelWeeks??0),initialEffect:effect??null});
}
function issue(s:WarState,ctx:Context,o:Action,events:Notice[]):string|undefined {
  const {actor,world:w,weekIndex}=ctx,a=o.args;
  if(ctx.phase!=='W0'||!actor||actor.id!==o.seatId||o.weekIndex!==weekIndex||o.domain!=='war')return 'outOfScope';
  if(o.action==='bindCampaign'||o.action==='endCampaign')return campaignOrder(s,ctx,actor,o,events);
  const scope=s.campaigns.find(x=>!x.ended&&x.seatId===actor.id);
  if(scope&&scope.theaterId!==a.cityId&&o.action!=='liftSiege')return 'outOfScope';
  if(scope&&o.action==='openGate')return 'outOfScope';
  if(o.action==='openGate'){
    const city=w.cities.find(c=>c.id===a.cityId),factionId=String(a.factionId);
    // The military ruler may surrender a captured gate without receiving tax or appointment rights.
    if(!city||control(w,city.id)!==actor.factionId||!(actor.role==='ruler'||authorized(actor,city,'attack'))||
      !hostile(ctx,factionId,actor.factionId)||!specs.openGate.fields.method.some(m=>m===a.method))return 'outOfScope';
    if(!siegeRules(ctx).methods.some(m=>m===a.method))return 'methodDisabled';
    const campaignId=a.campaignId===undefined?null:String(a.campaignId);
    if(campaignId!==null&&!s.campaigns.some(c=>c.campaignId===campaignId&&!c.ended&&c.theaterId===city.id&&
      w.seats.some(p=>p.id===c.seatId&&p.factionId===factionId)))return 'outOfScope';
    s.openings.push({campaignId,cityId:city.id,factionId,defenderId:actor.factionId,method:a.method as Opening['method']});return;
  }
  const u=unit(w,String(a.unitId));
  if(!ready(u)||!commands(w,actor,u))return 'outOfScope';
  if(ctx.lockedIds.includes(u.id)||s.transits.some(t=>t.unitId===u.id)||s.intercepts.some(i=>i.unitId===u.id))return 'unitLocked';
  if(o.action==='liftSiege'){
    if(!s.fronts.some(f=>f.unitId===u.id&&f.campaignId===(scope?.campaignId??null)))return 'missingSiege';
    s.fronts=s.fronts.filter(f=>f.unitId!==u.id);return;
  }
  if(o.action==='siege')return siegeOrder(s,ctx,u,o,scope);
  if(s.fronts.some(f=>f.unitId===u.id))return 'unitLocked';
  const target=unit(w,String(a.targetUnitId));
  if(o.action==='intercept'){
    if(!ready(target)||!hostile(ctx,u.ownerId,target.ownerId)||!roster(w,u.id)||!roster(w,target.id)||
      !w.controls.some(c=>c.militaryControlId===target.ownerId&&canReach(w,u,c.cityId)))return 'outOfScope';
    if(ctx.lockedIds.includes(target.id)&&!s.transits.some(t=>t.unitId===target.id))return 'unitLocked';
    s.intercepts.push({unitId:u.id,targetUnitId:target.id});return;
  }
  if(o.action!=='march'&&o.action!=='reinforce')return 'unknownOrder';
  const aid=o.action==='reinforce';
  if(aid&&(!ready(target)||!compatible(w,u,target)||s.transits.some(t=>t.unitId===target.id)))return 'invalidReinforcement';
  const toCityId=aid?target!.cityId:String(a.toCityId);
  if(!aid&&u.cityId===toCityId)return 'invalidDestination';
  if(a.policy==='breakthrough')return 'missingEncounterRule';
  const t:Transit={unitId:u.id,nodeId:u.cityId,toCityId,factionId:u.ownerId,departure:weekIndex,policy:String(a.policy??'engage'),
    edgeLeft:0,edgeId:null,etaWeekIndex:null,targetUnitId:aid?target!.id:null,supplyCityId:u.cityId,contact:null};
  const path=route(ctx,t);
  if(!path)return 'routeLost';
  t.etaWeekIndex=weekIndex+Math.ceil(path.cost/speed(w,u.id));
  s.transits.push(t);s.transits.sort(byUnit);
  events.push(notice('marchOrdered',{...t},'authority'));
}

function speed(w:Frame,id:string){
  const r=roster(w,id);
  // Legacy units without a formation use the strategic one-cost/week lane.
  return r?movementBudget(components(r)).points:1;
}
function move(s:WarState,ctx:Context,t:Transit,u:Unit,events:Notice[]){
  const w=ctx.world,points=speed(w,u.id);
  let remaining=ctx.weekIndex===t.departure?0:points;
  const pickets=s.intercepts.filter(i=>i.targetUnitId===u.id&&!ctx.lockedIds.includes(i.unitId)).sort(byUnit);
  const passed=new Set<string>();
  t.contact=null;
  for(;;){
    // Check each actual approach, including intermediate nodes. A picket cannot
    // lock the force at its destination before it has crossed intervening roads.
    for(const i of pickets){
      const enemy=unit(w,i.unitId);
      if(!ready(enemy)||passed.has(i.unitId)||!hostile(ctx,enemy.ownerId,u.ownerId)||!canReach(w,enemy,t.nodeId))continue;
      if(t.policy==='evade'&&w.randomProfile==='zero'&&points-speed(w,i.unitId)>=2){
        passed.add(i.unitId);events.push(notice('contactEvaded',{unitId:u.id,interceptorId:i.unitId},'information'));continue;
      }
      t.contact=i.unitId;t.etaWeekIndex=null;
      events.push(notice(t.policy==='evade'?'missingEncounterRule':'contactFound',{unitId:u.id,interceptorId:i.unitId},'information'));
      break;
    }
    if(t.contact)break;
    const path=route(ctx,t);
    if(!path){
      t.etaWeekIndex=null;t.edgeLeft=0;t.edgeId=null;
      events.push(notice('routeLost',{unitId:u.id,nodeId:t.nodeId},'information'));break;
    }
    if(!remaining||!path.edge||!path.next){
      t.etaWeekIndex=ctx.weekIndex+Math.ceil(path.cost/points);break;
    }
    const spent=Math.min(path.edge.cost,remaining);
    remaining-=spent;t.edgeLeft=path.edge.cost-spent;t.edgeId=path.edge.id;
    if(!t.edgeLeft){
      t.nodeId=path.next;t.edgeId=null;
      if(control(w,t.nodeId)===u.ownerId)u.cityId=t.nodeId;
    }
  }
  // cityId selects the one real ECO-005 store. Passage grants no right to allied grain.
  t.supplyCityId=control(w,u.cityId)===u.ownerId?u.cityId:null;
  events.push(notice('transitAdvanced',{...t}));
}
function present(ctx:Context,f:Front){
  const u=unit(ctx.world,f.unitId);
  return ready(u)&&u.ownerId===f.factionId&&canReach(ctx.world,u,f.cityId)&&
    control(ctx.world,f.cityId)===f.defenderId&&hostile(ctx,f.factionId,f.defenderId);
}
// lockedIds merges transit reservations and real combat locks. Only the latter
// suspend a continuing route; never move a participant out of the core's W4.
function combatLocks(ctx:Context){
  return new Set(ctx.states.combatIds);
}
function advance(s:WarState,ctx:Context,events:Notice[]){
  const w=ctx.world,inBattle=combatLocks(ctx);
  s.transits=s.transits.filter(t=>{
    const u=unit(w,t.unitId);
    if(!ready(u)||u.ownerId!==t.factionId)return false;
    if(inBattle.has(u.id)){t.etaWeekIndex=null;t.contact=null;return true;}
    const moved={...u};
    move(s,ctx,t,moved,events);
    if(moved.cityId!==u.cityId)w.units[w.units.indexOf(u)]=moved;
    return true;
  });
  s.fronts=s.fronts.filter(f=>present(ctx,f)).sort(byUnit);
  const cities=new Set([...s.sieges.map(x=>x.cityId),...s.fronts.filter(f=>mainline(s,f)&&surrounding(f.method)).map(f=>f.cityId)]);
  for(const cityId of [...cities].sort(compare)){
    const encirclement=coverage(s,cityId);
    events.push(notice('siegeSet',{cityId,encirclement},'authority'));
  }
}
function transfer(w:Frame,u:Unit,target:Unit){
  const from=roster(w,u.id)!,to=roster(w,target.id)!;
  verifyRoster(u,from);verifyRoster(target,to);
  const moved=from.cohorts.filter(c=>c.status==='active').map(c=>({...c,troopType:c.troopType??from.troopType}));
  const released={...from,cohorts:from.cohorts.filter(c=>c.status!=='active')};
  const received={...to,cohorts:[...to.cohorts,...moved].sort((a,b)=>compare(a.id,b.id))};
  const source={...u,troopCount:0},dest={...target,troopCount:target.troopCount+u.troopCount};
  verifyRoster(source,released);verifyRoster(dest,received);
  w.units[w.units.indexOf(u)]=source;w.units[w.units.indexOf(target)]=dest;
  w.rosters[w.rosters.indexOf(from)]=released;w.rosters[w.rosters.indexOf(to)]=received;
}
function admit(s:WarState,ctx:Context,events:Notice[]){
  // The host includes our own transit reservations in lockedIds. They protect
  // against new orders, not against this W3 admission.
  const locked=combatLocks(ctx);
  for(const id of ctx.lockedIds)if(!s.transits.some(t=>t.unitId===id))locked.add(id);
  requestContacts(s,ctx,events,locked);
  admitArrivals(s,ctx,events,locked);
  s.intercepts=[];
}
// WAR-003 reads the W2 receipt, not the post-payment grain balance.
function supply(s:WarState,ctx:Context,events:Notice[]){
  const locked=combatLocks(ctx);
  for(const e of ctx.events)if(e.kind==='fed'){
    const bill=e.data as {cityId:string;shares:{id:string;paidMilli:number;needMilli:number}[]};
    for(const share of bill.shares){
      const t=s.transits.find(x=>x.unitId===share.id);
      if(t)events.push(notice('supplySettled',{unitId:t.unitId,cityId:bill.cityId,paidMilli:share.paidMilli,
        shortfallMilli:share.needMilli-share.paidMilli,routeLost:t.etaWeekIndex===null&&!t.contact&&!locked.has(t.unitId)}));
    }
  }
}
function requestContacts(s:WarState,ctx:Context,events:Notice[],locked:Set<string>){
  const w=ctx.world;
  function request(attackerUnitId:string,targetUnitId:string){
    const a=unit(w,attackerUnitId),b=unit(w,targetUnitId);
    if(!ready(a)||!ready(b)||!hostile(ctx,a.ownerId,b.ownerId)||!canReach(w,a,b.cityId)||
      !roster(w,a.id)||!roster(w,b.id)||locked.has(a.id)||locked.has(b.id))return false;
    locked.add(a.id);locked.add(b.id);
    const battleId=canonical(['war',ctx.weekIndex,...[a.id,b.id].sort(compare)]);
    events.push(notice('contactRequested',{attackerUnitId,targetUnitId,battleId},'authority'));return true;
  }
  for(const t of s.transits)if(t.contact&&t.policy==='engage'&&unit(w,t.unitId)?.cityId===t.nodeId)request(t.contact,t.unitId);
  for(const f of s.fronts)if(mainline(s,f)&&!surrounding(f.method)&&f.weeks+1>=f.tunnelWeeks&&present(ctx,f)){
    const defender=w.units.filter(u=>u.cityId===f.cityId&&u.ownerId===f.defenderId&&ready(u)&&!locked.has(u.id))
      .sort((a,b)=>compare(a.id,b.id))[0];
    if(defender)request(f.unitId,defender.id);
  }
}
function admitArrivals(s:WarState,ctx:Context,events:Notice[],locked:Set<string>){
  const w=ctx.world;
  s.transits=s.transits.filter(t=>{
    const u=unit(w,t.unitId);
    if(!ready(u))return false;
    if(t.contact||locked.has(u.id)||t.nodeId!==t.toCityId||u.cityId!==t.toCityId||control(w,u.cityId)!==u.ownerId){
      if(t.targetUnitId)events.push(notice('reinforcementDelayed',{unitId:u.id,etaWeekIndex:t.etaWeekIndex},'information'));
      return true;
    }
    if(t.targetUnitId){
      const target=unit(w,t.targetUnitId);
      if(!ready(target)||target.cityId!==u.cityId||!compatible(w,u,target)||s.transits.some(x=>x.unitId===target.id)){
        events.push(notice('reinforcementCancelled',{unitId:u.id},'information'));return false;
      }
      if(ctx.hungryIds.includes(u.id)||ctx.hungryIds.includes(target.id)){
        events.push(notice('reinforcementDelayed',{unitId:u.id,etaWeekIndex:ctx.weekIndex+1},'information'));return true;
      }
      transfer(w,u,target);
    }
    events.push(notice('forceAdmitted',{unitId:u.id,targetUnitId:t.targetUnitId,cityId:u.cityId,weekIndex:ctx.weekIndex}));
    return false;
  });
}
function prepare(s:WarState,ctx:Context,events:Notice[]){
  for(const f of s.fronts){
    if(!present(ctx,f))continue;
    if(!mainline(s,f))continue;
    if(surrounding(f.method)){
      events.push(notice('siegeRequested',{cityId:f.cityId,method:f.method}));continue;
    }
    f.weeks++;
    const kind=f.weeks<f.tunnelWeeks?'tunnelAdvanced':'assaultPrepared';
    events.push(notice(kind,{cityId:f.cityId,unitId:f.unitId,method:f.method,weeks:f.weeks,
      initialEffect:f.method==='tunnel'&&kind==='assaultPrepared'?'breach':f.initialEffect}));
  }
  s.fronts=s.fronts.filter(f=>surrounding(f.method)||f.weeks<f.tunnelWeeks);
}
function mainline(s:WarState,f:Front){
  return f.campaignId===null||s.campaigns.some(c=>c.campaignId===f.campaignId&&c.writeback==='full');
}
function coverage(s:WarState,cityId:string,scope?:Campaign){
  // Each report describes the entire ring, never additive per method or army.
  return s.fronts.reduce((n,f)=>f.cityId===cityId&&surrounding(f.method)&&
    (scope?scope.campaignId===f.campaignId:mainline(s,f))?Math.max(n,f.encirclement):n,0);
}
function resolve(s:WarState,ctx:Context,events:Notice[],cityId:string,scope?:Campaign):Siege|null {
  const encirclement=coverage(s,cityId,scope),active=encirclement>=60,defenderId=control(ctx.world,cityId)!;
  const previous=scope?scope.siege:s.sieges.find(x=>x.cityId===cityId);
  const old=previous?.defenderId===defenderId?previous:null;
  if(encirclement<40||!active&&!old)return null;
  const hungry=ctx.world.units.some(u=>u.cityId===cityId&&u.ownerId===defenderId&&ctx.hungryIds.includes(u.id));
  const row={cityId,defenderId,encirclement,active,siegeWeeks:(old?.siegeWeeks??0)+Number(active),canForceSurrender:encirclement>=80&&hungry};
  const valid=s.openings.filter(o=>active&&o.cityId===cityId&&o.defenderId===defenderId&&s.fronts.some(f=>
    f.cityId===cityId&&f.factionId===o.factionId&&f.method===o.method&&f.encirclement>=60&&f.campaignId===o.campaignId&&
    (scope?scope.campaignId===f.campaignId:mainline(s,f))));
  const factions=new Set(valid.map(o=>o.factionId));
  if(factions.size!==1){
    if(!scope){
      if(factions.size>1)events.push(notice('cityContested',{cityId},'authority'));
      events.push(notice('siegeProgressed',{...row}));
    }
    return row;
  }
  const winner=valid.find(o=>o.method==='insider')??valid[0]!;
  const binding=s.campaigns.find(c=>c.campaignId===winner.campaignId);
  if(binding)binding.outcome=winner;
  if(!scope){
    events.push(notice('gateOpened',{...winner},'authority'));
    events.push(notice('occupationProposed',{cityId,factionId:winner.factionId,priority:winner.method==='insider'?2:1},'authority'));
  }else if(scope.writeback==='story')events.push(notice('campaignStory',{...winner},'information'));
  s.fronts=s.fronts.filter(f=>f.cityId!==cityId||!(scope?scope.campaignId===f.campaignId:mainline(s,f)));
  return null;
}
function progress(s:WarState,ctx:Context,events:Notice[]){
  s.fronts=s.fronts.filter(f=>present(ctx,f));
  for(const c of s.campaigns)if(!c.ended&&c.writeback!=='full')c.siege=resolve(s,ctx,events,c.theaterId,c);
  const cities=new Set(s.fronts.filter(f=>mainline(s,f)).map(f=>f.cityId));
  s.sieges=[...cities].sort(compare).flatMap(id=>resolve(s,ctx,events,id)??[]);
  s.openings=[];
}
export const war:Domain<WarState>={
  id:'war',specs,phases:['W1','W2','W3','W4','W5'],
  init:()=>({lastStep:{},transits:[],intercepts:[],fronts:[],sieges:[],openings:[],campaigns:[]}),
  apply(state,ctx,order):Result<WarState>{
    const events:Notice[]=[];
    if(order){
      const reject=issue(state,ctx,order,events);
      if(reject)return {state,events:[],reject};
    }else if(state.lastStep[ctx.phase]!==ctx.weekIndex){
      switch(ctx.phase){
        case 'W1': advance(state,ctx,events);break;
        case 'W2': supply(state,ctx,events);break;
        case 'W3': admit(state,ctx,events);break;
        case 'W4': prepare(state,ctx,events);break;
        case 'W5': progress(state,ctx,events);break;
        default:return {state,events};
      }
      state.lastStep[ctx.phase]=ctx.weekIndex;
    }
    return {state,events};
  },
  view(s,seat,w){
    const visible=(id:string)=>{const u=unit(w,id);return !!u&&commands(w,seat,u);};
    const fronts=s.fronts.filter(f=>visible(f.unitId));
    return {transits:s.transits.filter(t=>visible(t.unitId)),fronts,
      sieges:s.sieges.filter(x=>fronts.some(f=>f.cityId===x.cityId)||x.defenderId===seat.factionId&&
        (!seat.cityId||seat.role==='ruler'||seat.cityId===x.cityId)),campaigns:s.campaigns.filter(c=>c.seatId===seat.id)};
  },
};
