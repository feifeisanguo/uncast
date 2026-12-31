import type {Action,Context,Frame,Notice} from '../../protocol/domain.ts';
import type {Seat} from '../../protocol/model.ts';
import {compare} from '../core/canonical.ts';
import type {EraLife} from './era-life.ts';
import {activeHeadcount} from './formation.ts';

type Nominee={unitId:string;personId:string;name:string;leadership:number;politics:number};
type Posting={unitId:string;personId:string;previousId:string|null;week:number};
type Extended=EraLife & {postings?:(Posting & {factionId:string})[]};

export function appointmentRecords(era:EraLife,seat:Seat):Posting[] {
  return ((era as Extended).postings??[]).filter(p=>p.factionId===seat.factionId).slice(-12).reverse()
    .map(({unitId,personId,previousId,week})=>({unitId,personId,previousId,week}));
}

// Only confirmed deaths count. Reserve names across the entire register, not
// just commands in the caller's slice. Suspended seats still occupy their posts.
function recommendations(era:Extended,world:Frame,seat:Seat,week:number,access?:Context['states']['worksAccess']):Nominee[] {
  const {factionId,characterId}=seat;
  if(seat.role!=='ruler'||!characterId||factionId==='neutral'||seat.weeklyActionLimit<=0||!world.seats.some(a=>
    a.id===seat.id&&a.role===seat.role&&a.characterId===characterId&&a.cityId===seat.cityId&&
    a.factionId===factionId&&a.weeklyActionLimit>0)) return [];
  const dead=new Set(era.records.map(r=>r.personId));
  const present=era.pool.filter(p=>p.entry<=era.year&&!dead.has(p.id));
  if(!present.some(p=>p.id===characterId)) return [];
  const occupied=new Set(world.seats.map(a=>a.characterId));
  const posts=new Set<string>(),changed=new Set<string>();
  for(const c of era.commanders) {
    posts.add(c.unitId);
    if(c.personId) occupied.add(c.personId);
  }
  for(const p of era.postings??[]) {
    if(p.week===week&&p.previousId) occupied.add(p.previousId);
    if(Math.floor(p.week/4)===Math.floor(week/4)) changed.add(p.unitId);
  }
  const cities=new Set(world.cities.filter(c=>c.ownerId===factionId&&world.controls.some(x=>x.cityId===c.id&&
    x.legalOwnerId===factionId&&x.administrationId===factionId&&x.militaryControlId===factionId)).map(c=>c.id));
  const units=world.units.filter(u=>u.ownerId===factionId&&u.troopCount>0&&posts.has(u.id)&&cities.has(u.cityId)&&
    (!access||access(seat.id,u.cityId,u.id))).sort((a,b)=>compare(a.id,b.id));
  if(!units.length) return [];

  const faction=era.offices.find(o=>o.seatId===seat.id)?.faction;
  const names=new Set(present.filter(p=>occupied.has(p.id)).map(p=>p.name));
  const ranked=present.filter(p=>!names.has(p.name)).sort((a,b)=>Number(b.faction===faction)-Number(a.faction===faction)||
    b.leadership-a.leadership||b.politics-a.politics||Number(a.id)-Number(b.id));
  const pool=ranked.filter(p=>{
    if(names.has(p.name)) return false;
    names.add(p.name);return true;
  });
  // Stable local lists: keep the best faction-wide choice, then prefer the
  // best two in each unit's register partition. Fill sparse lists by rank.
  const local=Map.groupBy(pool,p=>Number(p.id)%units.length);
  return units.flatMap(({id:unitId},index)=>{
    if(changed.has(unitId)||!pool.length) return [];
    const choices=new Set([pool[0]!,...local.get(index)??[],...pool.slice(0,3)]);
    return [...choices].slice(0,3).map(({id,name,leadership,politics})=>({unitId,personId:id,name,leadership,politics}));
  });
}

export function appointmentView(era:EraLife,world:Frame,seat:Seat):Nominee[] {
  const week=world.weekIndex??(era as Extended).postings?.at(-1)?.week??0;
  return recommendations(era,world,seat,week);
}

export function appoint(era:EraLife,ctx:Context,order:Action):{era:EraLife;events:Notice[];reject?:string} {
  const {world,actor,weekIndex:week}=ctx;
  const invalid={era,events:[],reject:'unavailable'};
  if(ctx.phase!=='W0'||order.weekIndex!==week||order.kind!=='act'||order.domain!=='life'||order.action!=='appointGeneral'||
    !actor||actor.id!==order.seatId||!actor.characterId||ctx.states.suspended?.(actor.id,actor.characterId)||
    !order.args||Object.keys(order.args).length!==2||!Object.hasOwn(order.args,'unitId')||!Object.hasOwn(order.args,'personId')) return invalid;
  const {unitId,personId}=order.args;
  if(typeof unitId!=='string'||typeof personId!=='string'||ctx.lockedIds.includes(unitId)) return invalid;
  const unit=world.units.find(u=>u.id===unitId),roster=world.rosters.find(r=>r.unitId===unitId);
  if(!unit||!roster||activeHeadcount(roster)!==unit.troopCount||
    !recommendations(era,world,actor,week,ctx.states.worksAccess).some(p=>p.unitId===unitId&&p.personId===personId)) return invalid;

  // Replace the binding itself. The seat stays with the ruler; W5 mentorship
  // rechecks the original pair of people AND posts against these bindings.
  const index=era.commanders.findIndex(c=>c.unitId===unitId);
  const posting={factionId:actor.factionId,unitId,personId,previousId:era.commanders[index]!.personId,week};
  const next:Extended={...era,commanders:era.commanders.with(index,{unitId,personId}),
    postings:[...(era as Extended).postings??[],posting]};
  return {era:next,events:[{kind:'generalAppointed',ledger:'authority',data:{seatId:actor.id,intentId:order.intentId,...posting}}]};
}
