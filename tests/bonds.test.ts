import {expect,test} from 'bun:test';
import {canonical,deepFreeze} from '../engine/core/canonical.ts';
import type {Briefing} from '../engine/core/briefing.ts';
import {initControls} from '../engine/rules/conquest.ts';
import {initializeEraLife,life} from '../engine/rules/life.ts';
import {bondsStep,bondsView,initializeBonds} from '../engine/rules/bonds.ts';
import {initializeCareer} from '../engine/rules/career.ts';
import type {Action,Context,Frame,Notice} from '../protocol/domain.ts';
import type {Intent} from '../protocol/model.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {bondsOrders} from '../simulator/dynasty/bonds.ts';
import {loadRuleset} from '../simulator/loader.ts';

const rules=await loadRuleset('.','historical',t=>Bun.SHA256.hash(t,'hex'));
const material=(kind:string,data:unknown):Notice=>({ledger:'material',kind,data});
const authority=(kind:string,data:unknown):Notice=>({ledger:'authority',kind,data});
const grain=(amount:number)=>material('delivered',{toCityId:'c21',ownerId:'f609',amount});
function setup(id='f609'){
  const {genesis}=chronicle(rules,[id]).script;
  const w:Frame={...structuredClone(genesis),weekIndex:0,rosters:[],letters:{},remaining:[],controls:initControls(genesis.cities)};
  const a=w.seats.find(x=>x.id===id)!;
  const state=life.init(w);
  initializeEraLife(state,w,rules.scenario!,rules.register!,rules.era!.months);
  initializeCareer(state,w);initializeBonds(state,w);
  const context=(phase:Context['phase'],weekIndex:number,events:Notice[]=[]):Context=>({phase,weekIndex,world:w,
    events,actor:phase==='W0'?a:null,lockedIds:[],besiegedIds:[],hungryIds:[],orders:[],states:{paths:rules.gameplay!.paths!}});
  const h={w,a,state,context,
    view:()=>bondsView(h.state,w,a)!,
    tick(week:number,events:Notice[],phase:Context['phase']='W5'){
      const next={...deepFreeze(h.state)};
      bondsStep(next,context(phase,week,events),null,{state:next,events:[]});
      h.state=next;w.weekIndex=week+1;
    },
    choose(eventId:string,optionId:string,intentId=`order.${eventId}`){
      const i:Action={kind:'act',seatId:id,weekIndex:w.weekIndex,sequence:1,intentId,domain:'life',action:'story',args:{eventId,optionId}};
      const out=life.apply(deepFreeze(h.state),context('W0',w.weekIndex),i);
      h.state=out.state;return out;
    },
  };
  return h;
}

test('颍川：欠付与实收分开，领诺前的旧粮不能践约；拒绝零写、重演不重复入账',()=>{
  const h=setup();
  h.tick(0,[grain(2),material('fed',{cityId:'c21',need:8,paid:1}),grain(2)]);
  const old=h.state;
  expect(h.view().events.find(e=>e.eventId==='yingchuan')?.source).toContain('1/8');
  expect(h.choose('yingchuan','invented').reject).toBe('unavailable');expect(h.state).toBe(old);
  expect(h.choose('yingchuan','supply').reject).toBeUndefined();
  expect(h.choose('yingchuan','supply').events).toEqual([]);
  expect(h.choose('yingchuan','arms','other').reject).toBe('unavailable');
  const person=h.state.lives.find(l=>l.id==='609')!;
  expect(person.fame).toBe(1);expect(person.flags).toContain('story.yingchuan.supply');
  expect(person.facts).toContainEqual({seasonId:0,path:'virtue',sourceEventId:'story.609.yingchuan'});
  expect(h.view().events.some(e=>e.eventId==='yingReturn')).toBeFalse();
  h.tick(1,[grain(0),material('trained',{unitId:'army.c21',paid:5})]);
  expect(h.view().events.some(e=>e.eventId==='yingReturn')).toBeFalse();
  h.tick(2,[grain(7)]);const before=canonical(h.state.bonds);
  h.tick(2,[grain(7)]);expect(canonical(h.state.bonds)).toBe(before);
  expect(h.view().events.find(e=>e.eventId==='yingReturn')?.source).toContain('7 粮');
  expect(h.choose('yingReturn','share').reject).toBeUndefined();expect(h.view().fame).toBe(3);
  const other=setup();other.tick(0,[grain(2)]);other.choose('yingchuan','arms');other.tick(1,[grain(7)]);
  expect(other.view().events.some(e=>e.eventId==='yingReturn')).toBeFalse();
  other.tick(2,[material('trained',{unitId:'army.c21',paid:5})]);
  expect(other.view().events.find(e=>e.eventId==='yingReturn')?.options.map(o=>o.optionId)).toEqual(['stand','inspect']);
});

