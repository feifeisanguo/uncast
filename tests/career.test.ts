import {expect,test} from 'bun:test';
import {briefing} from '../engine/core/briefing.ts';
import {advanceBy,createWorld,project,restore,save,schedule,type Session} from '../engine/core/kernel.ts';
import {canonical,deepFreeze} from '../engine/core/canonical.ts';
import {careerView,careerStep} from '../engine/rules/career.ts';
import {life,type LifeState} from '../engine/rules/life.ts';
import type {Action,Context,Result} from '../protocol/domain.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {chronicle} from '../simulator/chronicle.ts';
import {careerRoster,careerOrders} from '../simulator/dynasty/career.ts';
import type {CareerView} from '../web/career.ts';

const digest=(text:string)=>Bun.SHA256.hash(text,'hex');
const rules=await loadRuleset('.','historical',digest);
const roster=careerRoster(rules);
const state=(x:Session)=>x.state.domains.life as LifeState;
const view=(x:Session,id='p18')=>(briefing(x,id).view.domains.life as {career:CareerView}).career;
function order(weekIndex:number,operation:string,targetId?:string,seatId='p18'):Action{
  return {kind:'act',domain:'life',action:'career',weekIndex,seatId,sequence:0,intentId:`career.${weekIndex}.${operation}`,
    args:targetId?{operation,targetId}:{operation}};
}
function start(seat:string,orders:Action[]=[]){
  const {script}=chronicle(rules,[seat]);
  return createWorld({...script,intents:orders},rules,digest);
}
const month=(x:Session)=>advanceBy(x,schedule.length,digest);

test('historical: one extra human, all rulers retained; no pre-birth or ancient candidates',async()=>{
  expect(roster).toHaveLength(228);
  expect(roster.find(p=>p.seat==='p522')).toEqual({seat:'p522',name:'曹操',role:'部将',city:rules.scenario!.cities.find(c=>c.id==='c18')!.name});
  expect(roster.find(p=>p.seat==='p18')).toMatchObject({role:'在野',city:'襄阳'});
  for(const ids of [['p609'],['p948'],['p10001'],['p18','f132'],['p18','p19']])expect(()=>chronicle(rules,ids)).toThrow('INVALID_HUMAN_SEATS');
  expect(careerRoster(await loadRuleset('.','yellow',digest))).toEqual([]);
  for(const id of ['p18','p522','p16']){
    const x=start(id),b=briefing(x,id);
    expect(x.state.seats.filter(a=>a.controller==='ai'&&a.role==='ruler')).toHaveLength(9);
    expect(x.state.seats.filter(a=>a.controller==='human').map(a=>a.id)).toEqual([id]);
    expect(b.units).toEqual([]);expect(b.view.cities).toEqual([]);expect(b.contacts).toEqual([]);
    expect(b.controls.some(c=>c.military)).toBe(false);
    expect(()=>briefing(x,'f132')).toThrow('NOT_AUTHORIZED');
    expect(project(x,'f132').domains.life).not.toHaveProperty('career');
    const a=x.state.seats.find(a=>a.id===id)!;
    expect(careerView(state(x),x.state,{...a,characterId:'609'})).toBeUndefined();
  }
});

test('W0 menu uses the real action; forged job, duplicate week and stale actor are zero-write',()=>{
  const x=start('p18'),b=briefing(x,'p18'),a=x.state.seats.find(a=>a.id==='p18')!;
  const original=state(x),before=canonical(original);
  const ctx:Context={actor:a,world:x.state,weekIndex:0,phase:'W0',lockedIds:[],besiegedIds:[],hungryIds:[],events:[],orders:[],states:{}};
  const actions:string[]=[];
  careerOrders(b,(choice,issue)=>{
    expect(choice.group).toBe('生涯');
    const i=issue({seatId:a.id,intentId:'test',weekIndex:0,sequence:0},1) as Action;
    expect(i.action).toBe('career');actions.push(String(i.args.operation));
  });
  expect(actions).toContain('trade');expect(actions).not.toContain('found');
  for(const i of [order(0,'found'),order(0,'govern'),order(0,'move','c1'),order(0,'trade','c1')]){
    const r=life.apply(original,ctx,i);expect(r.state).toBe(original);expect(r.reject).toBeTruthy();
  }
  const result=life.apply(original,ctx,order(0,'trade'));
  expect(result.delta).toEqual({gold:-8});expect(canonical(original)).toBe(before);
  expect(life.apply(result.state,ctx,order(0,'work')).reject).toBeTruthy();
  expect(life.apply(original,{...ctx,actor:{...a,cityId:'c1'}},order(0,'trade')).reject).toBeTruthy();
});

