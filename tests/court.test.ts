import {describe, expect, test} from 'bun:test';
import type {Fact, Genesis, Intent, Phase, Seat} from '../protocol/model.ts';

import {settleTreatyReceipts} from '../engine/ledgers/receipts.ts';
import {atPeace, canInvestigate, courtStep, courtView, initCourt, type CourtState} from '../engine/rules/court.ts';
type Result = {state:CourtState;events:{kind:string;ledger:'information'|'authority'|'relationship';data:unknown}[]};

// 黑盒验收：事件是权威提案，不是客户端消息。私密性只通过完整 courtView 比对。
// 本组试算：停战当月有效，外部案件按伏击 25、初值 90、月上限 50；
// 以识破细作 +8 代表调查功绩；零随机候选 a/b/c，预设 c。不是通用平衡参数。
const ruler = (id:string, factionId:string):Seat => ({id, factionId, role:'ruler', controller:'human',
  characterId:`person.${id}`, weeklyActionLimit:6, politics:60});
const victim = ruler('alice','north'), suspect = ruler('bob','south'), observer = ruler('eve','east');
const general:Seat = {...ruler('guard','north'), role:'general', weeklyActionLimit:2};
const g:Genesis = {worldId:'court', worldSeed:'zero', randomProfile:'zero', cities:[], units:[], roads:[],
  seats:[victim,suspect,observer,general]};
const header = (seat:Seat, weekIndex:number, sequence:number) => ({seatId:seat.id, weekIndex, sequence,
  intentId:`${seat.id}.${weekIndex}.${sequence}`});
const truce = (from:Seat, to:Seat):Intent => ({...header(from,0,1),kind:'truce',targetFactionId:to.factionId});
const choice = (cardId:string, sequence:number, week=11):Intent => ({...header(victim,week,sequence),kind:'choose',cardId});
type Incident = Extract<Fact,{kind:'incident'}>;
const incident = (release:Incident['release'], actorId='south', incidentId='case.1'):Incident =>
  ({kind:'incident', weekIndex:0, incidentId, actorId, victimId:'north', loss:30, release});
const inquiry = (incidentId='case.1', sequence=1):Intent => ({...header(victim,1,sequence),kind:'investigate',incidentId});

function step(s:CourtState, p:Phase, w:number, orders:readonly Intent[]=[], facts:readonly Fact[]=[]){
  const before = JSON.stringify([s,g,orders,facts]);
  const result = courtStep(s,p,w,g,orders,facts);
  expect(JSON.stringify([s,g,orders,facts])).toBe(before);
  expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result);
  return result;
}
const events = (r:Result, kind:string) => r.events.filter(e=>e.kind===kind);
const open = (...facts:Incident[]) => step(initCourt(g),'W5',0,[],facts).state;
const investigate = (f:Incident) => step(open(f),'W5',1,[inquiry(f.incidentId)]).state;
const close = (s:CourtState, w=3) => {
  const c3 = step(s,'C3',w);
  return {c3,c4:step(c3.state,'C4',w)};
};
const publicScore = {ledger:'information', data:{factionId:'south', deduction:25, next:65}};

// 不约定视图容器名；对禁止出现的字段连 null 占位也不允许。
function fields(value:unknown, key:string):unknown[]{
  if(value===null || typeof value!=='object') return [];
  return Object.entries(value).flatMap(([k,v]):unknown[]=>k===key?[v]:fields(v,key));
}

describe('DIP-001/002 双边停战',()=>{
  const a = truce(victim,suspect), b = truce(suspect,victim);
  function negotiate(orders:Intent[]){
    let s = initCourt(g);
    for(const phase of ['M1','M2','M3'] as const){
      s = step(s,phase,0,orders).state;
      expect(atPeace(s,'north','south',0)).toBe(false);
    }
    return step(s,'M4',0,orders);
  }
  test('双向只形成一个握手，非传递且不跨月',()=>{
    const r = negotiate([b,a]);
    expect(r).toEqual(negotiate([a,b]));
    expect(events(r,'agreementMatched')).toHaveLength(1);
    expect(atPeace(r.state,'north','south',0)).toBe(true);
    expect(atPeace(r.state,'south','north',3)).toBe(true);
    expect(atPeace(r.state,'north','east',2)).toBe(false);
    expect(atPeace(r.state,'south','north',4)).toBe(false);
  });
  test('单边、部将代签、目标错配及仅 M4 注入均不成立',()=>{
    for(const orders of [[a],[b,truce(general,suspect)],[a,truce(suspect,observer)]]){
      const r = negotiate(orders);
      expect(atPeace(r.state,'north','south',0)).toBe(false);
      expect(events(r,'agreementMatched')).toHaveLength(0);
    }
    expect(atPeace(step(initCourt(g),'M4',0,[a,b]).state,'north','south',0)).toBe(false);
  });
});

