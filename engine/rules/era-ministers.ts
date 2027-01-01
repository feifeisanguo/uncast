import type {Action,Context,Frame,Notice,TacticalProfile} from '../../protocol/domain.ts';
import type {Seat} from '../../protocol/model.ts';
import type {Person} from '../../protocol/plugin.ts';
import type {EraLife} from './era-life.ts';
import type {LifeState} from './life.ts';
import {activeHeadcount} from './formation.ts';

const offices=['chancellor','marshal'] as const;
type Office=typeof offices[number];
const effects={
  豪胆猛进:'进攻时适性升一档',慎重坚守:'防御时适性升一档',敌中作敌:'以少战多时适性升一档',
  枪术调练:'枪兵适性升一档',骑马调练:'骑兵适性升一档',弓术调练:'弩兵适性升一档',
  和气生财:'本月有停战协定时都城金 +12',商业重视:'都城金 +16',农业重视:'都城粮 +24',
  公正无私:'都城治安 +2、民心 +1',兵站管理:'都城粮 +16',远征补佐:'本军离都参战时适性升一档',
  合理彻底:'都城整训实付返金 5%',神算鬼谋:'进阶原研每周 +3',
} as const;
type Trait=keyof typeof effects;
type Figure=EraLife['pool'][number] & {retainerTrait?:Trait};
type Change={factionId:string;office:Office;week:number;personId:string|null;previousId:string|null};
// Historical genesis binds each ruler seat to its faction ID. The immutable
// offices table keeps these two slots stable across succession. '' = vacancy.
export type MinisterEra=EraLife & {ministers?:string[];ministerChanges?:Change[]};
export function registerMinisters(era:EraLife,people:readonly Person[]) {
  const traits=new Map(people.map(p=>[String(p.id),p.retainerTrait]));
  for(const p of era.pool as Figure[]){
    const trait=traits.get(p.id);
    if(!trait)continue;
    if(!Object.hasOwn(effects,trait))throw Error('INVALID_RETAINER_TRAIT');
    p.retainerTrait=trait as Trait;
  }
}
function holders(era:MinisterEra) {
  const ids=era.ministers??[];
  return ids.flatMap((personId,index)=>personId?[{personId,office:offices[index%2]!,
    factionId:era.offices[Math.floor(index/2)]!.seatId}]:[]);
}
export function ministerTraits(era:MinisterEra) {
  const result=new Map<string,Set<Trait>>();
  for(const {personId,factionId} of holders(era)){
    const p:Figure|undefined=era.pool.find(p=>p.id===personId);
    if(!p?.retainerTrait||p.entry>era.year||era.records.some(r=>r.personId===personId))continue;
    const traits=result.get(factionId)??new Set<Trait>();
    traits.add(p.retainerTrait);result.set(factionId,traits);
  }
  return result;
}

// Supply the existing military selector with a temporary pool, never a fake
// command. Restore the full historical register before publishing a posting.
export function generalPool(era:MinisterEra):EraLife {
  if(!era.ministers?.length)return era;
  const names=new Set(era.pool.filter(p=>era.ministers!.includes(p.id)).map(p=>p.name));
  return {...era,pool:era.pool.filter(p=>!names.has(p.name))};
}
export function successionReservations(era:MinisterEra,s:LifeState):LifeState {
  const reserved=holders(era).map(({personId:characterId,factionId})=>({characterId,factionId,role:'minister' as const,cityId:null,weekIndex:0}));
  return reserved.length?{...s,appointments:[...s.appointments,...reserved]}:s;
}
export function vacateMinisters(era:MinisterEra,dying:Set<string>):MinisterEra {
  if(!era.ministers?.some(id=>dying.has(id)))return era;
  return {...era,ministers:era.ministers.map(id=>dying.has(id)?'':id)};
}

