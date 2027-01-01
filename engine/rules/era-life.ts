import type {Frame} from '../../protocol/domain.ts';
import type {Seat} from '../../protocol/model.ts';
import type {Person,ScenarioData} from '../../protocol/plugin.ts';
import {compare} from '../core/canonical.ts';
import type {LifeState} from './life.ts';
import {householdHeirs} from './household.ts';

type Vocation='martial'|'civil'|'virtue'|'trade'|'risk';
type Figure={id:string;name:string;faction:string;birth?:number;entry:number;end:number;endMonth:number;politics:number;leadership:number;
  ambition?:{title:string;path:Vocation}};
function vocation(p:Person):Vocation {
  if(['文化','人德','交涉'].includes(p.teachableSkill))return 'virtue';
  if(p.teachableSkill==='商业')return 'trade';
  if(['鬼谋','说破','弁舌'].includes(p.teachableSkill))return 'risk';
  if(['农业','巡察'].includes(p.teachableSkill))return 'civil';
  return 'martial';
}
type Command={unitId:string;personId:string|null};
type RecordEntry={year:number;month:number;personId:string;cause:string;successorId:string|null};
export type EraLife={
  startYear:number;startMonth:number;year:number;pool:Figure[];commanders:Command[];records:RecordEntry[];
  offices:{seatId:string;faction:string}[];
};

// The register is reference content, not an authority grant. Copy only the
// necessary scalars. In particular, a pre-birth posting is not a valid career.
export function initializeEraLife(s:LifeState,world:Frame,scenario:ScenarioData,people:readonly Person[],months:number):void {
  if(s.era||!Number.isSafeInteger(months)||months<1) throw Error('INVALID_ERA_LIFE');
  const {year,month}=scenario;
  const pool:Figure[]=[],ids=new Set<number>();
  for(const p of people) {
    if(ids.has(p.id)) throw Error('DUPLICATE_REGISTER_ID');
    ids.add(p.id);
    if(p.category==='古武将'||p.faction==='古武将'||p.appearYear<p.birthYear||p.deathYear<p.appearYear||p.deathYear<year) continue;
    pool.push({id:String(p.id),name:p.name,faction:p.faction,birth:p.birthYear,entry:p.appearYear,end:p.deathYear,endMonth:12,
      politics:p.stats.politics,leadership:p.stats.leadership,
      ...(p.idealTitle?{ambition:{title:p.idealTitle,path:vocation(p)}}:{})});
  }
  pool.sort((a,b)=>Number(a.id)-Number(b.id));
  const present=new Map(pool.filter(p=>p.entry<=year).map(p=>[p.id,p]));
  const seated=new Map<string,string>(),rulers=new Set<string>();
  const offices:EraLife['offices']=[];
  for(const seat of world.seats.toSorted((a,b)=>compare(a.id,b.id))) if(seat.characterId!==undefined) {
    const p=present.get(seat.characterId);
    if(!p||seated.has(p.name)) throw Error('INVALID_ERA_SEAT');
    seated.set(p.name,p.id);
    offices.push({seatId:seat.id,faction:p.faction});
    if(seat.role==='ruler') rulers.add(p.id);
  }
  // The register supplies years only. Keep opening rulers at year-end; place
  // everyone else at the midpoint of equal slots in the playable part of the
  // year, in numeric register order. These are trial dates, not historical facts.
  for(const [end,group] of Map.groupBy(pool.filter(p=>!rulers.has(p.id)),p=>p.end)) {
    const first=end===year?month:1;
    for(const [i,p] of group.entries()) p.endMonth=first+Math.floor((2*i+1)*(13-first)/(2*group.length));
  }
  // Only at genesis does the posting identify the city general. Thereafter
  // follow unitId, never current location, movement, conquest or array order.
  const cities=new Map(scenario.cities.map(c=>[c.id,c]));
  const assigned=new Set<string>();
  const commanders=world.units.toSorted((a,b)=>compare(a.id,b.id)).map(u=>{
    const city=cities.get(u.cityId),p=city&&present.get(String(city.generalId));
    if(!p||p.name!==city.general||city.appearYear>year||assigned.has(p.name)||
      seated.has(p.name)&&seated.get(p.name)!==p.id) return {unitId:u.id,personId:null};
    assigned.add(p.name);
    return {unitId:u.id,personId:p.id};
  });
  s.era={startYear:year,startMonth:month,year,pool,offices,commanders,records:[]};
  for(const life of s.lives){
    const aim=present.get(life.id)?.ambition;
    if(aim){life.ambition={...aim};life.goalId='aspiration';}
  }
  s.deadlineMonth=months;
}

function calendar(era:EraLife,weekIndex:number) {
  const offset=era.startMonth-1+Math.floor(weekIndex/4);
  return {year:era.startYear+Math.floor(offset/12),month:offset%12+1};
}
export function nextEraMonth(era:EraLife,weekIndex:number):EraLife {
  const {year}=calendar(era,weekIndex+1);
  return year===era.year?era:{...era,year};
}

