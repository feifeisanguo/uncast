import {expect,test} from 'bun:test';
import type {Action,Context,Frame} from '../protocol/domain.ts';
import {briefing,type Briefing} from '../engine/core/briefing.ts';
import {canonical,deepFreeze} from '../engine/core/canonical.ts';
import {createWorld} from '../engine/core/kernel.ts';
import type {LifeState} from '../engine/rules/life.ts';
import {beginMentorship,mentor,mentorView,trainedTalent,type MentorshipState} from '../engine/rules/mentorship.ts';
import {recoverCommand} from '../engine/rules/tactics.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {mentorOrders,mentorReport} from '../simulator/dynasty/mentorship.ts';
import type {Add} from '../simulator/dynasty/orders.ts';
import {loadRuleset} from '../simulator/loader.ts';
import type {MentorshipView} from '../web/mentorship.ts';

const digest=(text:string)=>Bun.SHA256.hash(text,'hex');
const rules=await loadRuleset('.','historical',digest);
const seatId='f609',teacherUnitId='army.c6',studentUnitId='army.c21';
const session=createWorld(chronicle(rules,[seatId]).script,rules,digest);
const initial=deepFreeze(beginMentorship(rules.register!));
const head={seatId,weekIndex:0,sequence:0,intentId:'lesson'};
const order:Action={...head,kind:'act',domain:'life',action:'mentor',args:{teacherUnitId,studentUnitId}};

function setup(together=true) {
  const world:Frame=structuredClone(session.state);
  const era=structuredClone((session.state.domains.life as LifeState).era!);
  const unit=(id:string)=>world.units.find(u=>u.id===id)!;
  const seat=world.seats.find(s=>s.id===seatId)!;
  if(together)unit(studentUnitId).cityId='c6';
  const ctx:Context={world,phase:'W0',weekIndex:0,actor:seat,lockedIds:[],besiegedIds:[],hungryIds:[],orders:[],events:[],states:{}};
  const run=(state:MentorshipState,weekIndex:number)=>mentor(state,{...ctx,phase:'W5',weekIndex,actor:null},null,era);
  function view(state:MentorshipState,units=world.units) {
    return mentorView(state,era,{units,seats:[seat]} as Frame,seat) as Omit<MentorshipView,'moves'>;
  }
  function brief(state:MentorshipState):Briefing {
    const b=briefing(session,seatId);
    const units=b.units.map(row=>({...row,unit:unit(row.unit.id)}));
    return {...b,units,view:{...b.view,domains:{life:{mentorship:view(state,units.map(row=>row.unit))}}}};
  }
  return {world,era,ctx,unit,seat,run,view,brief};
}

function alternatives(b:Briefing) {
  const rows:Parameters<Add>[]=[];
  mentorOrders(b,(...args)=>rows.push(args));
  return rows;
}

test('张角传波才：真实名册、跨周结业、有效统率进入指挥恢复，重放不叠加',()=>{
  const h=setup();
  const original=canonical(initial),base=trainedTalent(initial,'764')!;
  expect(base).toEqual({leadership:74,skill:null,technique:null});
  expect(trainedTalent(initial,'constructor')).toBeUndefined();
  const start=mentor(initial,deepFreeze(h.ctx),order,deepFreeze(h.era));
  expect(start.events.map(e=>e.kind)).toEqual(['mentorshipStarted']);
  expect(h.run(deepFreeze(start.state),0).state).toBe(start.state);
  expect(h.view(start.state).courses).toEqual([{teacherUnitId,studentUnitId,startWeek:0}]);
  expect(trainedTalent(start.state,'764')).toEqual(base);
  const done=h.run(start.state,1);
  expect(done.events.map(e=>e.kind)).toEqual(['mentorshipCompleted']);
  expect(h.run(JSON.parse(canonical(start.state)),1)).toEqual(done);
  const trained=trainedTalent(done.state,'764')!;
  expect(trained).toEqual({leadership:78,skill:'文化',technique:'太平要术'});
  expect(recoverCommand({command:30,...trained})).toBeGreaterThan(recoverCommand({command:30,...base}));
  expect(h.view(done.state).commanders.find(p=>p.personId==='764')).toMatchObject({
    name:'波才',teacherUnitId,completedWeek:1,teachableSkill:'训练',tactic:'枪兵速攻阵',...trained});
  expect(h.run(done.state,1)).toEqual({state:done.state,events:[]});
  expect(mentor(done.state,h.ctx,order,h.era).reject).toBeTruthy();
  expect(canonical(initial)).toBe(original);
});

