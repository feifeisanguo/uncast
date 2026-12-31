import type { Briefing } from '../../engine/core/briefing.ts';
import type { MentorshipView } from '../../web/mentorship.ts';
import type { Add } from './orders.ts';

type Journal=Omit<MentorshipView,'moves'>;
type Officer=Journal['commanders'][number];
function roster(b:Briefing) {
  const journal=(b.view.domains.life as {mentorship?:Journal}|undefined)?.mentorship;
  if(!journal)return;
  const units=new Map(b.units.map(row=>[row.unit.id,row]));
  const commanders=journal.commanders.filter(p=>{
    const u=units.get(p.unitId)?.unit;
    return u&&u.cityId===p.cityId&&u.troopCount>0;
  });
  const visible=new Set(commanders.map(p=>p.unitId));
  const courses=journal.courses.filter(c=>visible.has(c.teacherUnitId)&&visible.has(c.studentUnitId));
  const busy=new Set(journal.courses.flatMap(c=>[c.teacherUnitId,c.studentUnitId]));
  const free=commanders.filter(p=>{
    const row=units.get(p.unitId)!;
    return !busy.has(p.unitId)&&!row.active&&!row.locked&&!row.assault;
  });
  return {commanders,courses,free,units};
}

function canTeach(t:Officer,s:Officer) {
  return t.unitId!==s.unitId&&t.personId!==s.personId&&t.unitId!==s.teacherUnitId&&
    !!t.teachableSkill.trim()&&!!t.tactic.trim();
}

export function mentorOrders(b:Briefing,add:Add):void {
  const rows=roster(b);
  if(!rows)return;
  for(const s of rows.free)for(const t of rows.free){
    if(s.cityId!==t.cityId||!canTeach(t,s))continue;
    const teacherUnitId=t.unitId,studentUnitId=s.unitId;
    add({group:'授业',city:s.cityId,unit:studentUnitId,teacher:teacherUnitId,name:`${s.name} 师从 ${t.name}`,
      hint:`周令 1 · 特技「${t.teachableSkill}」与战法「${t.tactic}」。同驻至次周末，结业替换旧传承。`},
      h=>({...h,kind:'act',domain:'life',action:'mentor',args:{teacherUnitId,studentUnitId}}));
  }
}

export function mentorReport(b:Briefing):{mentorship?:MentorshipView} {
  const rows=roster(b);
  if(!rows)return {};
  const {commanders,courses,free,units}=rows;
  const moves:MentorshipView['moves']=[];
  // Recommend a march (not reinforcement, which consumes the arriving unit).
  // A redacted route is not permission to describe intermediate cities.
  for(const p of free){
    if(free.some(q=>q.cityId===p.cityId&&(canTeach(q,p)||canTeach(p,q))))continue;
    const partner=free.find(q=>q.cityId!==p.cityId&&(canTeach(q,p)||canTeach(p,q))&&
      units.get(q.unitId)!.unit.morale>0&&b.quote(q.cityId,p.cityId));
    if(partner)moves.push({unitId:partner.unitId,toCityId:p.cityId,partnerUnitId:p.unitId});
  }
  return {mentorship:{commanders,courses,moves}};
}
