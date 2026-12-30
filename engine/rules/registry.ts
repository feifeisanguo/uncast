import type {Action,Context,Domain,Frame,Notice,Result} from '../../protocol/domain.ts';
import type {Cohort,Ration,Roster,TroopType,Unit} from '../../protocol/model.ts';
import {specs} from '../../protocol/domains/registry.ts';
import {canonical,compare} from '../core/canonical.ts';
import {attrition,feed,findRoute,type HungerLoss} from './domain.ts';
import {authorized} from './muster.ts';
import {activeTroopTypes,allocateBattleHits,applyAttritionToRoster,troopTypeOf,verifyRoster} from './roster.ts';

// The line follows the batch (including wounds and recovery), not the receiving formation.
// Neither residents nor deserters are additional people: the city and Unit already count them.
type Batch=Cohort & {troopType:TroopType;rationLineId:string};
type Entry={cityId:string;unitId:string;weekIndex:number;batch:Batch};
type Resident=Entry & {morale:number;ordinal:number};
type Transfer={targetUnitId:string;amount:number;type:TroopType;key:string};
type SplitPlan={unit:Unit;roster:Roster;transfers:Transfer[]};
interface RegistryState {
  retired:Resident[];deserters:Entry[];
  week:number;receipts:{key:string;payload:string}[];
  splits:SplitPlan[];incoming:{unitId:string;mass:string}[];outgoing:string[];
}
const byId=(a:Cohort,b:Cohort)=>compare(a.id,b.id);
const active=(c:Cohort)=>c.status==='active';
const count=(rows:readonly Cohort[])=>rows.reduce((n,c)=>n+c.troopCount,0);
const mass=(u:Unit)=>BigInt(u.troopCount)*BigInt(u.morale);
const line=(u:Unit,c:Cohort)=>(c as Partial<Batch>).rationLineId??u.rationLineId;
const batch=(u:Unit,r:Roster,c:Cohort):Batch=>({...c,troopType:troopTypeOf(r,c),rationLineId:line(u,c)});
const opening=(week:number)=>({week,receipts:[],splits:[],incoming:[],outgoing:[]});
const init=():RegistryState=>({retired:[],deserters:[],...opening(-1)});
const read=(state:unknown)=>(state??init()) as RegistryState;
function partition(b:Batch,n:number,key:string):[Batch,Batch|null]{
  if(n===b.troopCount)return [b,null];
  if(!Number.isSafeInteger(n)||n<1||n>b.troopCount)throw Error('INVALID_SPLIT');
  // Prefix rather than JSON-escaping a derived parent recursively.
  const child=(index:number,troopCount:number)=>({...b,id:'@'+canonical(['registry',key,index])+':'+b.id,troopCount});
  return [child(1,n),child(0,b.troopCount-n)];
}
function take(unit:Unit,roster:Roster,type:TroopType,amount:number,key:string){
  const rows=roster.cohorts.filter(c=>active(c)&&troopTypeOf(roster,c)===type);
  if(amount>count(rows))return null;
  const {perBatch}=allocateBattleHits({...roster,cohorts:rows},amount);
  const moved:Batch[]=[],kept:Cohort[]=[];
  for(const c of roster.cohorts.toSorted(byId)){
    const n=perBatch.get(c.id)??0;
    if(!n){kept.push(c);continue;}
    const [part,rest]=partition(batch(unit,roster,c),n,key);
    moved.push(part);if(rest)kept.push(rest);
  }
  return {moved,roster:{...roster,cohorts:kept.sort(byId)}};
}
function station(world:Frame,unit:Unit,roster:Roster){
  verifyRoster(unit,roster);
  world.units[world.units.findIndex(u=>u.id===unit.id)]=unit;
  const index=world.rosters.findIndex(r=>r.unitId===unit.id);
  if(index>=0)world.rosters[index]=roster;
  else world.rosters.push(roster);
}
function reduce(state:RegistryState,ctx:Context,order:Action):Result<RegistryState>{
  const {actor,world,weekIndex}=ctx,{args,action}=order;
  const reject=(reason:string)=>({state,events:[],reject:reason});
  if(ctx.phase!=='W0'||order.weekIndex!==weekIndex||!Object.hasOwn(specs,action))return reject('invalidOrder');
  const unit=world.units.find(u=>u.id===args.unitId),city=world.cities.find(c=>c.id===unit?.cityId);
  const control=world.controls.find(c=>c.cityId===city?.id);
  if(!actor||actor.id!==order.seatId||!unit||unit.ownerId!==actor.factionId||!city||!authorized(actor,city,'recruit')||
    control?.militaryControlId!==unit.ownerId||control.administrationId!==unit.ownerId||control.legalOwnerId!==unit.ownerId)return reject('notAuthorized');
  const s=state.week===weekIndex?state:{...state,...opening(weekIndex)};
  const key=canonical([weekIndex,actor.id,order.intentId]),payload=canonical([action,args]);
  const prior=s.receipts.find(r=>r.key===key);
  if(prior)return prior.payload===payload?{state,events:[]}:reject('idConflict');
  if(ctx.lockedIds.includes(unit.id))return reject('unitLocked');
  const own=new Set(world.controls.filter(c=>c.militaryControlId===unit.ownerId).map(c=>c.cityId));
  if(ctx.besiegedIds.includes(city.id)||!findRoute(world.roads.filter(r=>own.has(r.from)&&own.has(r.to)),city.capitalId,city.id))return reject('siteLocked');
  const roster=world.rosters.find(r=>r.unitId===unit.id);
  if(!roster)return reject('unknownRoster');
  verifyRoster(unit,roster);
  const amount=action==='merge'?unit.troopCount:Number(args.amount);
  if(!Number.isSafeInteger(amount)||amount<1)return reject('invalidSplit');
  const next={...s,receipts:[...s.receipts,{key,payload}]};
  const data={sourceEventId:key,unitId:unit.id,cityId:city.id,count:amount};
  const done=(event:Notice):Result<RegistryState>=>({state:next,events:[event]});
  if(action==='identifyDeserters'){
    if(s.splits.some(p=>p.unit.id===unit.id))return reject('unitLocked');
    if(city.id!==args.cityId||amount>unit.deserted)return reject('unknownDeserters');
    const additions:Batch[]=[],remaining:Entry[]=[];
    let left=amount;
    for(const row of s.deserters){
      if(!left||row.unitId!==unit.id||row.cityId!==city.id||row.weekIndex>=weekIndex){remaining.push(row);continue;}
      const [part,rest]=partition(row.batch,Math.min(left,row.batch.troopCount),key);
      if(rest)remaining.push({...row,batch:rest});
      additions.push({...part,status:'routed',exitMorale:0});left-=part.troopCount;
    }
    // An aggregate legacy counter alone cannot prove a source, training or battle history.
    if(left)return reject('unknownDeserters');
    next.deserters=remaining;
    station(world,{...unit,deserted:unit.deserted-amount,routed:unit.routed+amount},
      {...roster,cohorts:[...roster.cohorts,...additions].sort(byId)});
    return done({kind:'serviceMoved',ledger:'material',data:{...data,from:'deserted',to:'routed'}});
  }
  if(amount>unit.troopCount||unit.morale<1)return reject('invalidSplit');
  // No same-window forwarding of arrivals. Merges use the unrounded opening masses.
  if(s.incoming.some(t=>t.unitId===unit.id))return reject('unitLocked');
  const type=(args.troopType??roster.troopType) as TroopType;
  const split=s.splits.find(p=>p.unit.id===unit.id);
  if(split&&action!=='split')return reject('unitLocked');
  next.outgoing=[...s.outgoing,unit.id];
  if(action==='retire'){
    const result=take(unit,roster,type,amount,key);
    if(!result)return reject('invalidSplit');
    if(city.populationPersons===undefined||!Number.isSafeInteger(city.populationPersons+amount))return reject('siteLocked');
    const ordinal=s.receipts.length;
    next.retired=[...s.retired,...result.moved.map(batch=>({unitId:unit.id,cityId:city.id,weekIndex,ordinal,morale:unit.morale,batch}))];
    station(world,{...unit,troopCount:unit.troopCount-amount,morale:unit.troopCount===amount?0:unit.morale},result.roster);
    world.cities[world.cities.indexOf(city)]={...city,populationPersons:city.populationPersons+amount};
    return done({kind:'serviceMoved',ledger:'material',data:{...data,from:'active',to:'resident',persons:amount}});
  }
  const target=world.units.find(u=>u.id===args.targetUnitId);
  if(!target||target.id===unit.id||target.ownerId!==unit.ownerId||target.cityId!==city.id)return reject('invalidSplit');
  if(ctx.lockedIds.includes(target.id)||s.outgoing.includes(target.id))return reject('unitLocked');
  const site=city.trainingSite;
  if(!site||site.ownerId!==unit.ownerId||!site.technology||!site.region||site.level<1||site.damaged)return reject('siteLocked');
  const targetRoster=world.rosters.find(r=>r.unitId===target.id);
  if(!targetRoster&&(target.troopCount||target.routed))return reject('unknownRoster');
  if(targetRoster)verifyRoster(target,targetRoster);
  if(action==='split'){
    if(target.troopCount||amount===unit.troopCount||s.outgoing.includes(unit.id)&&!split)return reject('invalidSplit');
    // Repartition from the immutable source for multiple destinations, never by arrival order.
    const transfers=[...split?.transfers??[],{targetUnitId:target.id,amount,type,key}].sort((a,b)=>compare(a.targetUnitId,b.targetUnitId));
    const plan={unit:split?.unit??unit,roster:split?.roster??roster,transfers};
    let source=plan.roster;
    const destinations:{unit:Unit;roster:Roster}[]=[];
    for(const t of transfers){
      const dest=world.units.find(u=>u.id===t.targetUnitId)!;
      if(ctx.lockedIds.includes(dest.id)||dest.cityId!==city.id||dest.ownerId!==unit.ownerId)return reject('unitLocked');
      const old=world.rosters.find(r=>r.unitId===dest.id);
      const result=take(unit,source,t.type,t.amount,t.key);
      if(!result)return reject('invalidSplit');
      source=result.roster;
      const cohorts=[...old?.cohorts.filter(c=>!active(c)).map(c=>batch(dest,old,c))??[],...result.moved].sort(byId);
      destinations.push({unit:{...dest,troopCount:t.amount,morale:unit.morale,rationLineId:result.moved[0]!.rationLineId},
        roster:{unitId:dest.id,troopType:t.type,dead:old?.dead??0,cohorts}});
    }
    next.splits=[...s.splits.filter(p=>p!==split),plan];
    next.incoming=[...s.incoming,{unitId:target.id,mass:String(BigInt(amount)*BigInt(unit.morale))}];
    station(world,{...unit,troopCount:unit.troopCount-amount},source);
    for(const d of destinations)station(world,d.unit,d.roster);
  }else{
    if(!targetRoster||!target.troopCount||!target.morale||!Number.isSafeInteger(target.troopCount+amount))return reject('invalidSplit');
    if(s.splits.some(p=>p.transfers.some(t=>t.targetUnitId===target.id)))return reject('unitLocked');
    if(new Set([...activeTroopTypes(roster),...activeTroopTypes(targetRoster)]).size>2)return reject('tooManyTroopTypes');
    const previous=s.incoming.find(row=>row.unitId===target.id);
    const total=(previous?BigInt(previous.mass):mass(target))+mass(unit),troopCount=target.troopCount+amount;
    next.incoming=[...s.incoming.filter(row=>row!==previous),{unitId:target.id,mass:String(total)}];
    const cohorts=[...targetRoster.cohorts,...roster.cohorts.filter(active).map(c=>batch(unit,roster,c))].sort(byId);
    station(world,{...unit,troopCount:0,morale:0},{...roster,cohorts:roster.cohorts.filter(c=>!active(c))});
    station(world,{...target,troopCount,morale:Number(total/BigInt(troopCount))},{...targetRoster,cohorts});
  }
  return done({kind:'rosterReformed',ledger:'material',data:{...data,action,targetUnitId:target.id}});
}