function authorized(era:MinisterEra,world:Frame,seat:Seat){
  const {id,characterId,cityId,factionId}=seat;
  return seat.role==='ruler'&&id===factionId&&id!=='neutral'&&!!characterId&&!!cityId&&seat.weeklyActionLimit>0&&
    world.seats.some(a=>a.id===id&&a.characterId===characterId&&a.cityId===cityId&&a.factionId===factionId&&a.role==='ruler'&&a.weeklyActionLimit>0)&&
    era.offices.some(o=>o.seatId===id)&&era.pool.some(p=>p.id===characterId&&p.entry<=era.year)&&!era.records.some(r=>r.personId===characterId)&&
    world.cities.some(c=>c.id===cityId&&c.ownerId===id)&&world.controls.some(c=>c.cityId===cityId&&c.legalOwnerId===id&&
      c.administrationId===id&&c.militaryControlId===id);
}
function describe(p:Figure){
  const {id:personId,name,leadership,politics,retainerTrait:trait}=p;
  if(!trait)throw Error('MISSING_RETAINER_TRAIT');
  return {personId,name,leadership,politics,trait,effect:effects[trait]};
}
export function ministerView(era:MinisterEra,world:Frame,seat:Seat,life?:LifeState){
  if(!authorized(era,world,seat))return;
  const {factionId}=seat,affinity=era.offices.find(o=>o.seatId===seat.id)!.faction;
  const dead=new Set(era.records.map(r=>r.personId));
  const taken=new Set([...world.seats.map(s=>s.characterId),...era.commanders.map(c=>c.personId),...era.ministers??[]]);
  for(const a of life?.appointments??[])taken.add(a.characterId);
  for(const l of life?.lives??[])if(l.deathEventId||l.suspended||l.independent)taken.add(l.id);
  const names=new Set(era.pool.filter(p=>taken.has(p.id)).map(p=>p.name));
  const present=(era.pool as Figure[]).filter(p=>p.retainerTrait&&p.entry<=era.year&&!dead.has(p.id));
  const free=present.filter(p=>!names.has(p.name));
  const posts=holders(era).filter(h=>h.factionId===factionId);
  const changes=(era.ministerChanges??[]).filter(c=>c.factionId===factionId).map(({office,week,personId,previousId})=>({office,week,personId,previousId}));
  const slots=offices.map(office=>{
    const id=posts.find(h=>h.office===office)?.personId,current=present.find(p=>p.id===id);
    const key=office==='chancellor'?'politics':'leadership',second=key==='politics'?'leadership':'politics';
    const seen=new Set<string>(),candidates:ReturnType<typeof describe>[]=[];
    for(const p of free.toSorted((a,b)=>Number(b.faction===affinity)-Number(a.faction===affinity)||
      b[key]-a[key]||b[second]-a[second]||Number(a.id)-Number(b.id))){
      if(seen.has(p.name))continue;
      seen.add(p.name);candidates.push(describe(p));
      if(candidates.length===3)break;
    }
    return {office,current:current?describe(current):null,candidates};
  });
  return {cityId:seat.cityId!,slots,changes};
}

export function appointMinister(era:MinisterEra,ctx:Context,order:Action,life?:LifeState):{era:MinisterEra;events:Notice[];reject?:string}{
  const {actor,world,weekIndex:week}=ctx,invalid={era,events:[],reject:'unavailable'};
  const dismiss=order.action==='dismissMinister';
  if(ctx.phase!=='W0'||order.weekIndex!==week||order.kind!=='act'||order.domain!=='life'||(!dismiss&&order.action!=='appointMinister')||
    !actor?.characterId||actor.id!==order.seatId||ctx.states.suspended?.(actor.id,actor.characterId)||!order.args||
    Object.keys(order.args).length!==(dismiss?1:2)||!Object.hasOwn(order.args,'office'))return invalid;
  const {office}=order.args,personId=dismiss?null:order.args.personId;
  if(office!=='chancellor'&&office!=='marshal'||!dismiss&&(!Object.hasOwn(order.args,'personId')||typeof personId!=='string'))return invalid;
  const view=ministerView(era,world,actor,life),slot=view?.slots.find(s=>s.office===office);
  if(!view||!slot||ctx.states.worksAccess&&!ctx.states.worksAccess(actor.id,view.cityId))return invalid;
  const {factionId}=actor,previousId=slot.current?.personId??null;
  if(dismiss?!previousId:!slot.candidates.some(c=>c.personId===personId))return invalid;
  const ministers=[...era.ministers??[]],index=2*era.offices.findIndex(o=>o.seatId===actor.id)+offices.indexOf(office);
  while(ministers.length<=index)ministers.push('');
  ministers[index]=typeof personId==='string'?personId:'';
  const change:Change={factionId,office,week,personId:ministers[index]||null,previousId};
  const log=era.ministerChanges??[],own=log.filter(c=>c.factionId===factionId);
  const ministerChanges=[...log.filter(c=>own.length<12||c!==own[0]),change];
  return {era:{...era,ministers,ministerChanges},events:[{kind:dismiss?'ministerDismissed':'ministerAppointed',ledger:'authority',
    data:{seatId:actor.id,intentId:order.intentId,...change}}]};
}

