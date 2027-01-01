import type {Action,Context,Frame,Result} from '../../protocol/domain.ts';
import type {Seat} from '../../protocol/model.ts';
import type {Person} from '../../protocol/plugin.ts';
import {compare} from '../core/canonical.ts';
import type {LifeState} from './life.ts';
import type {MinisterEra} from './era-ministers.ts';

type Figure=MinisterEra['pool'][number];
type Profile={id:string;surname:string;gender:Person['gender'];compatibility:number|null};
type Union={father:string;mother:string;due:number|null};
type Child={id:string;parents:string[];lessons:number;lastSeason:number;
  birth:{month:number;name:string;faction:string;politics:number;leadership:number}|null};
export type HouseholdState={
  profiles:Profile[];unions:Union[];children:Child[];designations:{parent:string;child:string}[];
  month:number;nextId:number;reserved:number[];
};
const firstId=1_000_000_000;
const byNumber=(a:{id:string},b:{id:string})=>Number(a.id)-Number(b.id);
const monthOf=(week:number)=>Math.floor(week/4);
const yearOf=(era:MinisterEra,month:number)=>era.startYear+Math.floor((era.startMonth-1+month)/12);
const belongs=(u:Union,id:string)=>u.mother===id||u.father===id;

export function initializeHousehold(s:LifeState,_w:Frame,people:readonly Person[]):void {
  if(!s.era)return;
  if(s.household)throw Error('DUPLICATE_HOUSEHOLD');
  const pool=new Set(s.era.pool.map(p=>p.id));
  const profiles=people.filter(p=>pool.has(String(p.id))).map(({id,surname,gender,compatibility})=>
    ({id:String(id),surname,gender,compatibility})).sort(byNumber);
  // Even filtered-out register entries own their IDs.
  const reserved=people.map(p=>p.id).filter(id=>id>=firstId).sort((a,b)=>a-b);
  s.household={profiles,unions:[],children:[],designations:[],month:0,nextId:firstId,reserved};
}

// The same eligibility checks serve W0 recommendations and C1 competition.
// A command/seat can share its opening holder, never a *new* appointment.
function roster(s:LifeState,w:Frame,era:MinisterEra,h:HouseholdState,month:number,closedMonth:number){
  const year=yearOf(era,month),calendarMonth=(era.startMonth-1+month)%12+1;
  const figures=new Map(era.pool.map(p=>[p.id,p]));
  const profiles=new Map(h.profiles.map(p=>[p.id,p]));
  const dead=new Set(era.records.map(r=>r.personId));
  const occupied=new Set([...w.seats.map(a=>a.characterId),...era.commanders.map(c=>c.personId),
    ...era.ministers??[],...s.appointments.map(a=>a.characterId)]);
  for(const d of s.deaths)dead.add(d.characterId);
  for(const l of s.lives){
    if(l.deathEventId)dead.add(l.id);
    if(l.suspended||l.independent)occupied.add(l.id);
  }
  const names=new Set(era.pool.filter(p=>occupied.has(p.id)).map(p=>p.name));
  function alive(id:string){
    const p=figures.get(id);
    return !!p&&p.birth!==undefined&&p.birth<=year&&p.entry<=year&&!dead.has(id)&&
      (p.end>year||p.end===year&&p.endMonth>=calendarMonth);
  }
  function member(id:string){
    const p=figures.get(id)!,profile=profiles.get(id)!;
    const born=h.children.find(c=>c.id===id)?.birth;
    return {personId:id,name:born?.name??p.name,gender:profile.gender,
      age:born?Math.floor((closedMonth-born.month)/12):year-p.birth!};
  }
  function free(p:Figure){return profiles.has(p.id)&&alive(p.id)&&!names.has(p.name)&&member(p.id).age>=18;}
  function marriage(id:string){return h.unions.find(u=>belongs(u,id)&&alive(u.mother)&&alive(u.father));}
  function ranked(parent:string,excluded?:ReadonlySet<string>,taken?:ReadonlySet<string>){
    return h.children.filter(c=>c.parents.includes(parent)).flatMap(c=>{
      const p=figures.get(c.id);
      if(!p||!free(p)||excluded?.has(c.id)||taken?.has(p.name)||excluded&&p.end<=year)return [];
      const designated=h.designations.some(d=>d.parent===parent&&d.child===c.id);
      const support=Math.floor(p.politics/20)+c.lessons+(designated?4:0);
      const merit=s.lives.find(l=>l.id===c.id)?.politicalMerit??0;
      const score=30+Math.max(0,Math.min(30,Math.floor(merit/10)))+2*support;
      return [{id:c.id,name:p.name,score,support,merit}];
    }).sort((a,b)=>b.score-a.score||b.support-a.support||b.merit-a.merit||compare(a.id,b.id));
  }
  return {figures,profiles,member,free,alive,marriage,ranked};
}