test('LIFE-010: paid work, friends, service, promotion, charter, founding and real loss of office',()=>{
  const first=view(start('p18')).actions.find(o=>o.operation==='befriend')!.targetId!;
  const second=roster.find(p=>p.role==='在野'&&!['p18',`p${first}`].includes(p.seat))!.seat.slice(1);
  const orders=[order(0,'trade'),order(1,'befriend',first),order(2,'befriend',second),order(3,'join'),
    order(4,'drill'),order(5,'drill'),order(8,'promote'),order(12,'govern'),order(16,'found')];
  const genesis=start('p18',orders),x=month(genesis);
  expect(view(x)).toMatchObject({role:'部将',gold:64,fame:6});
  expect(x.state.cities.find(c=>c.id==='c43')!.commerce).toBe(genesis.state.cities.find(c=>c.id==='c43')!.commerce+3);
  expect(view(x).actions.map(o=>o.operation)).toContain('drill');
  const y=month(x);expect(view(y).merit).toBe(2);
  const z=month(y);expect(view(z).role).toBe('太守');expect(briefing(z,'p18').units).toEqual([]);
  expect(view(z).actions.map(o=>o.operation)).not.toContain('drill');
  const charter=month(z);expect(view(charter).charter).toBe(true);
  const founded=month(charter);
  expect(founded.state.controls.find(c=>c.cityId==='c43')).toMatchObject({militaryControlId:'p18',administrationId:'p18',legalOwnerId:'p18'});
  expect(founded.state.units.find(u=>u.id==='army.c43')!.ownerId).toBe('p18');
  expect(view(founded).gold).toBe(56);
  const ruling=advanceBy(founded,schedule.indexOf('W6')+1,digest);
  expect(view(ruling).ruling).toBe(true);expect(briefing(ruling,'p18').view.cities.map(c=>c.id)).toEqual(['c43']);
  const w=structuredClone(ruling.state),s={...deepFreeze(state(ruling))};
  w.cities.find(c=>c.id==='c43')!.ownerId='f609';
  const out:Result<LifeState>={state:s,events:[]};
  careerStep(s,{phase:'C1',weekIndex:23,actor:null,world:w,states:{},lockedIds:[],besiegedIds:[],hungryIds:[],events:[],orders:[]},null,out);
  expect(careerView(s,w,w.seats.find(a=>a.id==='p18')!)?.role).toBe('在野');
  expect(view(ruling).ruling).toBe(true);
},30000);

test('LIFE-010: resign, vacate the post, move along a real road; replay preserves the extra seat',()=>{
  const x=month(start('p16',[order(0,'work',undefined,'p16'),order(1,'resign',undefined,'p16')]));
  // Ji Bei is under attack at the first close: no wages for a failed job.
  expect(x.state.encounters.some(e=>e.targetUnitId==='army.c16')).toBe(true);
  expect(view(x,'p16')).toMatchObject({role:'在野',gold:0});
  expect(state(x).era!.commanders.some(c=>c.personId==='16')).toBe(false);
  const y=month(start('p18',[order(0,'move','c42')]));
  expect(view(y)).toMatchObject({city:'c42',gold:56});
  expect(view(restore(JSON.parse(JSON.stringify(save(y,digest))),rules,digest))).toEqual(view(y));
},20000);

test('LIFE-004: first-month historical death continues on the same seat, never takes an AI throne',()=>{
  const x=month(start('p174'));
  const a=x.state.seats.find(a=>a.id==='p174')!;
  expect(a.characterId).not.toBe('174');expect(a.role).toBeUndefined();
  expect(state(x).lives.find(l=>l.id==='174')!.deathEventId).toBe('era.174');
  expect(view(x,'p174').actions.some(o=>o.operation==='work')).toBe(true);
  expect(x.state.seats.filter(a=>a.role==='ruler'&&a.controller==='ai')).toHaveLength(9);
});
