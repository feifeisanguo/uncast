import type {Action,Context,Frame,Notice} from '../../protocol/domain.ts';
import type {Seat,TroopType} from '../../protocol/model.ts';
import type {Person} from '../../protocol/plugin.ts';
import {compare} from '../core/canonical.ts';
import type {EraLife} from './era-life.ts';
import {eraArt} from './era-arts.ts';
import {components} from './formation.ts';

export const aptitudeValues=Object.freeze({S:95,A:75,B:55,C:25});
type Native={leadership:number;skill:string;technique:string;aptitude:Person['aptitude'];intelligence:number;might:number};
type Course={factionId:string;cityId:string;teacherUnitId:string;studentUnitId:string;
  teacherId:string;studentId:string;startWeek:number};
type Training=Native & {teacherId:string;week:number};
export type MentorshipState={
  native:Record<string,Native>;trained:Record<string,Training>;courses:Course[];
  interrupted:Record<string,{week:number;factionId:string}>;
};

// The register supplies a syllabus, not appointments, locations or visibility.
export function beginMentorship(people:readonly Person[]):MentorshipState {
  const native:Record<string,Native>={};
  for(const p of people) {
    if(p.category==='古武将'||p.faction==='古武将'||p.appearYear<p.birthYear||p.deathYear<p.appearYear) continue;
    const id=String(p.id),leadership=p.stats.leadership;
    if(Object.hasOwn(native,id)) throw Error('DUPLICATE_REGISTER_ID');
    if(!Number.isSafeInteger(leadership)||leadership<0||leadership>100) throw Error('INVALID_LEADERSHIP');
    native[id]={leadership,skill:p.teachableSkill,technique:p.tactic,aptitude:{...p.aptitude},
      intelligence:p.stats.intelligence,might:p.stats.might};
  }
  return {native,trained:{},courses:[],interrupted:{}};
}

export function trainedTalent(state:MentorshipState,personId:string):{leadership:number;technique:string|null;skill:string|null}|undefined {
  if(!Object.hasOwn(state.native,personId)) return;
  const learned=state.trained[personId];
  return {leadership:learned?.leadership??state.native[personId]!.leadership,
    technique:learned?.technique??null,skill:learned?.skill??null};
}

export function closeVolley(roster:Frame['rosters'][number]){
  return roster.troopType==='crossbow'&&components(roster).some(p=>p.id==='crossbow'&&p.n>0&&
    (p.grade==='veteran'||p.grade==='elite'));
}

// The learner uses their own aptitude and stats, not the teacher's army or skill bonus.
export function officerArts(state:MentorshipState,id:string,type:TroopType,roster?:Frame['rosters'][number]) {
  const native=state.native[id];
  if(!native||!Object.hasOwn(state.native,id))return [];
  const grade=native.aptitude[type==='crossbow'?'bow':type==='halberd'?'spear':type];
  const aptitude=aptitudeValues[grade];
  if(aptitude<45)return [];
  const learned=state.trained[id];
  const available=[{source:'native',style:native},...(learned?[{source:'learned',style:learned}]:[])];
  return available.flatMap(({source,style})=>{
    if(!style.technique || (source==='learned'&&style.technique===native.technique))return [];
    const art=eraArt(style.technique,aptitude,learned?.leadership??native.leadership,native.might);
    if(art.effect==='volley'&&type!=='crossbow')return [];
    return [{id:`era.${id}.${source}`,name:style.technique,skill:style.skill,source,
      slot:1 as const,...art,...(roster&&art.effect==='volley'?{closeVolley:closeVolley(roster)}:{})}];
  });
}

function authorized(world:Frame,seat:Seat) {
  return seat.role==='ruler'&&seat.factionId!=='neutral'&&seat.weeklyActionLimit>0&&world.seats.some(a=>
    a.id===seat.id&&a.role===seat.role&&a.characterId===seat.characterId&&a.cityId===seat.cityId&&
    a.factionId===seat.factionId&&a.weeklyActionLimit>0);
}

function postings(state:MentorshipState,era:EraLife,world:Frame,factionId:string) {
  const dead=new Set(era.records.map(r=>r.personId));
  const present=new Map(era.pool.filter(p=>p.entry<=era.year&&p.end>=era.year&&!dead.has(p.id))
    .map(p=>[p.id,p]));
  const posts=new Map(era.commanders.map(c=>[c.unitId,c.personId]));
  return world.units.flatMap(u=>{
    if(u.ownerId!==factionId||u.troopCount<=0) return [];
    const id=posts.get(u.id),p=id&&present.get(id);
    if(!id||!p||!Object.hasOwn(state.native,id)) return [];
    return [{unitId:u.id,cityId:u.cityId,personId:id,name:p.name}];
  });
}