// Register affiliation is not a blood tie. Only relationships actually formed
// in this campaign join a family, including adoption and prior marriages.
function relatives(h:HouseholdState,id:string){
  const result=new Set([id]);
  const links=[...h.unions.map(u=>[u.father,u.mother]),...h.children.map(c=>[c.id,...c.parents])];
  for(const person of result)for(const link of links)if(link.includes(person))for(const k of link)result.add(k);
  return result;
}
function distance(a:Profile,b:Profile){
  if(a.compatibility===null||b.compatibility===null)return 75;
  const diff=Math.abs(a.compatibility-b.compatibility);
  return Math.min(diff,150-diff);
}
const room=(h:HouseholdState,id:string)=>h.children.filter(c=>c.parents.includes(id)).length+
  h.unions.filter(u=>belongs(u,id)&&u.due!==null).length<4;

function journal(s:LifeState,w:Frame,seat:Seat,era:MinisterEra,h:HouseholdState,week:number){
  const id=seat.characterId;
  if(!id||seat.controller!=='human'||!w.seats.some(a=>a.id===seat.id&&a.controller==='human'&&a.characterId===id&&
    a.factionId===seat.factionId&&a.role===seat.role&&a.cityId===seat.cityId&&a.weeklyActionLimit>0)||
    !s.lives.some(l=>l.id===id&&!l.suspended&&!l.deathEventId))return;
  const {figures,profiles,member,alive,marriage,free,ranked}=roster(s,w,era,h,h.month,h.month-1);
  const profile=profiles.get(id);
  if(!profile||!alive(id))return;
  const self=member(id),adult=self.age>=18,union=marriage(id);
  const spouse=union?member(union.mother===id?union.father:union.mother):null;
  const pending=h.unions.find(u=>belongs(u,id)&&u.due!==null);
  const dueMonths=pending?.due===null||!pending?null:pending.due-h.month;
  const canConceive=!!union&&adult&&!!spouse&&spouse.age>=18&&room(h,id)&&room(h,spouse.personId)&&
    !h.unions.some(u=>u.due!==null&&(belongs(u,id)||belongs(u,spouse.personId)))&&member(union.mother).age<=45;
  const kin=relatives(h,id),affinity=figures.get(id)!.faction;
  const parents=h.children.filter(c=>c.id===id).flatMap(c=>c.parents.map(k=>({name:figures.get(k)!.name,adoptive:!c.birth})));
  const members=adult?era.pool.filter(p=>!kin.has(p.id)&&free(p)&&!marriage(p.id)&&
    !h.unions.some(u=>belongs(u,p.id)&&u.due!==null)).map(p=>{
      const other=profiles.get(p.id)!;
      return {p,other,local:p.faction===affinity,gap:distance(profile,other)};
    }).sort((a,b)=>Number(b.local)-Number(a.local)||a.gap-b.gap||byNumber(a.p,b.p)):[];
  // Only unposted NPCs can volunteer; never decide on behalf of a human.
  const matches=union||pending?[]:members.filter(({p,other,gap,local})=>profile.gender!==other.gender&&
    profile.surname!==other.surname&&(local||gap<=40)&&Math.abs(self.age-member(p.id).age)<=30)
    .slice(0,3).map(({p})=>member(p.id));
  const adoptees=room(h,id)&&(!spouse||room(h,spouse.personId))?members.filter(({p,gap,local})=>
    (local||gap<=30)&&Math.min(self.age,spouse?.age??self.age)-member(p.id).age>=18&&
    !h.children.some(c=>c.id===p.id||c.parents.includes(p.id))).slice(0,3).map(({p})=>member(p.id)):[];
  const ranks=ranked(id);
  const children=h.children.filter(c=>c.parents.includes(id)).map(c=>{
    const info=member(c.id),living=c.birth&&!figures.has(c.id)?true:alive(c.id);
    const score=ranks.find(r=>r.id===c.id)?.score??null;
    const designated=h.designations.some(d=>d.parent===id&&d.child===c.id);
    return {...info,alive:living,adult:info.age>=18,adopted:!c.birth,lessons:c.lessons,designated,score,
      canTeach:adult&&living&&(info.age<18||score!==null)&&c.lessons<8&&c.lastSeason<Math.floor(week/12),
      canDesignate:adult&&!designated&&score!==null};
  });
  return {self,parents,spouse,dueMonths,canConceive,matches,adoptees,children,favoriteId:ranks[0]?.id??null};
}
export type HouseholdView=NonNullable<ReturnType<typeof journal>>;
export function householdView(s:LifeState,w:Frame,seat:Seat):HouseholdView|undefined {
  if(s.era&&s.household)return journal(s,w,seat,s.era,s.household,w.weekIndex);
}

