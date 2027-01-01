import type {Action,Context,Frame,Notice,Result} from '../../protocol/domain.ts';
import type {Seat} from '../../protocol/model.ts';
import {compare} from '../core/canonical.ts';
import {battleFacts} from '../domain/battle-facts.ts';
import type {LifeState} from './life.ts';

// A book is directional: what this person experienced, not what the other
// person secretly thinks. A seat alone is never a key (in particular at C1).
const evidence={
  service:'在任事主',local:'在当地立足',paid:'差事办妥',friend:'亲自结交',post:'领军任命',removed:'卸去兵权',appoint:'授予重任',dismiss:'撤换重臣',
  start:'同门开课',learn:'师徒结业',break:'授业中断',rescue:'同战驰援',fight:'所部接战',exit:'所部退场',
  hunger:'辖城军粮欠付',aid:'援粮送达',drill:'所部整训完成',muster:'新兵实到',
  loss:'任内丧主',succession:'继任新主',gift:'实受故人托付',inherit:'接掌旧部',
} as const;
type Cause=keyof typeof evidence;
type Fact={cause:Cause; peer:string; city:string; week:number; source:string};
type Tie={peer:string; score:number; week:number; source:string; city:string};
type Decision={eventId:string; optionId:string; peer:string; city:string; week:number; title:string; label:string; source:string; effect:string};
type Book={seatId:string; owner:string; faction:string; facts:Fact[]; ties:Tie[]; decisions:Decision[]};
type Lord={office:string; faction:string; owner:string};
export type BondsState={books:Book[]; lords:Lord[]; last:number};
type Era=NonNullable<LifeState['era']>;
const rulers=(w:Frame):Lord[]=>w.seats.flatMap(a=>a.role==='ruler'&&a.characterId?
  [{office:a.id,faction:a.factionId,owner:a.characterId}]:[]).sort((a,b)=>compare(a.office,b.office));