test('师徒结业与同战有效出手缺一不可；反序、重复、隐藏记录均不影响本席',()=>{
  const h=setup(),other=setup();
  const course:Notice={ledger:'relationship',kind:'mentorshipCompleted',data:{teacherId:'609',studentId:'764',factionId:'f609',weekIndex:0}};
  const hidden:Notice={...course,data:{teacherId:'132',studentId:'522',factionId:'f132',weekIndex:0}};
  h.tick(0,[course,hidden,course]);other.tick(0,[course]);expect(h.view()).toEqual(other.view());
  expect(h.choose('school','honor').reject).toBeUndefined();
  const lead='army.c6',helper='army.c21',target='army.c24';
  h.w.units.find(u=>u.id===helper)!.cityId='c6';
  const round=(loss:number)=>material('battleResolved',{attackerUnitId:lead,defenderUnitId:target,attackerLoss:2,defenderLoss:3,
    attacker:{unitId:lead},defender:{unitId:target},supportRosters:[{unitId:helper}],strikes:[{unitId:helper,loss,dead:loss,wounded:0}]});
  h.tick(1,[round(0)]);expect(h.view().events.some(e=>e.eventId==='rescue')).toBeFalse();
  h.tick(2,[round(1)]);expect(h.view().events.find(e=>e.eventId==='rescue')?.options.map(o=>o.optionId)).toContain('lineage');
  expect(h.choose('rescue','lineage').reject).toBeUndefined();expect(h.view().fame).toBe(7);
});

test('重臣拜罢与撤将：记住旧人，只有致书修补过的关系可重修旧好',()=>{
  const h=setup();
  const post=(week:number,personId:string|null,previousId:string|null)=>authority(personId?'ministerAppointed':'ministerDismissed',
    {seatId:'f609',factionId:'f609',week,personId,previousId,office:'marshal'});
  h.tick(0,[post(0,'522',null)]);expect(h.view().ties.find(t=>t.name==='曹操')?.score).toBe(2);
  h.tick(1,[post(1,null,'522')]);expect(h.view().ties.find(t=>t.name==='曹操')?.score).toBe(-1);
  expect(h.choose('dismissal','mend').reject).toBeUndefined();
  h.tick(2,[post(2,'522',null),authority('generalAppointed',{week:2,factionId:'f609',seatId:'f609',personId:'149',previousId:'764'})]);
  expect(h.view().ties.find(t=>t.name==='波才')?.score).toBe(-3);
  expect(h.view().events.find(e=>e.eventId==='recalled')?.options.map(o=>o.optionId)).toContain('renew');
});

test('洛阳：不到时、无新危机或失去管辖均不可答；任命解锁朝议',()=>{
  const h=setup('f132'),short=material('fed',{cityId:'c24',need:6,paid:0});
  h.tick(0,[short]);expect(h.view().events.some(e=>e.eventId==='luoyang')).toBeFalse();
  h.state={...h.state,era:{...h.state.era!,year:189}};h.tick(236,[]);
  expect(h.view().events.some(e=>e.eventId==='luoyang')).toBeFalse();
  h.tick(237,[short]);expect(h.view().events.some(e=>e.eventId==='luoyang')).toBeTrue();
  const control=h.w.controls.find(c=>c.cityId==='c24')!;control.militaryControlId='f609';
  expect(h.choose('luoyang','court').reject).toBe('unavailable');control.militaryControlId='f132';
  expect(h.choose('luoyang','court').reject).toBeUndefined();
  h.tick(238,[authority('ministerAppointed',{week:238,seatId:'f132',factionId:'f132',personId:'522',previousId:null})]);
  expect(h.view().events.find(e=>e.eventId==='courtReturn')?.title).toContain('台阁');
});

test('部将真实丧主：只读当次 C1 归档与交接，不能继承张角本人私报或提前透露死期',()=>{
  const h=setup('p149');
  h.state=life.apply(h.state,h.context('M0',0),null).state;
  h.tick(0,[]);expect(h.view().events.map(e=>e.eventId)).toContain('zhang');
  expect(canonical(h.view())).not.toContain('endMonth');
  expect(h.choose('zhang','teach').reject).toBeUndefined();
  const old={...h.w.seats.find(x=>x.id==='f609')!};
  const result=life.apply(h.state,h.context('C1',43),null);h.state=result.state;h.w.weekIndex=44;
  expect(result.events.some(e=>e.kind==='lifeArchived')).toBeTrue();
  expect(bondsView(h.state,h.w,old)).toBeUndefined();
  expect(h.view().events.find(e=>e.eventId==='mourning.609')?.options.map(o=>o.optionId)).toContain('continue');
  const successor=h.w.seats.find(x=>x.id==='f609')!;
  expect(bondsView(h.state,h.w,successor)?.decisions).toEqual([]);
  expect(h.choose('mourning.609','protect').reject).toBe('unavailable');
  expect(h.choose('mourning.609','continue').reject).toBeUndefined();
});

test('投影与令笺：仅生成本人真实选项，拒绝拷贝、挂起与未来登场者',()=>{
  const h=setup();h.tick(0,[grain(1),authority('ministerAppointed',{week:0,factionId:'f609',seatId:'f609',personId:'441'})]);
  const bonds=h.view(),issued:Intent[]=[];
  expect(bonds.ties).toHaveLength(1);
  bondsOrders({view:{domains:{life:{bonds}}}} as unknown as Briefing,(c,issue)=>{
    expect(c.group).toBe('际遇');issued.push(issue({seatId:h.a.id,intentId:'test',sequence:1,weekIndex:1},0));
  });
  expect(issued).toContainEqual({kind:'act',domain:'life',action:'story',args:{eventId:'yingchuan',optionId:'supply'},
    seatId:h.a.id,intentId:'test',sequence:1,weekIndex:1});
  bonds.events.length=0;expect(h.view().events.length).toBeGreaterThan(0);
  expect(bondsView(h.state,h.w,{...h.a,characterId:'132'})).toBeUndefined();
  h.state={...h.state,lives:h.state.lives.map(l=>l.id==='609'?{...l,suspended:true}:l)};
  expect(h.view()).toBeUndefined();expect(h.choose('yingchuan','supply').reject).toBe('unavailable');
});