export function householdHeirs(s:LifeState,world:Frame,week:number,excluded:ReadonlySet<string>):Map<string,string>{
  const heirs=new Map<string,string>(),taken=new Set<string>();
  const {era,household:h}=s;
  if(!era||!h?.children.length)return heirs;
  const {ranked}=roster(s,world,era,h,monthOf(week),monthOf(week));
  const seats=world.seats.filter(a=>a.characterId&&excluded.has(a.characterId))
    .sort((a,b)=>Number(b.role==='ruler')-Number(a.role==='ruler')||compare(a.id,b.id));
  for(const seat of seats){
    const next=ranked(seat.characterId!,excluded,taken)[0];
    if(next){heirs.set(seat.id,next.id);taken.add(next.name);}
  }
  return heirs;
}

function child(id:string,parents:string[],birth:Child['birth']):Child {
  return {id,parents,birth,lessons:0,lastSeason:-1};
}
function close(s:LifeState,era:MinisterEra,h:HouseholdState,month:number){
  let next=h;
  for(const u of h.unions){
    if(u.due===null)continue;
    const mother=era.pool.find(p=>p.id===u.mother)!,father=era.pool.find(p=>p.id===u.father)!;
    const lost=era.records.some(r=>r.personId===mother.id)||mother.end<yearOf(era,month)||
      mother.end===yearOf(era,month)&&mother.endMonth<(era.startMonth-1+month)%12+1;
    if(!lost&&month<u.due)continue;
    next={...next,unions:next.unions.map(v=>v===u?{...v,due:null}:v)};
    if(lost)continue;
    let serial=next.nextId;
    while(next.reserved.includes(serial))serial++;
    if(!Number.isSafeInteger(serial+1))throw Error('HOUSEHOLD_ID_LIMIT');
    const id=String(serial),surname=h.profiles.find(p=>p.id===u.father)!.surname;
    const gender=serial%2?'女':'男',name=`${surname}${gender==='男'?'承':'宁'}·${serial-firstId+1}`;
    const birth={month:u.due,name,faction:father.faction,politics:Math.floor((father.politics+mother.politics)/2),
      leadership:Math.floor((father.leadership+mother.leadership)/2)};
    next={...next,nextId:serial+1,profiles:[...next.profiles,{id,surname,gender,compatibility:null}],
      children:[...next.children,child(id,[u.father,u.mother],birth)]};
  }
  // No minor is ever in the general, minister or fallback succession pool.
  const arrivals:Figure[]=[];
  for(const c of next.children){
    const b=c.birth;
    if(!b||month<b.month+216||era.pool.some(p=>p.id===c.id))continue;
    const birth=yearOf(era,b.month);
    arrivals.push({id:c.id,name:b.name,faction:b.faction,birth,entry:birth+18,end:birth+70,endMonth:12,
      politics:Math.min(100,b.politics+2*c.lessons),leadership:Math.min(100,b.leadership+c.lessons)});
  }
  if(arrivals.length)s.era={...era,pool:[...era.pool,...arrivals].sort(byNumber)};
  s.household=next;
}