export function initializeBonds(s:LifeState,w:Frame):void {
  if(s.era&&!s.bonds)s.bonds={books:[],lords:rulers(w),last:-1};
}
function roster(era:Era){
  const dead=new Set(era.records.map(r=>r.personId));
  const names=new Map(era.pool.filter(p=>p.entry<=era.year).map(p=>[p.id,p.name]));
  const living=(id:string)=>names.has(id)&&!dead.has(id);
  const command=new Map(era.commanders.map(c=>[c.unitId,c.personId]));
  return {names,living,command};
}
type People=ReturnType<typeof roster>;
function owner(s:LifeState,w:Frame,a:Seat,p:People){
  if(!a.characterId||!p.living(a.characterId)||a.weeklyActionLimit<=0||!w.seats.some(x=>x.id===a.id&&x.characterId===a.characterId&&
    x.role===a.role&&x.cityId===a.cityId&&x.factionId===a.factionId&&x.weeklyActionLimit>0))return;
  return s.lives.find(l=>l.id===a.characterId&&!l.suspended&&!l.deathEventId);
}
function book(state:BondsState,a:Seat):Book {
  return state.books.find(b=>b.seatId===a.id&&b.owner===a.characterId&&b.faction===a.factionId)??
    {seatId:a.id,owner:a.characterId!,faction:a.factionId,facts:[],ties:[],decisions:[]};
}
function save(state:BondsState,b:Book):BondsState {
  const index=state.books.findIndex(x=>x.seatId===b.seatId&&x.owner===b.owner&&x.faction===b.faction);
  return {...state,books:index<0?[...state.books,b]:state.books.with(index,b)};
}
function governs(w:Frame,a:Seat,city:string,access?:Context['states']['worksAccess']){
  return (a.role==='ruler'||a.role==='governor'&&a.cityId===city)&&a.factionId!=='neutral'&&
    w.cities.some(c=>c.id===city&&c.ownerId===a.factionId)&&w.controls.some(c=>c.cityId===city&&
      c.administrationId===a.factionId&&c.legalOwnerId===a.factionId&&c.militaryControlId===a.factionId)&&
    (!access||access(a.id,city));
}
const locals=(city:string)=>`town.${city}`;
const name=(p:People,id:string)=>p.names.get(id)??(id==='town.c21'?'许昌军民':id==='town.c24'?'洛阳军民':'当地军民');
const signed=(n:number)=>n>0?`+${n}`:String(n);
function change(b:Book,f:Omit<Fact,'cause'>,delta:number):Tie[] {
  const prior=b.ties.find(t=>t.peer===f.peer);
  const score=Math.max(-10,Math.min(10,(prior?.score??0)+delta));
  const tie={peer:f.peer,week:f.week,source:f.source,city:f.city,score};
  return prior?b.ties.with(b.ties.indexOf(prior),tie):[...b.ties,tie];
}
// Aggregate evidence by semantic key, not by array position, intent ID or a
// global counter. Keep the latest occurrence for future promises; decisions
// freeze the actual earlier source even after a second shipment or battle.
function recorder(b:Book,p:People,week:number){
  const pending=new Map<string,Fact & {delta:number}>();
  function note(cause:Cause,peer:string,delta:number,city='',detail=''){
    if(!peer||peer===b.owner||!(peer===locals(city)||p.living(peer)||
      (cause==='loss'||cause==='gift'||cause==='inherit')&&p.names.has(peer)))return;
    const key=JSON.stringify([cause,peer,city]);
    const source=`${evidence[cause]} · ${name(p,peer)}${detail}`;
    const old=pending.get(key);
    if(!old||compare(source,old.source)<0)pending.set(key,{cause,peer,city,week,source,delta});
  }
  function finish(){
    let next=b;
    for(const key of [...pending.keys()].sort(compare)){
      const {delta,...f}=pending.get(key)!;
      const old=next.facts.find(x=>x.cause===f.cause&&x.peer===f.peer&&x.city===f.city);
      if(old&&(old.week>=week||f.cause==='service'||f.cause==='local'||f.cause==='friend'))continue;
      const facts=old?next.facts.with(next.facts.indexOf(old),f):[...next.facts,f];
      next={...next,facts,ties:change(next,f,delta)};
    }
    return next;
  }
  return {note,finish};
}
type Note=ReturnType<typeof recorder>['note'];
type Data=Record<string,unknown>;
const text=(v:unknown)=>typeof v==='string'?v:'';
const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
// A personal career principal may serve a lord without seeing his city or army.
function employer(s:LifeState,a:Seat){
  return s.career?.seatId===a.id&&a.role!=='ruler'?s.career.employer:a.factionId;
}
function weekly(s:LifeState,ctx:Context,events:Notice[],a:Seat,p:People,note:Note){
  const {world:w,weekIndex:week,states:{worksAccess:access}}=ctx;
  const self=a.characterId!,ruler=a.role==='ruler',realm=employer(s,a);
  const principal=w.seats.find(x=>x.role==='ruler'&&x.factionId===realm),lord=principal?.characterId;
  if(!ruler&&a.role&&lord)note('service',lord,1);
  if(!ruler&&!lord&&a.cityId)note('local',locals(a.cityId),1,a.cityId);
  if(s.career?.seatId===a.id)for(const id of s.career.friends)note('friend',id,2);
  function post(id:string){
    const unit=w.units.find(u=>u.id===id&&u.ownerId===realm),person=p.command.get(id);
    if(!unit||!person||!p.living(person))return;
    const city=unit.cityId;
    if(person!==self&&(!governs(w,a,city,access)||access&&!access(a.id,city,id)))return;
    // A career principal does not receive the employer's military reports.
    if(person===self&&a.factionId!==realm)return;
    return {person,city};
  }
  function peerAt(city:string){
    const stationed=w.units.filter(u=>u.cityId===city&&u.troopCount>0).sort((x,y)=>compare(x.id,y.id));
    for(const u of stationed){
      const q=post(u.id);
      if(q&&q.person!==self)return q.person;
    }
    return locals(city);
  }
  const reinforcements=new Map<string,string[]>();
  for(const e of events){
    const d=e.data as Data;
    if(!d||e.ledger!=='material'||e.kind!=='forceAdmitted'||d.weekIndex!==week||!d.targetUnitId)continue;
    const from=text(d.unitId),to=text(d.targetUnitId);
    if(from===to||!w.units.some(u=>u.id===from&&u.ownerId===a.factionId&&u.cityId===d.cityId)||
      !w.units.some(u=>u.id===to&&u.ownerId===a.factionId&&u.cityId===d.cityId))continue;
    reinforcements.set(to,[...reinforcements.get(to)??[],from]);
  }
  function helped(lead:string,helper:string){
    const front=post(lead),support=post(helper);
    if(!front||!support||front.person===support.person||front.city!==support.city)return;
    if(front.person===self)note('rescue',support.person,3,front.city);
    else if(support.person===self)note('rescue',front.person,3,front.city);
    else if(ruler)note('rescue',support.person,2,front.city,`，接应${name(p,front.person)}`);
  }
  for(const {kind,ledger,data} of events){
    const d=data as Data;
    if(!d||typeof d!=='object')continue;
    if(ledger==='authority'&&principal&&d.factionId===realm&&d.week===week&&d.seatId===principal.id){
      const before=text(d.previousId),after=text(d.personId);
      if(kind==='generalAppointed'){
        if(ruler){note('removed',before,-3);note('post',after,2);}
        if(lord&&self===before)note('removed',lord,-3);
        if(lord&&self===after)note('post',lord,2);
      }else if(kind==='ministerAppointed'||kind==='ministerDismissed'){
        if(ruler){note('dismiss',before,-3);note('appoint',after,2);}
        if(lord&&self===before)note('dismiss',lord,-3);
        if(lord&&self===after)note('appoint',lord,2);
      }
    }
    if(ledger==='relationship'&&d.factionId===realm&&
      ['mentorshipStarted','mentorshipCompleted','mentorshipInterrupted'].includes(kind)){
      const teacher=text(d.teacherId),student=text(d.studentId);
      if(!p.living(teacher)||!p.living(student)||student===teacher||!ruler&&self!==teacher&&self!==student)continue;
      const cause=kind==='mentorshipStarted'?'start':kind==='mentorshipCompleted'?'learn':'break';
      if((cause==='start'?d.startWeek:d.weekIndex)!==week)continue;
      const delta=cause==='learn'?3:cause==='start'?1:-2;
      note(cause,teacher,delta,'',`，授${name(p,student)}`);
      note(cause,student,delta,'',`，师从${name(p,teacher)}`);
    }
    if(ledger!=='material')continue;
    if(kind==='fed'||kind==='delivered'){
      const city=text(kind==='fed'?d.cityId:d.toCityId);
      if(!city||!governs(w,a,city,access))continue;
      if(kind==='fed'&&count(d.paid)&&count(d.need)&&d.paid<d.need)note('hunger',peerAt(city),-2,city,`，实付 ${d.paid}/${d.need}`);
      if(kind==='delivered'&&d.ownerId===a.factionId&&count(d.amount)&&d.amount>0)note('aid',peerAt(city),2,city,`，送达 ${d.amount} 粮`);
    }else if(kind==='battleRound'||kind==='battleResolved'){
      const facts=battleFacts(d);
      for(const {unitId,loss} of facts.losses){
        const q=post(unitId);
        if(!q)continue;
        note('fight',q.person===self?lord??locals(q.city):q.person,1,q.city,`，本部损失 ${loss}`);
        for(const id of reinforcements.get(unitId)??[])helped(unitId,id);
        if(unitId===d.attackerUnitId&&loss>0)for(const strike of facts.contributions){
          if(strike.loss>0&&strike.unitId!==unitId&&strike.unitId!==d.defenderUnitId)helped(unitId,strike.unitId);
        }
      }
    }else if(kind==='trained'||kind==='mustered'||kind==='unitExited'){
      const q=post(text(d.unitId));
      if(!q||kind==='mustered'&&(!count(d.persons)||!d.persons))continue;
      note(kind==='trained'?'drill':kind==='mustered'?'muster':'exit',q.person===self?lord??locals(q.city):q.person,
        kind==='unitExited'?-1:1,q.city);
    }
  }
}
function succession(state:BondsState,w:Frame,events:Notice[],a:Seat,realm:string|null,note:Note){
  const archives=new Map<string,string>();
  for(const e of events)if(e.kind==='lifeArchived'&&e.ledger==='relationship'){
    const d=e.data as Data;
    if(d?.characterId)archives.set(text(d.characterId),text(d.heirId));
  }
  for(const [id,heir] of archives)if(heir===a.characterId)note('gift',id,3);
  const prior=state.lords.find(l=>l.faction===realm);
  if(!prior||!archives.has(prior.owner))return;
  const current=w.seats.find(x=>x.id===prior.office&&x.role==='ruler'&&x.factionId===realm);
  if(!current||!events.some(e=>{
    const d=e.data as Data;
    return e.ledger==='authority'&&e.kind==='successionResolved'&&d?.officeId===prior.office&&d.successorId===(current.characterId??null);
  }))return;
  if(current.id===a.id)note('inherit',prior.owner,1);
  else if(a.role){
    note('loss',prior.owner,2);
    if(current.characterId)note('succession',current.characterId,1);
  }
}