describe('G15 / INF-005/006/009 / VIEW-001',()=>{
  test('未明只有损失；换幕后势力不影响任一席位完整视图',()=>{
    const a = open(incident('W5')), b = open(incident('W5','east'));
    for(const seat of g.seats){
      const v = courtView(a,seat);
      expect(v).toEqual(courtView(b,seat));
      expect(fields(v,'loss')).toContain(30);
      for(const field of ['actorId','suspectId','responsibilityId','releasePhase']) expect(fields(v,field)).toEqual([]);
    }
    expect(events(close(a).c3,'responsibilityApplied')).toHaveLength(0);
  });
  test('W0 只受理已登记、授权、窗内、未确证的案卷',()=>{
    const f = incident('private'), s = open(f);
    expect(canInvestigate(initCourt(g),victim,f.incidentId,0)).toBe(false);
    expect(canInvestigate(s,victim,f.incidentId,1)).toBe(true);
    expect(canInvestigate(s,victim,f.incidentId,23)).toBe(true);
    expect(canInvestigate(s,victim,f.incidentId,24)).toBe(false);
    expect(canInvestigate(s,victim,'missing',1)).toBe(false);
    expect(canInvestigate(s,observer,f.incidentId,1)).toBe(false);
    expect(canInvestigate(investigate(f),victim,f.incidentId,2)).toBe(false);
  });
  test('私人确证仅授权人见；旁观者无法区分换主谋或根本没有调查',()=>{
    const f = incident('private'), a = close(investigate(f)), b = close(investigate(incident('private','east')));
    const unknown = close(open(f));
    expect(fields(courtView(a.c4.state,victim),'actorId')).toContain('south');
    for(const seat of [suspect,observer]){
      expect(courtView(a.c4.state,seat)).toEqual(courtView(b.c4.state,seat));
      expect(courtView(a.c4.state,seat)).toEqual(courtView(unknown.c4.state,seat));
    }
    expect(events(a.c3,'responsibilityApplied')).toHaveLength(0);
    expect(events(a.c4,'casePublished')).toHaveLength(0);
    expect(events(close(a.c4.state,7).c3,'responsibilityApplied')).toHaveLength(0);
  });
});