// Bind both offices AND both people. Moving the pair together or replacing a
// commander on the same unit does not preserve the original posting.
function eligible(state:MentorshipState,ctx:Context,era:EraLife,factionId:string,teacherUnitId:string,studentUnitId:string) {
  if(teacherUnitId===studentUnitId||ctx.lockedIds.includes(teacherUnitId)||ctx.lockedIds.includes(studentUnitId)) return;
  const rows=postings(state,era,ctx.world,factionId);
  const t=rows.find(p=>p.unitId===teacherUnitId),s=rows.find(p=>p.unitId===studentUnitId);
  if(!t||!s||t.personId===s.personId||t.cityId!==s.cityId) return;
  const syllabus=state.native[t.personId]!,learned=state.trained[s.personId];
  if(!syllabus.skill.trim()||!syllabus.technique.trim()||learned?.teacherId===t.personId) return;
  return {cityId:t.cityId,teacherId:t.personId,studentId:s.personId};
}

export function mentor(state:MentorshipState,ctx:Context,order:Action|null,era:EraLife):{state:MentorshipState;events:Notice[];reject?:string} {
  const {actor,weekIndex}=ctx,events:Notice[]=[];
  if(order) {
    const invalid={state,events,reject:'unavailable'};
    if(ctx.phase!=='W0'||order.weekIndex!==weekIndex||order.kind!=='act'||order.domain!=='life'||order.action!=='mentor'||
      !actor||actor.id!==order.seatId||!authorized(ctx.world,actor)||!order.args||Object.keys(order.args).length!==2) return invalid;
    const {teacherUnitId,studentUnitId}=order.args;
    if(typeof teacherUnitId!=='string'||typeof studentUnitId!=='string') return invalid;
    const {factionId}=actor,pair=eligible(state,ctx,era,factionId,teacherUnitId,studentUnitId);
    if(!pair||state.courses.some(c=>[c.teacherId,c.studentId].some(id=>id===pair.teacherId||id===pair.studentId))) return invalid;
    const course={...pair,factionId,teacherUnitId,studentUnitId,startWeek:weekIndex};
    events.push({kind:'mentorshipStarted',ledger:'relationship',data:{...course,seatId:actor.id,intentId:order.intentId}});
    return {state:{...state,courses:[...state.courses,course]},events};
  }
  if(ctx.phase!=='W5'||actor||!state.courses.length) return {state,events};
  const courses:Course[]=[];
  let {trained,interrupted}=state;
  for(const c of state.courses) {
    const pair=eligible(state,ctx,era,c.factionId,c.teacherUnitId,c.studentUnitId);
    if(!pair||pair.teacherId!==c.teacherId||pair.studentId!==c.studentId||pair.cityId!==c.cityId) {
      interrupted={...interrupted,[c.studentId]:{week:weekIndex,factionId:c.factionId}};
      events.push({kind:'mentorshipInterrupted',ledger:'relationship',data:{...c,weekIndex}});
    } else if(weekIndex<=c.startWeek) courses.push(c);
    else {
      // Close a quarter of the original command gap, never stack by swapping
      // teachers. A later course replaces the learned pair, not the native one.
      const teacher=state.native[c.teacherId]!,base=state.native[c.studentId]!.leadership;
      const leadership=Math.max(trained[c.studentId]?.leadership??base,base+Math.ceil((teacher.leadership-base)/4));
      const gain={...teacher,leadership,teacherId:c.teacherId,week:weekIndex};
      trained={...trained,[c.studentId]:gain};
      events.push({kind:'mentorshipCompleted',ledger:'relationship',data:{...c,weekIndex,leadership,skill:gain.skill,technique:gain.technique}});
    }
  }
  return {state:events.length?{...state,courses,trained,interrupted}:state,events};
}

export function mentorView(state:MentorshipState,era:EraLife,world:Frame,seat:Seat):unknown {
  if(!authorized(world,seat)) return {commanders:[],courses:[]};
  const rows=postings(state,era,world,seat.factionId).sort((a,b)=>compare(a.unitId,b.unitId));
  const current=new Map(rows.map(p=>[p.unitId,p]));
  const courses=state.courses.flatMap(c=>{
    const t=current.get(c.teacherUnitId),s=current.get(c.studentUnitId);
    if(c.factionId!==seat.factionId||t?.personId!==c.teacherId||s?.personId!==c.studentId||
      s.cityId!==c.cityId||t.cityId!==c.cityId) return [];
    return [{teacherUnitId:t.unitId,studentUnitId:s.unitId,startWeek:c.startWeek}];
  });
  const commanders=rows.map(p=>{
    const native=state.native[p.personId]!,learned=state.trained[p.personId],stop=state.interrupted[p.personId];
    const teacher=learned&&rows.find(t=>t.personId===learned.teacherId);
    return {...p,base:native.leadership,teachableSkill:native.skill,tactic:native.technique,...trainedTalent(state,p.personId)!,
      teacherUnitId:teacher?.unitId??null,completedWeek:learned?.week??null,
      interruptedWeek:stop?.factionId===seat.factionId&&stop.week>(learned?.week??-1)?stop.week:null};
  });
  return {commanders,courses};
}