// Both preview and W0 re-evaluate this table. No scheduled death, future
// appointment or pending order is a trigger. Every option is a life effect.
type Path='virtue'|'martial'|'civil'|'risk'|'trade';
const paths={virtue:'德',martial:'武',civil:'文',risk:'险',trade:'利'};
function choice(optionId:string,label:string,delta:number,fame:number,path:Path,then=''){
  return {optionId,label,delta,fame,path,then};
}
function stories(s:LifeState,w:Frame,a:Seat,p:People,b:Book,week:number,access?:Context['states']['worksAccess']){
  const rows:{eventId:string; title:string; source:string; week:number; peer:string; city:string;
    options:(ReturnType<typeof choice> & {effect:string})[]}[]=[];
  const era=s.era!,realm=employer(s,a),ruler=a.role==='ruler';
  const visible=(city:string)=>!city||governs(w,a,city,access);
  const facts=b.facts.filter(f=>f.week<week&&(['local','paid'].includes(f.cause)||visible(f.city))&&(f.peer===locals(f.city)||p.living(f.peer)||
    ['loss','inherit','gift'].includes(f.cause))).sort((x,y)=>y.week-x.week||compare(x.peer,y.peer)||compare(x.city,y.city));
  const find=(cause:Cause,city?:string,peer?:string)=>facts.find(f=>f.cause===cause&&
    (city===undefined||f.city===city)&&(peer===undefined||f.peer===peer));
  const latest=(causes:Cause[],city?:string)=>facts.find(f=>causes.includes(f.cause)&&(city===undefined||f.city===city));
  const decided=(id:string)=>b.decisions.find(d=>d.eventId===id);
  const affinity=(peer:string)=>b.ties.find(t=>t.peer===peer)?.score??0;
  function offer(eventId:string,title:string,f:Fact|undefined,options:ReturnType<typeof choice>[],prior?:Decision){
    if(!f||decided(eventId)||prior&&f.week<prior.week)return;
    const peer=f.peer,who=name(p,peer),score=affinity(peer);
    const source=(prior?`第 ${prior.week+1} 周「${prior.label}」后，`:'')+f.source;
    rows.push({eventId,title,source,week:f.week,peer,city:f.city,options:options.map(o=>{
      const next=Math.max(-10,Math.min(10,score+o.delta));
      const effect=`${who} ${signed(score)} → ${signed(next)}，名望 +${o.fame}，${paths[o.path]}途履历 +1。${o.then}`;
      return {...o,effect};
    })});
  }
  const governsHere=(city:string)=>governs(w,a,city,access);
  // 184 黄巾剧本中许昌为颍川落点。只有当事一方的在任者能以本城凭单起事。
  if(era.startYear===184&&realm==='f609'&&governsHere('c21')){
    const crisis=latest(['fight','hunger'],'c21')??find('aid','c21');
    const vow=decided('yingchuan');
    if(era.year===184)offer('yingchuan','颍川黄巾 · 许昌求援',crisis,[
      choice('supply','许诺接济',2,1,'virtue','此后须有新一批粮送抵许昌。'),
      choice('arms','以守军为先',-1,3,'martial','此后须在许昌实募或整训。')]);
    if(vow){
      if(vow.optionId==='supply')offer('yingReturn','颍川 · 粮车践约',find('aid','c21'),[
        choice('share','将功归于守军',3,2,'virtue'),choice('claim','独领转输之功',-2,5,'trade')],vow);
      else offer('yingReturn','颍川 · 整军复命',latest(['drill','muster'],'c21'),[
        choice('stand','为守将作保',2,2,'martial'),choice('inspect','严核军册',-1,4,'civil')],vow);
    }
  }
  // The pledge concerns teaching or service, NOT ownership of a post or an heirloom.
  const lord=w.seats.find(x=>x.role==='ruler'&&x.factionId===realm)?.characterId;
  if(era.startYear===184&&realm==='f609'&&lord==='609'&&p.living(lord)){
    const charge=ruler?facts.find(f=>['learn','rescue','appoint','post','aid','fight'].includes(f.cause)&&p.living(f.peer)&&affinity(f.peer)>0):
      find('service',undefined,lord);
    if(charge&&affinity(charge.peer)>0)offer('zhang','张角托付 · 太平道去留',charge,[
      choice('teach',ruler?'托以传习':'愿传所学',2,1,'virtue',ruler?'此人结业或授徒后可续议。':'丧主后可续传旧学。'),
      choice('guard',ruler?'属以守众':'愿护乡里',-1,3,'martial',ruler?'此人再战后可续议。':'丧主后可为故主护众。')]);
    const vow=decided('zhang');
    if(vow&&ruler)offer('zhangReturn','太平道 · 复验所托',find(vow.optionId==='teach'?'learn':'fight',undefined,vow.peer),[
      choice('credit','表其践诺',3,2,'virtue'),choice('separate','各行其志',-2,4,'risk')],vow);
  }
  const mourning=find('loss')??find('inherit'),gift=find('gift');
  if(mourning){
    const vow=decided('zhang');
    const zhang=mourning.peer==='609'&&era.startYear===184;
    const next=find('succession');
    const basis=next&&next.week===mourning.week?{...next,source:`${mourning.source}，${next.source}`}:mourning;
    const options=[choice('keep','追记旧政',2,1,'civil','下次任命或差事办妥可议旧制。'),choice('change','另立纲纪',-2,3,'risk')];
    if(zhang&&vow?.peer==='609')options.push(vow.optionId==='teach'?choice('continue','践约传习旧学',3,5,'virtue'):
      choice('protect','践约护持旧众',2,5,'martial'));
    offer(`mourning.${mourning.peer}`,zhang?'张角身后 · 黄巾旧众':'故主身后',basis,options,zhang?vow:undefined);
    const policy=decided(`mourning.${mourning.peer}`);
    if(policy?.optionId==='keep')offer(`legacy.${mourning.peer}`,'新朝 · 旧政再议',ruler?find('appoint'):find('paid'),[
      choice('restore','申明旧约',2,3,'civil'),choice('adapt','因时变通',-1,4,'trade')],policy);
  }
  if(gift)offer(`gift.${gift.peer}`,'故人遗托',gift,[choice('honor','著录遗志',2,2,'virtue'),choice('leave','封存旧事',-1,3,'civil')]);
  if(era.startYear===184&&governsHere('c24')){
    const peril=[latest(['hunger','fight'],'c24'),mourning?.peer==='132'?mourning:undefined].filter(f=>!!f).sort((x,y)=>y.week-x.week)[0];
    const crisis=decided('luoyang');
    if(era.year>=189&&realm==='f132')offer('luoyang','洛阳危局 · 京师何去',peril&&
      (peril.week>=4*((189-era.startYear)*12+1-era.startMonth))?peril:undefined,[
      choice('court','倚重朝臣',2,1,'civil','其后须实授重臣。'),choice('army','倚重宿卫',-1,3,'martial','其后须在洛阳实募或整训。')]);
    if(crisis){
      const court=crisis.optionId==='court';
      const witness=court?find('appoint'):latest(['drill','muster'],'c24');
      if(witness&&affinity(witness.peer)>0)offer('courtReturn',court?'洛阳 · 台阁议政':'洛阳 · 宿卫议功',witness,[
        choice('trust','相与共事',3,3,'virtue'),choice('check','分其声势',-3,5,'risk')],crisis);
    }
  }
  const aid=find('aid'),short=find('hunger');
  if(short&&governsHere(short.city)){
    offer('hunger','仓廪之责',short,[choice('own','引咎求援',2,1,'virtue','再得援粮可答谢。'),choice('blame','追究失供',-2,3,'civil')]);
    const vow=decided('hunger');
    if(vow?.optionId==='own'&&governsHere(vow.city))offer('thanks','援粮有报',find('aid',vow.city),[
      choice('record','立簿记功',2,3,'civil'),choice('repay','结为粮道之交',3,2,'trade')],vow);
  }else if(aid&&governsHere(aid.city))offer('aid','粮道初通',aid,[choice('thank','答谢守方',2,1,'virtue'),choice('audit','先核簿书',-1,3,'trade')]);
  const graduate=find('learn'),rescue=find('rescue');
  if(graduate)offer('school','师门之义',graduate,[choice('honor','推重师门',2,1,'virtue','再有同人军功可合传。'),choice('free','自立门户',-2,3,'risk')]);
  if(rescue){
    const options=[choice('share','同记其功',2,2,'virtue'),choice('claim','独任战名',-3,4,'martial')];
    const school=decided('school');
    if(school?.peer===rescue.peer&&school.optionId==='honor'&&rescue.week>=school.week&&affinity(rescue.peer)>=4)
      options.push(choice('lineage','录师门同战之功',3,6,'civil'));
    offer('rescue','战阵相救',rescue,options);
  }
  const lost=latest(['removed','dismiss']);
  if(lost)offer('dismissal',ruler?'罢任之后':'失任之后',lost,[choice('mend',ruler?'致书宽解':'再陈旧功',3,1,'virtue','若重获任用，可重修旧好。'),
    choice('sever','断绝旧谊',-3,4,'risk')]);
  const mend=decided('dismissal');
  const appointments=facts.filter(post=>(post.cause==='appoint'||post.cause==='post')&&affinity(post.peer)>0&&
    !facts.some(f=>(f.cause==='dismiss'||f.cause==='removed')&&f.peer===post.peer&&f.week>=post.week));
  // An unrelated appointment in the same week must not consume the recall.
  const recalled=mend&&appointments.find(post=>post.peer===mend.peer&&post.week>=mend.week);
  const appointment=recalled??appointments[0];
  if(appointment){
    const options=[choice('back','以私谊相许',2,1,'virtue'),choice('rules','以公议为先',-1,3,'civil')];
    if(recalled&&mend?.optionId==='mend')options.push(choice('renew','重修旧好',3,5,'civil'));
    offer(recalled?'recalled':'office','用人之道',appointment,options,recalled?mend:undefined);
  }
  if(!ruler){
    const start=lord&&a.role?find('service',undefined,lord):find('local',a.cityId);
    offer('roots',lord?'初事人主':'立足乡里',start,[choice('people','为乡人请命',2,1,'virtue','其后须办妥一件差事。'),
      choice('seek','访求知己',-1,2,'trade','其后须亲自结交一人。')]);
    const plan=decided('roots');
    if(plan)offer('rootsReturn',plan.optionId==='people'?'践行乡约':'知交相许',find(plan.optionId==='people'?'paid':'friend'),[
      choice('share','互为声援',3,2,'virtue'),choice('alone','独行求名',-2,4,'risk')],plan);
  }
  return rows;
}

