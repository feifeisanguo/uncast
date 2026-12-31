import {expect,test} from 'bun:test';
import type {Action,Context,Frame} from '../protocol/domain.ts';
import {canonical,deepFreeze} from '../engine/core/canonical.ts';
import {advanceBy,createWorld,enqueue,project,restore,save,schedule} from '../engine/core/kernel.ts';
import {domainInputs} from '../engine/core/queries.ts';
import {appoint,appointmentRecords,appointmentView} from '../engine/rules/appointments.ts';
import type {LifeState} from '../engine/rules/life.ts';
import {mentor} from '../engine/rules/mentorship.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {loadRuleset} from '../simulator/loader.ts';

const digest=(text:string)=>Bun.SHA256.hash(text,'hex');
const rules=await loadRuleset('.','historical',digest),seatId='f609',unitId='army.c6',other='army.c21';
const session=createWorld(chronicle(rules,[seatId]).script,rules,digest);
const order:Action={kind:'act',domain:'life',action:'appointGeneral',intentId:'post',sequence:1,weekIndex:0,seatId,
  args:{unitId,personId:'958'}};
function setup(){
  const world=structuredClone(session.state),life=world.domains.life as LifeState,era=life.era!;
  const actor=world.seats.find(s=>s.id===seatId)!;
  const ctx:Context={phase:'W0',weekIndex:0,world,actor,lockedIds:[],hungryIds:[],besiegedIds:[],events:[],orders:[],states:{}};
  const view=(state=era,weekIndex=0)=>appointmentView(state,{seats:world.seats,cities:world.cities,controls:world.controls,
    units:world.units.filter(u=>u.ownerId===actor.factionId),weekIndex} as Frame,actor);
  return {world,life,era,actor,ctx,view};
}

test('黄巾九军：公开事实、原始亲和、局部差异；每个投影人选均可独立任命',()=>{
  const {world,era,ctx,view}=setup(),rows=view();
  expect(rows).toHaveLength(27);
  expect(new Set(rows.map(p=>p.name)).size).toBeGreaterThan(9);
  for(const group of Map.groupBy(rows,p=>p.unitId).values()){
    expect(new Set(group.map(p=>p.name)).size).toBe(3);
    expect(group[0]).toEqual({unitId:group[0]!.unitId,personId:'958',name:'刘辟',leadership:70,politics:34});
  }
  world.units.reverse();world.seats.reverse();era.pool.reverse();era.commanders.reverse();
  for(const p of era.pool){p.end=184;p.endMonth=2;if(p.entry>184)p.name='未来';}
  expect(view()).toEqual(rows);
  deepFreeze(ctx);
  for(const {unitId,personId} of rows){
    const result=appoint(era,ctx,{...order,args:{unitId,personId}});
    expect(result.era.commanders.find(c=>c.unitId===unitId)?.personId).toBe(personId);
    expect(result.events.map(e=>e.kind)).toEqual(['generalAppointed']);
  }
  expect(view()).toEqual(rows);
});

test('非主公、旧席、越权、三权分离、锁军、无在列军籍和伪造参数均零写',()=>{
  const {era,ctx,world,actor}=setup();
  function reject(c:Context=ctx,i:Action=order){
    const r=appoint(era,c,i);expect(r.reject).toBeTruthy();expect(r.era).toBe(era);expect(r.events).toEqual([]);
  }
  for(const i of [{...order,action:'mentor'},{...order,weekIndex:1},{...order,seatId:'f132'},
    {...order,args:{unitId,personId:958}},{...order,args:{unitId:6,personId:'958'}},{...order,args:{...order.args,name:'刘辟'}},
    ...['609','764','187','999999'].map(personId=>({...order,args:{unitId,personId}}))])reject(ctx,i);
  reject({...ctx,phase:'W5'});reject({...ctx,actor:null});reject({...ctx,lockedIds:[unitId]});
  reject({...ctx,actor:{...actor,characterId:'132'}});reject({...ctx,states:{suspended:()=>true}});
  reject({...ctx,states:{worksAccess:()=>false}});
  actor.role='general';reject();actor.role='ruler';
  const control=world.controls.find(c=>c.cityId==='c6')!;
  for(const k of ['legalOwnerId','administrationId','militaryControlId'] as const){control[k]='f132';reject();control[k]=seatId;}
  const unit=world.units.find(u=>u.id===unitId)!;
  unit.ownerId='f132';reject();unit.ownerId=seatId;
  const roster=world.rosters.find(r=>r.unitId===unitId)!;
  roster.cohorts[0]!.status='wounded';reject();unit.troopCount=0;reject();world.rosters=[];reject();
});