type Replacement={seat:Seat;previousId:string|null;successor:Figure|null};
// C1: freeze the whole mortality cohort before assigning *any* office. The
// roster is a public label, not a command grant. A ruler may have a matching
// opening label, but vacant posts must draw distinct replacements.
export function planEraClose(era:EraLife,s:LifeState,world:Frame,weekIndex:number) {
  const {year,month}=calendar(era,weekIndex);
  const cohort=era.pool.filter(p=>p.end===year);
  const dying=new Set(cohort.filter(p=>p.endMonth===month).map(p=>p.id));
  if(!dying.size&&!world.seats.some(a=>a.role==='ruler'&&!a.characterId)) return null;
  const excluded=new Set(cohort.map(p=>p.id));
  const byId=new Map(era.pool.map(p=>[p.id,p]));
  const taken=new Set<string>();
  function reserve(id:string|null|undefined) {
    const p=id&&byId.get(id);
    if(p) taken.add(p.name);
  }
  for(const a of world.seats) reserve(a.characterId);
  for(const c of era.commanders) reserve(c.personId);
  for(const a of s.appointments) reserve(a.characterId);
  for(const l of s.lives) if(l.suspended||l.deathEventId||l.independent) reserve(l.id);
  const eligible=era.pool.filter(p=>p.entry<=year&&p.end>year);
  // Match register affiliation before ability. Equal scores retain numeric ID
  // order. Neither the office nor a fallback appointee changes faction ownership.
  function choose(faction:string|undefined,ability:'politics'|'leadership',localOnly=false) {
    let best:Figure|null=null;
    for(const p of eligible) {
      if(taken.has(p.name)||localOnly&&p.faction!==faction) continue;
      if(!best) {best=p;continue;}
      const affinity=Number(p.faction===faction)-Number(best.faction===faction);
      if(affinity>0||affinity===0&&p[ability]>best[ability]) best=p;
    }
    if(best) taken.add(best.name);
    return best;
  }
  const replacements:Replacement[]=[],successors=new Map<string,string|null>();
  const offices=world.seats.filter(a=>a.role==='ruler'&&a.id!==s.career?.seatId&&(!a.characterId||excluded.has(a.characterId)))
    .sort((a,b)=>Number(b.role==='ruler')-Number(a.role==='ruler')||compare(a.id,b.id));
  // Give each office first refusal within its own faction before filling any
  // fallback or field command. Later deaths get no appointment or event now:
  // this temporary reservation is recomputed from scratch at each close.
  const nominated=s.household?householdHeirs(s,world,weekIndex,excluded):new Map<string,string>();
  const heirs=new Map<string,Figure>();
  for(const a of offices){
    const p=byId.get(nominated.get(a.id)??'');
    if(!p||taken.has(p.name)||p.entry>year||p.end<=year)continue;
    heirs.set(a.id,p);taken.add(p.name);
  }
  const local=offices.map(seat=>heirs.get(seat.id)??choose(era.offices.find(o=>o.seatId===seat.id)?.faction,'politics',true));
  for(const [index,seat] of offices.entries()) {
    const previousId=seat.characterId??null;
    if(previousId&&!dying.has(previousId)) continue;
    const successor=local[index]??choose(undefined,'politics');
    if(previousId) successors.set(previousId,successor?.id??null);
    if(previousId||successor) replacements.push({seat,previousId,successor});
  }
  const commanders=era.commanders.map(c=>{
    if(!c.personId||!dying.has(c.personId)) return c;
    const personId=choose(byId.get(c.personId)?.faction,'leadership')?.id??null;
    if(!successors.has(c.personId)) successors.set(c.personId,personId);
    return {unitId:c.unitId,personId};
  });
  // A narrative label, never a historical or combat fact. Do not infer drinking,
  // assassination, or a specific fatal wound from a unit's casualties.
  const records=Array.from(dying,personId=>{
    const p=byId.get(personId)!;
    const age=p.birth===undefined?null:year-p.birth;
    const cause=age!==null&&age>=70?'寿终':offices.some(a=>a.characterId===personId)?'任内病故':
      era.commanders.some(c=>c.personId===personId)?'军中病故':age!==null&&age<45?'急病身故':'病故';
    return {year,month,personId,cause:`演义 · ${cause}`,successorId:successors.get(personId)??null};
  });
  return {dying,excluded,replacements,era:{...era,year,commanders,records:[...era.records,...records]}};
}

export function eraView(era:EraLife,seat:Seat|undefined) {
  const dead=new Set(era.records.map(r=>r.personId));
  return {year:era.year,ruler:seat?.role==='ruler'?seat.characterId??null:null,
    commanders:era.commanders.map(({unitId,personId})=>({unitId,personId})),
    arrivals:era.pool.filter(p=>p.entry<=era.year&&!dead.has(p.id)).map(p=>p.id),
    records:era.records.map(({year,month,personId,cause,successorId})=>({year,month,personId,cause,successorId}))};
}