function answer(s:LifeState,ctx:Context,i:Action,out:Result<LifeState>){
  const {world:w,actor:a,weekIndex:week}=ctx;
  if(!s.era||!s.bonds||ctx.phase!=='W0'||!a||i.kind!=='act'||i.domain!=='life'||i.action!=='story'||i.weekIndex!==week||
    i.seatId!==a.id||!i.args||Object.keys(i.args).length!==2||!Object.hasOwn(i.args,'eventId')||!Object.hasOwn(i.args,'optionId')||
    !a.characterId||ctx.states.suspended?.(a.id,a.characterId))return 'unavailable';
  const p=roster(s.era),l=owner(s,w,a,p);
  if(!l)return 'unavailable';
  const b=book(s.bonds,a);
  const event=stories(s,w,a,p,b,week,ctx.states.worksAccess).find(e=>e.eventId===i.args.eventId);
  const option=event?.options.find(o=>o.optionId===i.args.optionId);
  if(!event||!option)return 'unavailable';
  const {eventId,peer,city,title,source}=event,{optionId,label,delta,fame,path,effect}=option;
  const flag=`story.${eventId}.${optionId}`,sourceEventId=`story.${l.id}.${eventId}`;
  if(l.facts.some(f=>f.sourceEventId===sourceEventId)||!Number.isSafeInteger(l.fame+fame))return 'unavailable';
  const decision={eventId,optionId,peer,city,week,title,label,source:`第 ${event.week+1} 周 · ${source}`,effect};
  const ties=change(b,{peer,city,week,source:`${title} · ${label}`},delta);
  s.bonds=save(s.bonds,{...b,ties,decisions:[...b.decisions,decision]});
  s.lives=s.lives.with(s.lives.indexOf(l),{...l,fame:l.fame+fame,flags:[...l.flags,flag],
    facts:[...l.facts,{seasonId:Math.floor(week/12),path,sourceEventId}]});
  out.events.push({ledger:'relationship',kind:'storyChosen',data:{seatId:a.id,characterId:l.id,intentId:i.intentId,
    eventId,optionId,sourceEventId,week,peer,source:decision.source,fame,path,flag}});
}