test('同名、他席（包括挂起）、已故及同周卸任者均不再举；次周与次月分别解锁',()=>{
  const {era,ctx,view,world}=setup();
  const p=era.pool.find(x=>x.id==='958')!;
  era.pool.push({...p,id:'9999'});
  const seat=world.seats.find(s=>s.id==='f132')!;
  seat.characterId='9999';seat.weeklyActionLimit=0;
  expect(view().some(x=>x.name===p.name)).toBe(false);
  seat.characterId='132';era.pool.pop();
  era.records.push({personId:'958',year:184,month:2,cause:'病故',successorId:null});
  expect(view().some(x=>x.personId==='958')).toBe(false);expect(appoint(era,ctx,order).era).toBe(era);
  era.records=[];
  const first=appoint(era,ctx,{...order,args:{unitId:other,personId:'958'}}).era;
  for(const personId of ['764','958']){
    expect(view(first).some(p=>p.personId===personId)).toBe(false);
    const result=appoint(first,ctx,{...order,args:{unitId,personId}});
    expect(result.era).toBe(first);expect(result.events).toEqual([]);expect(result.reject).toBeTruthy();
  }
  expect(view(first,1).some(p=>p.personId==='764')).toBe(true);
  expect(view(first,3).some(p=>p.unitId===other)).toBe(false);
  const again={...order,weekIndex:3,args:{unitId:other,personId:'764'}};
  expect(appoint(first,{...ctx,weekIndex:3},again).era).toBe(first);
  expect(appoint(first,{...ctx,weekIndex:4},{...again,weekIndex:4}).reject).toBeUndefined();
});

test('换将改变实际战术统率，旧主仍为张角，原授业中断而不转授',()=>{
  const {ctx,world,life,era,actor}=setup();
  world.units.find(u=>u.id===other)!.cityId='c6';
  const course=mentor(life.mentorship!,ctx,{...order,action:'mentor',args:{teacherUnitId:unitId,studentUnitId:other}},era).state;
  const next=appoint(era,ctx,order).era;
  const stat=(state:typeof era)=>domainInputs('tactics',{life:{...life,era:state}},
    {catalog:rules.gameplay!.tactics,rosters:world.rosters},[]).tacticalProfile!(unitId)?.leadership;
  expect(stat(era)).toBe(87);expect(stat(next)).toBe(70);expect(actor.characterId).toBe('609');
  const end=mentor(course,{...ctx,phase:'W5',actor:null,weekIndex:1},null,next);
  expect(end.events.map(e=>e.kind)).toEqual(['mentorshipInterrupted']);expect(end.state.trained).toEqual({});
});

test('本势力最近十二项倒序，投影脱离原对象，空缺也可补任',()=>{
  const {era,ctx,view,actor,world}=setup();
  era.commanders.find(c=>c.unitId===unitId)!.personId=null;
  let state=era;
  for(let week=0;week<=48;week+=4){
    const {personId}=view(state,week).find(p=>p.unitId===unitId)!;
    state=appoint(state,{...ctx,weekIndex:week},{...order,weekIndex:week,args:{unitId,personId}}).era;
    if(!week)expect(appointmentRecords(state,actor)[0]?.previousId).toBeNull();
  }
  const rows=appointmentRecords(state,actor);
  expect(rows.map(p=>p.week)).toEqual([48,44,40,36,32,28,24,20,16,12,8,4]);
  rows[0]!.week=1;expect(appointmentRecords(state,actor)[0]?.week).toBe(48);
  expect(appointmentRecords(state,world.seats.find(s=>s.id==='f132')!)).toEqual([]);
});

test('W0 同人争聘只扣一次，反序、重复、存档重放一致，批内竞争整批回滚',()=>{
  const rival={...order,intentId:'second',sequence:2,args:{...order.args,unitId:other}};
  const run=(orders:Action[])=>advanceBy(enqueue(session,orders,digest),schedule.indexOf('W6')+1,digest);
  const empty=run([]),one=run([rival,order,order]),batch=run([order,rival].map(i=>({...i,batchId:'pair'})));
  expect(one.commits).toEqual(run([order,rival]).commits);
  const before=project(empty,seatId),after=project(one,seatId);
  expect(after.remaining).toBe(before.remaining-1);
  expect(after.domains.life).toMatchObject({characterId:'609',postings:[{unitId,personId:'958',previousId:'609',week:0}]});
  expect(project(batch,seatId).remaining).toBe(before.remaining);
  expect(project(batch,seatId).domains.life).toEqual(before.domains.life);
  expect(canonical(project(restore(JSON.parse(canonical(save(one,digest))),rules,digest),seatId))).toBe(canonical(after));
});
