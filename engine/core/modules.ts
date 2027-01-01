import type {Action,Context,Domain,Frame,Notice} from '../../protocol/domain.ts';
import type {Intent,Phase,Seat} from '../../protocol/model.ts';
import {signature,signatures} from '../../protocol/actions.ts';
import {canonical,compare} from './canonical.ts';
import {domainFrame,domainNotices,openDraft} from './slices.ts';
import {officeScope} from './visibility.ts';
import {mentorView} from '../rules/mentorship.ts';
import {careerView} from '../rules/career.ts';
import {householdView,householdPeople} from '../rules/household.ts';
import {bondsView} from '../rules/bonds.ts';
import {appointmentView,appointmentRecords} from '../rules/appointments.ts';
import {generalPool,ministerBattle,ministerView} from '../rules/era-ministers.ts';
import {domainInputs} from './queries.ts';
import {economy,reservedGold} from '../rules/economy.ts';
import {intel} from '../rules/intel.ts';
import {life,lifeView,type LifeState,type PathArchive} from '../rules/life.ts';
import {draftPolitics,politics,rank} from '../rules/politics.ts';
import {registry} from '../rules/registry.ts';
import {postLinkedReceipts} from '../ledgers/receipts.ts';
import {tactics} from '../rules/tactics.ts';
import {treaties} from '../rules/treaties.ts';
import {war,warCommitments} from '../rules/war.ts';

// Domain-specific state types are erased only at this table. No dynamically loaded handlers.
const modules:Readonly<Record<string,Domain<unknown>>>={economy,intel,life,politics,registry,tactics,treaties,war} as unknown as Record<string,Domain<unknown>>;
for(const [id,mod] of Object.entries(modules))if(id!==mod.id||canonical(mod.specs)!==canonical(signatures[id]))throw Error('DOMAIN_REGISTRATION:'+id);
export type States=Record<string,unknown>;
export type Net={food:number;gold:number;people:number};
export type HostFrame=Frame & {domains:States};
export function startup(world:Frame,enabled:string[]):States{
  return Object.fromEntries([...enabled].sort(compare).map(id=>[id,modules[id]!.init(domainFrame(world,id,'init'))]));
}
export function sumDomains(states:States):Net{
  const result={food:0,gold:0,people:0};
  for(const [id,state] of Object.entries(states)){
    const extra=modules[id]!.totals?.(state);
    for(const k of ['food','gold','people'] as const){
      const n=extra?.[k]??0;
      if(!Number.isSafeInteger(n)||n<0)throw Error('INVALID_DOMAIN_ACCOUNT:'+id);
      result[k]+=n;
    }
  }
  return result;
}
export function views(world:HostFrame,seat:Seat,gameplay?:GameplayRules,archive?:PathArchive):States{
  return Object.fromEntries(Object.entries(world.domains).map(([id,state])=>{
    const frame=domainFrame(world,id,'view');
    if(id==='life'){
      const life=state as LifeState,view=lifeView(life,seat,frame,archive);
      if(!life.era||!life.mentorship)return [id,structuredClone(view)];
      const scope=officeScope(world,seat);
      const visible={...frame,weekIndex:world.weekIndex,units:world.units.filter(u=>scope.units.has(u.id)&&scope.cities.has(u.cityId)),
        controls:world.controls.filter(c=>scope.cities.has(c.cityId)),cities:world.cities.filter(c=>scope.cities.has(c.id))};
      if(!('era' in view))throw Error('MISSING_ERA_VIEW');
      // The register is public once a person appears, their military assignment is not.
      const era={...view.era,commanders:view.era.commanders.filter(row=>scope.units.has(row.unitId))};
      const ministers=scope.active?ministerView(life.era,visible,seat,life):undefined;
      const career=life.career?careerView(life,{...visible,cities:world.cities,controls:world.controls,roads:world.roads},seat):undefined;
      const household=life.household?householdView(life,visible,seat):undefined;
      const bonds=life.bonds?bondsView(life,visible,seat):undefined;
      return [id,structuredClone({...view,era,mentorship:mentorView(life.mentorship,life.era,visible,seat),
        ...(career?{career}:{}),...(household?{household}:{}),...(bonds?{bonds}:{}),
        ...(life.household?{descendants:householdPeople(life)}:{}),
        ...(ministers?{ministers}:{}),nominees:scope.active?appointmentView(generalPool(life.era),visible,seat):[],
        postings:scope.active?appointmentRecords(life.era,seat):[]})];
    }
    if(id==='economy'&&(state as {works?:unknown}).works){
      const scope=officeScope(world,seat);
      return [id,modules[id]!.view(state,seat,frame,{
        ...(gameplay?.policy?{policy:gameplay.policy}:{}),
        worksAccess:(who,city,unit)=>who===seat.id&&scope.cities.has(city)&&(!unit||scope.units.has(unit))
      })];
    }
    return [id,modules[id]!.view(state,seat,frame,id==='economy'&&gameplay?.policy?{policy:gameplay.policy}:undefined)];
  }));
}
export function ordering(world:HostFrame){
  const priorities=new Map(world.seats.map(a=>[a.id,world.domains.politics?rank(a):0]));
  return (a:Intent,b:Intent)=>(priorities.get(a.seatId)??999)-(priorities.get(b.seatId)??999)||compare(a.seatId,b.seatId)||a.sequence-b.sequence||compare(a.intentId,b.intentId);
}
export type Signal=Notice & {source:string};
import type {Digest,GameplayRules} from '../../protocol/plugin.ts';
import {drawFor,drawRegistry} from './draw.ts';
export type Window={phase:Phase;weekIndex:number;digest:Digest;orders:readonly Intent[];events:readonly Notice[];states:States;
  besiegedIds:string[];hungryIds:string[];lockedIds:string[]};