export function bondsStep(s:LifeState,ctx:Context,i:Action|null,out:Result<LifeState>):string|undefined {
  if(i)return answer(s,ctx,i,out);
  const {world:w,weekIndex:week,phase}=ctx;
  if(!s.bonds||!s.era||ctx.actor||phase!=='W5'&&phase!=='C1'&&phase!=='C6')return;
  // Each automatic step sees a complete, already-settled receipt batch. The
  // monotone cursor also closes empty batches and survives save / restore.
  const last=week*3+(phase==='W5'?0:phase==='C1'?1:2);
  if(last<=s.bonds.last)return;
  const p=roster(s.era),events=[...new Set([...ctx.events,...out.events])];
  let next={...s.bonds,last};
  for(const a of w.seats.toSorted((x,y)=>compare(x.id,y.id))){
    if(!owner(s,w,a,p))continue;
    const b=book(next,a),{note,finish}=recorder(b,p,week);
    if(phase==='W5')weekly(s,ctx,events,a,p,note);
    if(phase==='C1'){
      succession(next,w,events,a,employer(s,a),note);
      for(const e of events)if(e.kind==='careerPaid'&&e.ledger==='material'){
        const d=e.data as Data;
        if(d?.characterId===a.characterId&&text(d.cityId)&&count(d.amount)&&d.amount>0)note('paid',locals(text(d.cityId)),2,text(d.cityId));
      }
    }
    const result=finish();
    if(result!==b)next=save(next,result);
  }
  s.bonds=phase==='C6'?{...next,lords:rulers(w)}:next;
}

function project(s:LifeState,w:Frame,a:Seat,p:People,b:Book,fame:number){
  const ties=b.ties.filter(t=>!t.city||t.peer===locals(a.cityId??'')||governs(w,a,t.city))
    .sort((x,y)=>y.week-x.week||compare(x.peer,y.peer)).map(({peer,score,week,source,city})=>
      ({name:name(p,peer),score,week,source,...(city?{cityId:city}:{})}));
  const events=stories(s,w,a,p,b,w.weekIndex).map(({eventId,title,source,week,options})=>({eventId,title,source,week,
    options:options.map(({optionId,label,effect})=>({optionId,label,effect}))}));
  const decisions=b.decisions.toReversed().map(({week,title,label,source,effect})=>({week,title,label,source,effect}));
  return {ties,fame,events,decisions};
}
type BondsView=ReturnType<typeof project>;
export function bondsView(s:LifeState,w:Frame,seat:Seat):BondsView|undefined {
  if(!s.bonds||!s.era)return;
  const p=roster(s.era),l=owner(s,w,seat,p);
  if(!l)return;
  return project(s,w,seat,p,book(s.bonds,seat),l.fame);
}