// One selection algorithm for both W0's aggregate mass and the actual batch transfer.
function selectVeterans(s:RegistryState,u:Unit,r:Roster,amount:number,week:number){
  verifyRoster(u,r);
  if(!Number.isSafeInteger(amount)||amount<0)throw Error('INVALID_MUSTER');
  const eligible=s.retired.filter(row=>row.cityId===u.cityId&&row.batch.troopType===r.troopType&&row.weekIndex<week)
    .sort((a,b)=>a.weekIndex-b.weekIndex||a.ordinal-b.ordinal||byId(a.batch,b.batch));
  const selected=new Map<Resident,number>();
  let fresh=amount,added=0n;
  for(const row of eligible){
    if(!fresh)break;
    const n=Math.min(fresh,row.batch.troopCount);
    selected.set(row,n);fresh-=n;added+=BigInt(n)*BigInt(row.morale);
  }
  return {selected,fresh,added:added+50n*BigInt(fresh)};
}
// A migration has no named veterans. Move ordinary residents first, then the oldest
// registered batches that cannot fit in the source city. Preserve their original service.
export function relocateVeterans(state:unknown,from:string,to:string,left:number,flowId:string):unknown{
  const s=read(state),locals=s.retired.filter(r=>r.cityId===from).sort((a,b)=>a.weekIndex-b.weekIndex||a.ordinal-b.ordinal||byId(a.batch,b.batch));
  let n=count(locals.map(r=>r.batch))-left;
  if(n<=0)return state;
  const retired=s.retired.filter(r=>r.cityId!==from);
  for(const row of locals){
    if(n===0){retired.push(row);continue;}
    const amount=Math.min(n,row.batch.troopCount);
    const [moved,stay]=partition(row.batch,amount,canonical(['migration',flowId]));
    retired.push({...row,cityId:to,batch:moved});if(stay)retired.push({...row,batch:stay});n-=amount;
  }
  return {...s,retired};
}
export function veteranMass(state:unknown,unitBefore:Unit,rosterBefore:Roster,amount:number,weekIndex:number):bigint{
  return selectVeterans(read(state),unitBefore,rosterBefore,amount,weekIndex).added;
}
export function recallVeterans(state:unknown,unitBefore:Unit,rosterBefore:Roster,unitAfter:Unit,rosterAfter:Roster,weekIndex:number):
  {state:unknown;unit:Unit;roster:Roster}{
  const s=read(state),amount=unitAfter.troopCount-unitBefore.troopCount;
  const issued=rosterAfter.cohorts.filter(c=>!rosterBefore.cohorts.some(b=>b.id===c.id));
  const recruit=issued[0];
  if(unitBefore.id!==unitAfter.id||unitBefore.cityId!==unitAfter.cityId||unitBefore.ownerId!==unitAfter.ownerId||
    rosterAfter.troopType!==rosterBefore.troopType||issued.length!==1||!recruit||!active(recruit)||
    recruit.troopCount!==amount||troopTypeOf(rosterAfter,recruit)!==rosterBefore.troopType)throw Error('INVALID_MUSTER');
  verifyRoster(unitAfter,rosterAfter);
  const {fresh,added,selected}=selectVeterans(s,unitBefore,rosterBefore,amount,weekIndex);
  if(!selected.size)return {state,unit:unitAfter,roster:rosterAfter};
  const retired:Resident[]=[],cohorts=[...rosterBefore.cohorts];
  for(const row of s.retired){
    const n=selected.get(row);
    if(!n){retired.push(row);continue;}
    const [part,rest]=partition(row.batch,n,recruit.id);
    cohorts.push(part);
    if(rest)retired.push({...row,batch:rest});
  }
  if(fresh)cohorts.push({...recruit,troopCount:fresh});
  const unit={...unitAfter,morale:Number((mass(unitBefore)+added)/BigInt(unitAfter.troopCount))};
  const roster={...rosterAfter,cohorts:cohorts.sort(byId)};
  verifyRoster(unit,roster);
  return {state:{...s,retired},unit,roster};
}