describe('G16 / DIP-007 / INF-010 / ROLE-007',()=>{
  test('W5 许可本月只扣一次；重复原件、证据和次月复核不重复计功',()=>{
    const f = incident('W5'), s = open(f,f);
    const proof = step(s,'W5',1,[inquiry(),inquiry('case.1',2)]);
    const {c3,c4} = close(proof.state);
    expect(events(c3,'responsibilityApplied')).toHaveLength(1);
    expect(events(c3,'credibilityClosed')).toContainEqual(expect.objectContaining({
      ledger:'information',data:expect.objectContaining(publicScore.data)}));
    expect(events(c4,'meritPosted')).toHaveLength(1);
    expect(events(c4,'meritPosted')[0]).toMatchObject({ledger:'authority',data:{characterId:victim.characterId,delta:8}});
    expect(events(c4,'casePublished')).toHaveLength(1);
    const visible = courtView(c4.state,observer);
    expect(fields(visible,'publicFactId').length).toBeGreaterThan(0);
    for(const k of ['responsibilityId','sourceEventId','releaseMonthIndex']) expect(fields(visible,k)).toEqual([]);
    const next = close(c4.state,7);
    expect(events(next.c3,'responsibilityApplied')).toHaveLength(0);
    expect(events(next.c4,'meritPosted')).toHaveLength(0);
  });
  test('C4 首准不回跑 C3，跨 JSON 恢复仅下月扣分',()=>{
    const {c3,c4} = close(investigate(incident('C4')));
    expect(events(c3,'responsibilityApplied')).toHaveLength(0);
    expect(events(c4,'casePublished')).toHaveLength(1);
    expect(events(c4,'credibilityClosed')).toHaveLength(0);
    const next = close(JSON.parse(JSON.stringify(c4.state)),7);
    expect(next).toEqual(close(c4.state,7));
    expect(events(next.c3,'responsibilityApplied')).toHaveLength(1);
    expect(events(next.c3,'credibilityClosed')).toContainEqual(expect.objectContaining({
      ledger:'information',data:expect.objectContaining(publicScore.data)}));
    expect(events(close(next.c4.state,11).c3,'responsibilityApplied')).toHaveLength(0);
  });
  test('同势力同批 W5、C4 通报换内部案号，不改变下月所引的公开编号及顺序',()=>{
    function publish(ids:string[]) {
      const facts=ids.map((id,i)=>incident(i===0?'W5':'C4','south',id));
      const proof=step(open(...facts),'W5',1,ids.map((id,i)=>inquiry(id,i+1)));
      const first=close(proof.state), next=close(first.c4.state,7);
      const notices=events(first.c4,'casePublished').map(e=>e.data);
      const basis=events(next.c4,'credibilityBasis').map(e=>e.data);
      expect(notices).toHaveLength(3);
      expect(basis).toHaveLength(2);
      expect(events(next.c4,'casePublished')).toEqual([]);
      expect(events(close(next.c4.state,11).c4,'credibilityBasis')).toEqual([]);
      return {notices,basis,view:courtView(next.c4.state,observer)};
    }
    const first=publish(['a','b','c']);
    expect(publish(['z','b','c'])).toEqual(first);
    expect(first.basis).toEqual(first.notices.slice(1));
  });
  test('三件独立责任封顶 50，被截断的第三件不带往下月',()=>{
    const facts = ['i1','i2','i3'].map(id=>incident('W5','south',id));
    const orders = facts.map((f,i)=>inquiry(f.incidentId,i+1));
    const proof = step(open(...facts),'W5',1,orders);
    expect(proof).toEqual(step(open(...facts.toReversed()),'W5',1,orders.toReversed()));
    const {c3,c4} = close(proof.state);
    expect(events(c3,'responsibilityApplied')).toHaveLength(3);
    expect(events(c3,'credibilityClosed')).toContainEqual(expect.objectContaining({
      data:expect.objectContaining({factionId:'south',deduction:50,next:40})}));
    expect(events(close(c4.state,7).c3,'responsibilityApplied')).toHaveLength(0);
  });
});

describe('G42 代表窗口 / LIFE-002/003',()=>{
  // 单次 C5 调用表示规范窗口已截止；当前协议没有同刻截止事实或挂起状态。
  const byAlice = (r:Result,kind:string) => events(r,kind).filter(e=>fields(e.data,'seatId').includes(victim.id));
  test('平月不抽，季末无效 x 不占锁，b 先于 a；丢弃候选后重演一致',()=>{
    const base = initCourt(g), orders = [choice('x',1),choice('b',2),choice('a',3)];
    const ordinary = step(base,'C5',7,[choice('b',1,7)]);
    expect(ordinary.state).toEqual(base);
    expect(ordinary.events).toHaveLength(0);
    const r = step(base,'C5',11,orders);
    expect(r).toEqual(step(JSON.parse(JSON.stringify(base)),'C5',11,orders.toReversed()));
    expect(byAlice(r,'pathsOffered')).toHaveLength(1);
    expect(byAlice(r,'pathsOffered')[0]).toMatchObject({data:{cardIds:['a','b','c']}});
    expect(byAlice(r,'pathChosen')).toHaveLength(1);
    expect(byAlice(r,'pathChosen')[0]).toMatchObject({ledger:'relationship',data:{cardId:'b',characterId:victim.characterId}});
    expect(fields(courtView(r.state,victim),'cardId')).toContain('b');
    expect(step(r.state,'C5',11,[choice('a',4)]).state).toEqual(r.state);
  });
  test('空窗及仅无效答复采用预设 c；他席 AI、真人和重连看不到手选与默认差别',()=>{
    const manual = step(initCourt(g),'C5',11,[choice('b',1)]);
    for(const orders of [[],[choice('x',1)]]){
      const r = step(initCourt(g),'C5',11,orders);
      expect(byAlice(r,'pathChosen')).toHaveLength(1);
      expect(byAlice(r,'pathChosen')[0]).toMatchObject({data:{cardId:'c'}});
      for(const controller of ['ai','human'] as const){
        const seat = {...observer,controller};
        const other = courtView(JSON.parse(JSON.stringify(r.state)),seat);
        expect(other).toEqual(courtView(manual.state,seat));
        expect(fields(other,'characterId')).not.toContain(victim.characterId);
        expect(fields(other,'cardId')).not.toContain('b');
      }
    }
  });
});