export function householdStep(s:LifeState,ctx:Context,i:Action|null,out:Result<LifeState>):string|undefined {
  const {era,household:h}=s,{actor,phase,world,weekIndex}=ctx;
  if(!era||!h)return i?'outOfScope':undefined;
  const month=monthOf(weekIndex);
  if(!i){
    if(phase==='C1')close(s,era,h,month);
    if(phase==='C6'&&h.month<month+1)s.household={...h,month:month+1};
    return;
  }
  if(phase!=='W0'||i.domain!=='life'||i.kind!=='act'||i.action!=='household'||i.weekIndex!==weekIndex||
    !actor?.characterId||i.seatId!==actor.id||ctx.states.suspended?.(actor.id,actor.characterId))return 'outOfScope';
  if(!i.args||!Object.hasOwn(i.args,'operation'))return 'unavailable';
  const {operation,personId}=i.args,id=actor.characterId;
  if(operation==='conceive'?Object.keys(i.args).length!==1:
    Object.keys(i.args).length!==2||!Object.hasOwn(i.args,'personId')||typeof personId!=='string')return 'unavailable';
  const view=journal(s,world,actor,era,h,weekIndex);
  if(!view)return 'unavailable';
  const target=view.children.find(c=>c.personId===personId);
  switch(operation){
    case 'marry':{
      const match=view.matches.find(p=>p.personId===personId);
      if(!match)return 'unavailable';
      const father=view.self.gender==='男'?id:match.personId,mother=father===id?match.personId:id;
      s.household={...h,unions:[...h.unions,{father,mother,due:null}]};break;
    }
    case 'conceive':
      if(!view.canConceive)return 'unavailable';
      s.household={...h,unions:h.unions.map(u=>belongs(u,id)&&belongs(u,view.spouse!.personId)?{...u,due:month+9}:u)};break;
    case 'adopt':{
      const adoption=view.adoptees.find(p=>p.personId===personId);
      if(!adoption)return 'unavailable';
      const parents=view.spouse?[id,view.spouse.personId]:[id];
      s.household={...h,children:[...h.children,child(adoption.personId,parents,null)]};break;
    }
    case 'teach':
      if(!target?.canTeach)return 'unavailable';
      s.household={...h,children:h.children.map(c=>c.id===personId?{...c,lessons:c.lessons+1,lastSeason:Math.floor(weekIndex/12)}:c)};break;
    case 'designate':
      if(!target?.canDesignate)return 'unavailable';
      s.household={...h,designations:[...h.designations.filter(d=>d.parent!==id),{parent:id,child:target.personId}]};break;
    default:return 'unavailable';
  }
  out.events.push({ledger:'relationship',kind:'householdOrdered',data:{seatId:actor.id,characterId:id,intentId:i.intentId,operation}});
}

// Public history adapter: no prospective death, private ties or unborn names.
export function householdPeople(s:LifeState):Omit<Person,'deathYear'>[]{
  const {era,household:h}=s;
  if(!era||!h)return [];
  return h.children.flatMap(c=>{
    if(!c.birth)return [];
    const p=era.pool.find(row=>row.id===c.id);
    if(!p||p.entry>era.year)return [];
    const {surname,gender}=h.profiles.find(row=>row.id===c.id)!;
    const {name,politics,leadership,faction,entry:appearYear}=p;
    return [{id:Number(c.id),surname,gender,givenName:name.slice(surname.length),name,birthYear:p.birth!,appearYear,
      faction,category:'局内虚构',stats:{politics,leadership,might:leadership,intelligence:politics,total:2*(politics+leadership)},
      aptitude:{spear:'B',cavalry:'B',bow:'B'},compatibility:null,teachableSkill:'家学',tactic:'家传阵法',idealTitle:null,retainerTrait:null}];
  });
}