const resources=['food','gold','people'] as const;
// Batch reservations are local to one seat, revision and phase. A failed proposal never mutates a sibling or emits private data.
export function runModules(s:HostFrame,w:Window,expected:Net,only:'orders'|'auto'|'all'='all',filter?:(id:string)=>boolean):Signal[]{
  const enabled=Object.keys(s.domains);
  if(!enabled.length)return [];
  const out:Signal[]=[];
  function attempt(batch:Action[],automatic?:string){
    const proposed:Signal[]=[],consumed=new Set<string>();
    const net={...expected};
    const work=batch.length?batch:[null];
    const seatId=batch[0]?.seatId;
    const wallet=s.remaining.find(x=>x.seatId===seatId);
    const cost=batch.reduce((n,i)=>n+signature(i).wal,0);
    const fail=(reason:string)=>{
      if(automatic)throw Error('DOMAIN_STEP:'+automatic+':'+reason);
      for(const i of batch)out.push({source:'core',kind:'rejected',ledger:'authority',data:{id:i.intentId,seatId:i.seatId,reason}});
    };
    if(cost&&(!wallet||wallet.points<cost))return fail('NO_WAL');
    const draft=openDraft(s,w.phase),states={...s.domains},owned=new Set<string>();
    // life isolates its own state; registry reducers return persistent updates.
    // Other trusted reducers receive one detached private state per participating batch.
    const writable=(id:string)=>{
      if(!owned.has(id)){
        if(id==='politics')states[id]=draftPolitics(states[id],w.phase);
        else if(id!=='life'&&id!=='registry')states[id]=structuredClone(states[id]);
        owned.add(id);
      }
      return states[id];
    };
    for(const order of work){
      const id=order?.domain??automatic!,mod=modules[id]!;
      if(!Object.hasOwn(states,id))return fail('DOMAIN_DISABLED');
      const actor=order?draft.world.seats.find(x=>x.id===order.seatId):null;
      if(order&&!actor)return fail('NOT_AUTHORIZED');
      const world=draft.prepare(id,order);
      const history=[...w.events,...out,...proposed];
      const ctx:Context={phase:w.phase,weekIndex:w.weekIndex,world,actor:actor??null,
        orders:id==='life'?w.orders.filter(i=>i.kind==='choose'||i.kind==='attack'):[],
        besiegedIds:w.besiegedIds,hungryIds:w.hungryIds,
        lockedIds:[...new Set([...w.lockedIds,...(id==='war'?[]:warCommitments(states.war))])],
        states:domainInputs(id,states,w.states,proposed),events:domainNotices(id,history)};
      const scopedWorld={...draft.world,domains:states,pendingAccess:(w.states.pendingAccess as string[]|undefined)??[]};
      if(id==='tactics'&&w.phase==='W4'&&(states.economy as {works?:unknown}|undefined)?.works){
        const people=states.life as LifeState|undefined;
        if(people?.era?.ministers?.length)ctx.states=ministerBattle(people,ctx,seat=>officeScope(scopedWorld,seat));
      }
      if(id==='life'&&(states.life as LifeState).bonds&&(w.phase==='W5'||order?.action==='story')){
        const grants=new Map<string,ReturnType<typeof officeScope>>();
        ctx.states=Object.freeze({...ctx.states,worksAccess:(who:string,city:string,unit?:string)=>{
          const seat=scopedWorld.seats.find(s=>s.id===who);
          if(!seat)return false;
          let scope=grants.get(who);
          if(!scope){scope=officeScope(scopedWorld,seat);grants.set(who,scope);}
          return scope.active&&scope.cities.has(city)&&(!unit||scope.units.has(unit));
        }});
      }
      const minister=id==='life'&&(order?.action==='appointMinister'||order?.action==='dismissMinister');
      if(order&&actor&&(minister||(id==='economy'&&(states.economy as {works?:unknown}).works&&['equip','transferFleet','study','naval'].includes(order.action))||
        (id==='life'&&['mentor','appointGeneral'].includes(order.action)))){
        const scope=officeScope(scopedWorld,actor);
        if(!scope.active)return fail('NOT_AUTHORIZED');
        const posting=order.action==='mentor'?[order.args.teacherUnitId,order.args.studentUnitId]:[order.args.unitId];
        if(id==='life'&&!minister&&posting.some(id=>{
          const u=draft.world.units.find(row=>row.id===id);
          return !u||!scope.units.has(u.id)||!scope.cities.has(u.cityId);
        }))return fail('NOT_AUTHORIZED');
        ctx.states=Object.freeze({...ctx.states,worksAccess:(who:string,city:string,unit?:string)=>
          who===actor.id&&scope.cities.has(city)&&(!unit||scope.units.has(unit))});
      }
      const rolls:Notice[]=[];
      if(s.randomProfile==='full'){
        const draw=drawFor(s.worldSeed,w.weekIndex,w.phase,w.digest,rolls);
        ctx.draw=(point,scope,index,range)=>{
          if(!drawRegistry.some(r=>r.owner===id&&r.id===point))throw Error('ROLL_OWNER');
          return draw(point,scope,index,range);
        };
      }
      const result=mod.apply(writable(id),ctx,order);
      if(result.reject)return fail(result.reject);
      for(const roll of rolls){
        const data=roll.data as {dedupKey:string};
        const old=history.find(e=>e.kind===roll.kind&&(e.data as {dedupKey:string}).dedupKey===data.dedupKey);
        if(old&&canonical(old.data)!==canonical(roll.data))throw Error('ROLL_CONFLICT');
        if(!old)proposed.push({...roll,source:id});
      }
      states[id]=result.state;
      if(order){
        const holds=w.states.rests as {cityId:string;amount:number}[]|undefined;
        for(const city of draft.world.cities){
          const sum=(holds??[]).filter(h=>h.cityId===city.id).reduce((n,h)=>n+h.amount,0);
          if(city.gold<reservedGold(states.economy,city.id)+sum)return fail('OVERDRAWN_RESERVATION');
        }
        const reason=postLinkedReceipts(draft.world,states,order,result.events,writable,consumed);
        if(reason)return fail(reason);
      }
      for(const key of resources){
        const value=result.delta?.[key]??0;
        if(!Number.isSafeInteger(value)||!Number.isSafeInteger(net[key]+value)||net[key]+value<0)throw Error('INVALID_LEDGER_DELTA');
        net[key]+=value;
      }
      for(const e of result.events)proposed.push({...e,source:id});
    }
    const remaining=seatId===undefined?0:draft.charge(seatId,cost);
    draft.commit();
    s.domains=states;Object.assign(expected,net);out.push(...proposed);
    for(const i of batch)out.push({source:'core',kind:'accepted',ledger:'authority',data:{id:i.intentId,seatId:i.seatId,action:i.action,domain:i.domain,remaining}});
  }
  if(only!=='auto'){
    const batches=new Map<string,Action[]>();
    for(const i of [...w.orders].sort(ordering(s))){
      if(i.kind!=='act'||i.weekIndex!==w.weekIndex||signature(i).phase!==w.phase||filter&&!filter(i.domain))continue;
      const key=canonical([i.seatId,i.batchId??null,i.batchId?null:i.intentId]);
      const row=batches.get(key)??[];row.push(i);batches.set(key,row);
    }
    for(const batch of batches.values())attempt(batch);
  }
  if(only!=='orders'){
    const schedule=['treaties','war','registry','tactics','intel','economy','politics','life'];
    for(const id of schedule)if(enabled.includes(id)&&(!filter||filter(id))&&modules[id]!.phases.includes(w.phase))attempt([],id);
  }
  return out;
}