test('授权闭合：伪造授予、旧席、异城、异军、未登场、无将、无兵、交战及并课均不花授业资格',()=>{
  const h=setup();
  const reject=(ctx:Context,i:Action=order,state=initial)=>{
    const result=mentor(state,ctx,i,h.era);
    expect(result.reject).toBeTruthy();expect(result.state).toBe(state);expect(result.events).toEqual([]);
  };
  for(const i of [{...order,action:'train'},{...order,weekIndex:1},{...order,seatId:'f132'},
    {...order,args:{...order.args,skill:'鬼谋'}},{...order,args:{teacherUnitId,studentUnitId:teacherUnitId}}])reject(h.ctx,i);
  reject({...h.ctx,phase:'W5'});reject({...h.ctx,actor:null});
  reject({...h.ctx,actor:{...h.seat,characterId:'132'}});
  reject({...h.ctx,lockedIds:[studentUnitId]});
  const student=h.unit(studentUnitId);
  student.cityId='c21';reject(h.ctx);student.cityId='c6';
  student.ownerId='f132';reject(h.ctx);student.ownerId=seatId;
  student.troopCount=0;reject(h.ctx);student.troopCount=1;
  const post=h.era.commanders.find(p=>p.unitId===studentUnitId)!;
  for(const personId of ['187',null,'609','10001']) {post.personId=personId;reject(h.ctx);}
  post.personId='764';h.unit('army.c7').cityId='c6';
  const active=mentor(initial,h.ctx,order,h.era).state;
  for(const id of [studentUnitId,teacherUnitId]) {
    reject(h.ctx,{...order,args:{teacherUnitId:id,studentUnitId:'army.c7'}},active);
    reject(h.ctx,{...order,args:{teacherUnitId:'army.c7',studentUnitId:id}},active);
  }
});

test('每周末复核双人双岗和原驻地；死亡、继任、调离、出征或失兵中断且不转授',()=>{
  for(const reason of ['death','replacement','move','both','owner','locked','empty']) {
    const h=setup(),start=mentor(initial,h.ctx,order,h.era).state;
    const student=h.unit(studentUnitId);
    if(reason==='death')h.era.records.push({personId:'609',year:184,month:2,cause:'死因不详',successorId:null});
    if(reason==='replacement')h.era.commanders.find(p=>p.unitId===studentUnitId)!.personId='238';
    if(reason==='move'||reason==='both')student.cityId='c7';
    if(reason==='both')h.unit(teacherUnitId).cityId='c7';
    if(reason==='owner')student.ownerId='f132';
    if(reason==='locked')h.ctx.lockedIds=[teacherUnitId];
    if(reason==='empty')student.troopCount=0;
    const result=h.run(deepFreeze(start),reason==='locked'?0:1);
    expect(result.events.map(e=>e.kind)).toEqual(['mentorshipInterrupted']);
    expect(result.state.courses).toEqual([]);
    expect(h.run(result.state,2).events).toEqual([]);
    for(const id of ['764','238'])expect(trainedTalent(result.state,id)).toEqual(trainedTalent(initial,id));
    if(reason==='death')expect(h.view(result.state).commanders.find(p=>p.personId==='764')?.interruptedWeek).toBe(1);
  }
});

test('视图只读本席双切片，隐去不可见师长与未来名册，已学能力随人保留',()=>{
  const h=setup(),start=mentor(initial,h.ctx,order,h.era).state;
  expect(mentorView(start,h.era,h.world,{...h.seat,characterId:'132'})).toEqual({commanders:[],courses:[]});
  const units=[h.unit(studentUnitId),h.unit('army.c18')];
  expect(h.view(start,units).courses).toHaveLength(0);
  const done=h.run(start,1).state,view=h.view(done,units);
  expect(view.commanders.map(p=>p.personId)).toEqual(['764']);
  expect(view.commanders[0]).toMatchObject({teacherUnitId:null,skill:'文化',technique:'太平要术'});
  expect(canonical(view)).not.toMatch(/张角|曹操|army\.c6|endMonth|deathYear/);
  view.commanders[0]!.leadership=1;expect(trainedTalent(done,'764')?.leadership).toBe(78);
  h.era.commanders.find(p=>p.unitId===teacherUnitId)!.personId='187';
  const before=h.view(done);
  expect(before.commanders.some(p=>p.personId==='187')).toBe(false);
  h.era.pool.find(p=>p.id==='187')!.name='未登场测试';
  expect(h.view(done)).toEqual(before);
});

test('宿主：首周只建议可达移驻，周令仅给同驻空闲者，传入的只有两部编号',()=>{
  const opening=setup(false).brief(initial);
  expect(alternatives(opening)).toHaveLength(0);
  const advice=mentorReport(opening).mentorship!.moves.find(m=>m.toCityId==='c6')!;
  const from=opening.units.find(row=>row.unit.id===advice.unitId)!.unit.cityId;
  expect(opening.quote(from,'c6')).toBeTruthy();expect(advice.partnerUnitId).toBe(teacherUnitId);
  expect(mentorReport({...opening,quote:()=>undefined}).mentorship!.moves).toEqual([]);
  const h=setup(),b=h.brief(initial),offers=alternatives(b);
  expect(offers).toHaveLength(2);
  const [choice,issue]=offers.find(([c])=>c.unit===studentUnitId)!;
  expect(choice).toMatchObject({group:'授业',city:'c6',name:'波才 师从 张角'});
  expect(choice.hint).toContain('太平要术');expect(issue(head,0)).toEqual(order);
  b.units.find(row=>row.unit.id===teacherUnitId)!.locked=true;
  expect(alternatives(b)).toEqual([]);
  expect(alternatives(h.brief(mentor(initial,h.ctx,order,h.era).state))).toEqual([]);
  const ordinary={...b,view:{...b.view,domains:{life:{}}}};
  expect(mentorReport(ordinary)).toEqual({});expect(alternatives(ordinary)).toEqual([]);
});