test('DIP-007: treaty claims and independent court evidence share one monthly cap',()=>{
  const start=investigate(incident('W5'));
  const claim=(amount:number)=>({source:'treaties',kind:'treatyPenalty',ledger:'information',
    data:{factionId:'south',responsibilityId:'breach',amount}} as const);
  const paid=settleTreatyReceipts(start,[],[claim(25),claim(40),claim(40)],'C3',3);
  expect(paid.events).toEqual([{kind:'treatyDebit',ledger:'information',data:claim(40).data}]);
  expect(paid.consumed).toEqual(['breach']);
  expect(settleTreatyReceipts(start,[],[claim(40),claim(25)],'C3',3)).toEqual(paid);
  const {c3,c4}=close(paid.state);
  expect(events(c3,'responsibilityApplied')).toMatchObject([{data:{liableFactionId:'south',assessed:25}}]);
  expect(events(c3,'credibilityClosed')).toMatchObject([{data:{monthIndex:0,factionId:'south',deduction:50,next:40,tier:'观望'}}]);
  const balance=(state:CourtState)=>state.scores.find(s=>s.factionId==='south')!.credibility;
  expect(balance(paid.state)-balance(c3.state)).toBe(10);
  expect(c4.state.scores.find(s=>s.factionId==='south')?.published).toBe(40);
  expect(settleTreatyReceipts(c4.state,paid.consumed,[claim(40)],'C3',7).events).toEqual([]);
  expect(events(close(c4.state,7).c3,'credibilityClosed')).toEqual([]);
  expect(()=>settleTreatyReceipts(start,[],[claim(-5)],'C3',3)).toThrow('INVALID_TREATY_PENALTY');
  expect(start.scores.find(s=>s.factionId==='south')?.credibility).toBe(90);
});

test('DIP-007: treaty-only close consumes excess claims, including a zero-balance month',()=>{
  let state=initCourt(g), consumed:string[]=[];
  for(const [monthIndex,deduction,next,tier] of [[0,50,40,'观望'],[1,40,0,'共伐之'],[2,0,0,'共伐之']] as const){
    const w=monthIndex*4+3;
    const claims=[50,20].map((amount,i)=>({source:'treaties',kind:'treatyPenalty',ledger:'information',
      data:{factionId:'south',responsibilityId:`breach.${monthIndex}.${i}`,amount}} as const));
    const paid=settleTreatyReceipts(state,consumed,claims,'C3',w);
    expect(paid.events).toMatchObject([{kind:'treatyDebit',data:{amount:deduction}},{kind:'treatyDebit',data:{amount:0}}]);
    expect(paid.consumed).toHaveLength(consumed.length+2);
    expect(courtView(paid.state,observer)).toEqual(courtView(state,observer));
    const c3=courtStep(paid.state,'C3',w,g,[],[],new Set(['south']));
    expect(c3.events).toEqual([{kind:'credibilityClosed',ledger:'information',data:{monthIndex,factionId:'south',deduction,next,tier}}]);
    if(deduction)expect(step(paid.state,'C3',w)).toEqual(c3);
    state=step(c3.state,'C4',w).state;
    consumed=paid.consumed;
    expect(settleTreatyReceipts(state,consumed,claims,'C3',w+4).events).toEqual([]);
    expect(close(state,w+4).c3.events).toEqual([]);
  }
});