// W5 maps the already debited headcount back to source batches. Routing changes status,
// not identity; never infer desertion from the total drop in active strength.
export function recordDesertions(state:unknown,before:Unit,after:Unit,rosterBefore:Roster,rosterAfter:Roster,weekIndex:number):unknown{
  const s=read(state),loss=after.deserted-before.deserted;
  if(!loss)return state;
  verifyRoster(before,rosterBefore);verifyRoster(after,rosterAfter);
  const prior=s.deserters.filter(row=>row.unitId===before.id&&row.weekIndex===weekIndex);
  const rows:Entry[]=[];
  for(const c of rosterBefore.cohorts.filter(active).sort(byId)){
    const survivor=rosterAfter.cohorts.find(row=>row.id===c.id);
    const n=c.troopCount-(survivor?.troopCount??0);
    if(!n)continue;
    const source=batch(before,rosterBefore,c);
    const id=survivor?'@'+canonical(['deserted',weekIndex,before.id])+':'+c.id:c.id;
    rows.push({cityId:before.cityId,unitId:before.id,weekIndex,batch:{...source,id,troopCount:n}});
  }
  if(before.id!==after.id||count(rows.map(r=>r.batch))!==loss||rows.some(r=>r.batch.troopCount<=0))throw Error('DESERTION_MISMATCH');
  if(prior.length){
    if(canonical(prior)!==canonical(rows))throw Error('DESERTION_CONFLICT');
    return state;
  }
  return {...s,deserters:[...s.deserters,...rows]};
}