// Add to the existing local settlement, not a second producer or refund event.
type Local={study:(faction:string)=>number;refund:(unit:string,paid:number)=>number;
  harvest:(city:string)=>{gold:number;grain:number;security:number;morale:number};exposes:(city:string)=>boolean};
export function ministerEconomy(era:MinisterEra,world:Frame,local:Local,eligible:(city:string)=>boolean,
  truce:(faction:string)=>boolean):Local {
  const traits=ministerTraits(era);
  if(!traits.size)return local;
  const cities=new Map<string,Set<Trait>>(),study=new Set<string>(),drill=new Set<string>(),peace=new Set<string>();
  for(const seat of world.seats){
    const {cityId,factionId}=seat,words=traits.get(factionId);
    if(!cityId||!words||!eligible(cityId)||!authorized(era,world,seat))continue;
    cities.set(cityId,words);
    if(words.has('和气生财')&&truce(factionId))peace.add(cityId);
    if(words.has('神算鬼谋'))study.add(factionId);
    if(words.has('合理彻底'))for(const u of world.units){
      if(u.cityId===cityId&&u.ownerId===factionId&&u.troopCount>0&&u.morale>0)drill.add(u.id);
    }
  }
  return {...local,
    study:id=>local.study(id)+(study.has(id)?3:0),
    refund:(id,paid)=>local.refund(id,paid)+(drill.has(id)?Math.floor(paid/20):0),
    harvest:id=>{
      const base=local.harvest(id),s=cities.get(id);
      if(!s)return base;
      return {gold:base.gold+(s.has('商业重视')?16:0)+(peace.has(id)?12:0),
        grain:base.grain+(s.has('农业重视')?24:0)+(s.has('兵站管理')?16:0),
        security:base.security+(s.has('公正无私')?2:0),morale:base.morale+(s.has('公正无私')?1:0)};
    }};
}

// Derive only a bounded aptitude from an actual lock and its two live rosters.
// The tactical reducer receives neither the court nor any identities.
export function ministerBattle(life:LifeState,ctx:Context,scope:(seat:Seat)=>{cities:Set<string>;units:Set<string>}){
  const {world,states}=ctx,era=life.era,profile=states.tacticalProfile;
  if(!era||!profile||!states.battleLocks?.length)return states;
  const traits=ministerTraits(era);
  if(!traits.size)return states;
  return Object.freeze({...states,tacticalProfile:(id:string):TacticalProfile|undefined=>{
    const base=profile(id),u=world.units.find(u=>u.id===id),lock=states.battleLocks!.find(l=>l.attackerUnitId===id||l.targetUnitId===id);
    if(!base||!lock||!u?.morale||!u.troopCount)return base;
    const words=traits.get(u.ownerId),seat=world.seats.find(s=>s.id===u.ownerId);
    if(!words||!seat||!authorized(era,world,seat))return base;
    const grant=scope(seat);
    if(!grant.cities.has(seat.cityId!)||!grant.units.has(id))return base;
    const attacking=lock.attackerUnitId===id,own=world.rosters.find(r=>r.unitId===id);
    const enemy=world.rosters.find(r=>r.unitId===(attacking?lock.targetUnitId:lock.attackerUnitId));
    if(!own||!enemy||activeHeadcount(own)!==u.troopCount||!activeHeadcount(enemy))return base;
    const type=own.troopType;
    const hits=[words.has(attacking?'豪胆猛进':'慎重坚守'),words.has('敌中作敌')&&u.troopCount<activeHeadcount(enemy),
      words.has('远征补佐')&&u.cityId!==seat.cityId,words.has('枪术调练')&&type==='spear',
      words.has('骑马调练')&&type==='cavalry',words.has('弓术调练')&&type==='crossbow'].filter(Boolean).length;
    if(!hits)return base;
    const grade=hits>1||['A','S'].includes(base.aptitude[type]??'B')?'S':'A';
    return Object.freeze({...base,aptitude:Object.freeze({...base.aptitude,[type]:grade})});
  }});
}