type LineBill=Ration & {hungryLines:string[]};
// Feed one row per (original line, unit), preserving unitId for largest-remainder ties.
export function registryFeed(recipients:readonly Unit[],rosters:readonly Roster[],stock:number,grainPerThousand:number):LineBill{
  const rows=recipients.flatMap(u=>{
    const roster=rosters.find(r=>r.unitId===u.id);
    if(!roster){
      // Care recipients use the kernel's synthetic [episodeId, cohortId] receipt key.
      if(!u.id.startsWith('@care:'))return [u];
      const [,id]=JSON.parse(u.id.slice(6)) as [string,string];
      const source=rosters.flatMap(r=>r.cohorts).find(c=>c.id===id);
      return source?[{...u,rationLineId:line(u,source)}]:[u];
    }
    verifyRoster(u,roster);
    const lines=new Map<string,number>();
    for(const c of roster.cohorts.filter(active))lines.set(line(u,c),(lines.get(line(u,c))??0)+c.troopCount);
    return [...lines].map(([rationLineId,troopCount])=>({...u,rationLineId,troopCount}));
  }).filter(u=>u.troopCount>0).sort((a,b)=>compare(a.rationLineId,b.rationLineId)||compare(a.id,b.id));
  const bill=feed(rows,stock,grainPerThousand),hungryLines=new Set<string>();
  const shares=new Map<string,Ration['shares'][number]>();
  bill.shares.forEach((share,i)=>{
    const row=rows[i]!;
    if(row.id!==share.id)throw Error('RATION_LINE_ORDER');
    if(share.hungry)hungryLines.add(row.rationLineId);
    const old=shares.get(share.id);
    if(!old)shares.set(share.id,{...share});
    else{old.hungry||=share.hungry;old.needMilli+=share.needMilli;old.paidMilli+=share.paidMilli;}
  });
  return {...bill,shares:[...shares.values()],hungryLines:[...hungryLines]};
}
export function registryAttrition(state:unknown,units:readonly Unit[],rosters:readonly Roster[],bill:Ration,
  besieged:boolean,desertionPermille:number,hungerLoss:HungerLoss,weekIndex:number){
  const hungry=new Set(bill.shares.filter(x=>x.hungry).map(x=>x.id));
  const lines=new Set((bill as Partial<LineBill>).hungryLines);
  const eligible=(u:Unit,c:Cohort)=>active(c)&&hungry.has(u.id)&&(!lines.size||lines.has(line(u,c)));
  const exposed=units.map(u=>{
    const roster=rosters.find(r=>r.unitId===u.id);
    if(!roster||!hungry.has(u.id))return u;
    return {...u,troopCount:count(roster.cohorts.filter(c=>eligible(u,c)))};
  });
  const losses=attrition(exposed,bill,besieged,desertionPermille,0);
  const next=[...rosters];
  const updated=attrition(units,bill,false,desertionPermille,hungerLoss).map(result=>{
    const before=units.find(u=>u.id===result.id)!;
    const lost=losses.find(u=>u.id===result.id)!.deserted-before.deserted;
    const after={...result,deserted:before.deserted+lost,troopCount:result.morale?result.troopCount-lost:0,
      routed:result.routed-(result.morale?0:lost)};
    const index=next.findIndex(r=>r.unitId===before.id),original=next[index];
    if(!original)return after;
    let roster=original;
    if(lost){
      const atRisk=original.cohorts.filter(c=>eligible(before,c));
      const risk={...before,troopCount:count(atRisk),routed:0};
      const kept=applyAttritionToRoster(risk,{...risk,troopCount:risk.troopCount-lost,deserted:after.deserted},{...original,cohorts:atRisk});
      roster={...original,cohorts:[...original.cohorts.filter(c=>!eligible(before,c)),...kept.cohorts].sort(byId)};
    }
    next[index]=applyAttritionToRoster({...before,deserted:after.deserted,troopCount:before.troopCount-lost},after,roster);
    state=recordDesertions(state,before,after,original,next[index]!,weekIndex);
    return after;
  });
  return {state,units:updated,rosters:next};
}

export const registry:Domain<RegistryState>={
  id:'registry',specs,phases:['W0'],init,
  apply:(state,ctx,order)=>{
    if(order)return reduce(state,ctx,order);
    // Discard temporary W0 allocation snapshots, but retain this week's idempotency keys.
    const receipts=state.week===ctx.weekIndex?state.receipts:[];
    return {state:{...state,...opening(ctx.weekIndex),receipts},events:[]};
  },
  view:(state,seat,world)=>world.cities.filter(city=>authorized(seat,city,'recruit')&&world.controls.some(c=>
    c.cityId===city.id&&c.militaryControlId===seat.factionId&&c.administrationId===seat.factionId&&c.legalOwnerId===seat.factionId))
    .map(c=>({cityId:c.id,retired:count(state.retired.filter(r=>r.cityId===c.id).map(r=>r.batch)),
      identified:count(state.deserters.filter(r=>r.cityId===c.id&&world.units.some(u=>u.id===r.unitId&&u.ownerId===seat.factionId)).map(r=>r.batch))})),
};
