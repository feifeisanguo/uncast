import {expect,test} from 'bun:test';
import {domainInputs} from '../engine/core/queries.ts';
import type {Action,Context,Frame,Notice,Params} from '../protocol/domain.ts';
import type {Phase} from '../protocol/model.ts';
import {specs} from '../protocol/domains/treaties.ts';
import {blocksAttack,canPass,treaties} from '../engine/rules/treaties.ts';
import {initCourt} from '../engine/rules/court.ts';
import {initControls} from '../engine/rules/conquest.ts';
import {canonical} from '../engine/core/canonical.ts';

const clause={treatyId:'pact',revision:1,clauseId:'one'};
const terms={...clause,obligorId:'A',actionType:'passage',startWeekIndex:0,endWeekIndex:7,
  exit:'notice',penalty:20,disclosure:'secret',proofRef:'archive'};
const loan={actionType:'grain',exit:'expiry',targetCityId:'B',required:100,endWeekIndex:1};
const flex={...loan,experimentalFlex:true,roadId:'road',minimumPermille:800,graceWeeks:1,excuse:'closure'};
const closure:Notice={kind:'roadChanged',ledger:'information',data:{roadId:'road',open:false,weekIndex:1}};
const battle:Notice={kind:'battleResolved',ledger:'material',data:{attackerUnitId:'A',defenderUnitId:'B',round:1,battleId:'attack'}};
function setup(domains:Record<string,unknown>={}) {
  const ids=['A','B','C','D'];
  const cities=ids.map(id=>({id,ownerId:id,capitalId:id,agriculture:0,commerce:0,grain:200,gold:200,
    cityMorale:80,citySecurity:80,alienation:0,shortage:false}));
  const world:Frame={worldId:'world',worldSeed:'seed',randomProfile:'zero',cities,controls:initControls(cities),
    seats:[...ids.map(id=>({id,factionId:id,role:'ruler' as const,weeklyActionLimit:9})),
      {id:'minister',role:'minister',factionId:'A',weeklyActionLimit:4}],
    roads:[{id:'road',from:'A',to:'B',cost:1,penalty:0,open:true}],rosters:[],remaining:[],letters:{},weekIndex:0,
    units:ids.map(id=>({id,ownerId:id,cityId:id,rationLineId:id,troopCount:100,morale:80,deserted:0,routed:0}))};
  const state=treaties.init(world),court=initCourt(world);
  let sequence=0;
  function run(weekIndex:number,phase:Phase,order:Action|null,events:Notice[]=[]) {
    const actor=world.seats.find(x=>x.id===order?.seatId)??null;
    const ctx:Context={world,actor,phase,weekIndex,events,orders:order?[order]:[],states:domainInputs('treaties',domains,{court},[]),lockedIds:[],hungryIds:[],besiegedIds:[]};
    const before=canonical([state,world,court]);
    const result=treaties.apply(state,ctx,order);
    if(result.reject) {
      expect(result.events).toHaveLength(0);
      expect(canonical([state,world,court])).toBe(before);
    }
    canonical(result);
    return result;
  }
  function act(week:number,seatId:string,action:keyof typeof specs,args:Params,error?:string,id?:string) {
    const order:Action={weekIndex:week,seatId,action,args,sequence:++sequence,intentId:id??`o${sequence}`,kind:'act',domain:'treaties'};
    const result=run(week,specs[action].phase,order);
    expect(result.reject).toBe(error);
    return result.events;
  }
  function tick(week:number,phase:Phase,events:Notice[]=[]) {
    const result=run(week,phase,null,events);
    expect(result.reject).toBeUndefined();return result.events;
  }
  function agree(extra:Params={},change:Params={},both=true) {
    act(0,'B','draftTreaty',{...terms,...extra,...change,counterpartyId:'A'});
    act(0,'A','draftTreaty',{...terms,...extra,counterpartyId:'B'});
    tick(0,'M2');tick(0,'M3');
    act(0,'A','signTreaty',{...clause,counterpartyId:'B'});
    if(both)act(0,'B','signTreaty',{...clause,counterpartyId:'A'});
    return tick(0,'M4');
  }
  const view=(seat:string)=>treaties.view(state,world.seats.find(x=>x.id===seat)!,world);
  return {state,world,act,tick,agree,view,court};
}

test('DIP-001/002: only reciprocal, revealed, exact authorized signatures activate a clause',()=>{
  expect(blocksAttack(undefined,'A','B',0)).toBeFalse();expect(canPass(undefined,'A','B',0)).toBeFalse();
  const f=setup();
  f.act(0,'minister','draftTreaty',{...terms,counterpartyId:'B'},'unauthorizedParty');
  f.act(0,'A','draftTreaty',{...terms,counterpartyId:'B',obligorId:'C'},'unauthorizedParty');
  f.act(1,'A','draftTreaty',{...terms,counterpartyId:'B'},'wrongWindow');
  f.act(0,'A','signTreaty',{...clause,counterpartyId:'B'},'invalidReveal');
  expect(f.agree({},{endWeekIndex:6}).map(x=>x.kind)).toEqual(['agreementUnmatched','agreementUnmatched']);
  expect(f.state.agreements).toHaveLength(0);expect(f.tick(0,'W5')).toEqual([]);
  const lone=setup();lone.agree({},{},false);expect(lone.state.agreements).toHaveLength(0);
  const stop=setup();stop.agree({actionType:'truce',exit:'expiry',startWeekIndex:2});
  expect([1,2,7,8].map(w=>blocksAttack(stop.state,'B','A',w))).toEqual([false,true,true,false]);
  expect(blocksAttack(stop.state,'B','C',2)).toBeFalse();
});

test('DIP-001/009: military aid requires a known theater and admission inside it',()=>{
  const aid={actionType:'aid',exit:'expiry',enemyId:'C',theaterId:'east',etaWeekIndex:2,required:100};
  setup().act(0,'A','draftTreaty',{...terms,...aid,counterpartyId:'B'},'unknownTheater');
  const f=setup({economy:{zones:[{theaterId:'east',cityId:'B'}]}});
  f.agree(aid);
  const admitted=(cityId:string,weekIndex:number):Notice=>({ledger:'material',kind:'forceAdmitted',data:{unitId:'A',cityId,weekIndex}});
  f.tick(0,'W5',[admitted('A',0)]);
  expect(f.state.agreements[0]!.delivered).toBe(0);
  f.world.units[0]!.cityId='B';f.tick(1,'W5',[admitted('B',1)]);
  expect(f.state.agreements[0]!.delivered).toBe(100);
});

test('DIP-003: directional access expires once, four weeks notice, no transit or secret leakage',()=>{
  const f=setup();f.agree();
  expect(f.view('C')).toEqual(setup().view('C'));
  expect(f.tick(0,'W0')[0]?.data).toMatchObject({allowed:true});
  expect(canPass(f.state,'A','B',0)).toBeFalse();expect(canPass(f.state,'C','A',0)).toBeFalse();
  f.act(1,'B','revokeAccess',{...clause,effectiveWeekIndex:5},'unauthorizedParty');
  f.act(1,'A','revokeAccess',{...clause,effectiveWeekIndex:4},'noticeTooShort');
  f.act(1,'A','revokeAccess',{...clause,effectiveWeekIndex:5});
  expect([4,5].map(w=>canPass(f.state,'B','A',w))).toEqual([true,false]);
  expect(f.tick(5,'W0')[0]?.data).toMatchObject({allowed:false,effectiveWeekIndex:5});
  expect(f.tick(5,'W0')).toEqual([]);expect(f.tick(8,'W0')).toEqual([]);
  const g=setup();g.agree();expect(canPass(g.state,'B','A',7)).toBeTrue();
  expect(g.tick(8,'W0')[0]?.data).toMatchObject({allowed:false});expect(canPass(g.state,'B','A',8)).toBeFalse();
});

test('DIP-004/007: W5 confirmed but private, C4 release queues only next C3, single maximum per battle',()=>{
  const f=setup();f.agree({actionType:'alliance',exit:'expiry'});
  const before=f.view('C');
  f.tick(0,'W5',[{...battle,kind:'attacked'}]);expect(f.state.cases).toHaveLength(0);
  f.tick(1,'W5',[battle,battle]);expect(f.state.cases).toHaveLength(1);expect(f.view('C')).toEqual(before);
  f.act(2,'C','publishProof',{incidentId:'treaty.1'},'proofNotHeld');
  expect(f.tick(3,'C3')).toEqual([]);
  f.act(3,'B','reviewProof',{incidentId:'treaty.1'});expect(f.view('C')).toEqual(before);
  const data={publicFactId:'diplomacy.1',publicFacts:{publicFactId:'diplomacy.1',liableFactionId:'A',actionType:'backstab',assessed:40}};
  expect(f.tick(3,'C4')).toEqual([{kind:'casePublished',ledger:'information',data}]);
  expect(f.view('C')).toMatchObject({notices:[{liableFactionId:'A',assessed:40,publicFactId:'diplomacy.1'}]});
  f.act(4,'B','publishProof',{incidentId:'treaty.1'},'alreadyGranted');
  expect(f.tick(7,'C3')).toEqual([{kind:'treatyPenalty',ledger:'information',data:{amount:40,factionId:'A',responsibilityId:f.state.cases[0]!.responsibilityId}}]);
  expect(f.tick(7,'C3')).toEqual([]);
  expect(f.tick(7,'C4')).toEqual([{kind:'credibilityBasis',ledger:'information',data}]);
  expect(f.tick(7,'C4')).toEqual([]);
  expect(f.tick(11,'C3')).toEqual([]);expect(f.tick(11,'C4')).toEqual([]);
  expect(f.court.scores[0]!.credibility).toBe(90);
});

test('INF-010: no delayed basis for an unassessed or unapplied case',()=>{
  for(const penalty of [0,20]) {
    const f=setup();f.agree({...loan,penalty});f.tick(1,'W5');
    expect(f.tick(3,'C3')).toEqual([]);
    f.act(3,'B','reviewProof',{incidentId:'treaty.1'});
    expect(f.tick(3,'C4')).toMatchObject([{kind:'casePublished',data:{publicFacts:{assessed:penalty}}}]);
    if(!penalty)expect(f.tick(7,'C3')).toEqual([]);
    expect(f.tick(7,'C4')).toEqual([]);
  }
});

test('INF-010: a missing prior alias cannot be silently replaced at settlement',()=>{
  const f=setup();
  f.tick(0,'W5',[battle]);
  f.tick(1,'W5',[{...battle,data:{attackerUnitId:'A',defenderUnitId:'B',round:1,battleId:'second'}}]);
  f.tick(3,'C3');
  for(const incidentId of ['treaty.1','treaty.2'])f.act(3,'B','reviewProof',{incidentId});
  f.tick(3,'C4');f.tick(7,'C3');
  f.state.cases[0]!.noticeId=null;
  expect(()=>f.tick(7,'C4')).toThrow('MISSING_PUBLIC_BASIS');
});

test('VIEW-001: renaming battle receipts preserves public references across W5 and C4 grants',()=>{
  function run(first:string,last:string) {
    const f=setup();
    const attack=(battleId:string):Notice=>({...battle,data:{attackerUnitId:'A',defenderUnitId:'B',round:1,battleId}});
    f.tick(0,'W5',[attack(first),attack('middle'),attack(last)]);
    f.act(1,'B','publishProof',{incidentId:'treaty.1'});
    expect(f.tick(3,'C3')).toMatchObject([{data:{amount:25}}]);
    for(const incidentId of ['treaty.2','treaty.3'])f.act(3,'B','reviewProof',{incidentId});
    const notices=f.tick(3,'C4');
    expect(notices.map(e=>e.kind)).toEqual(['casePublished','casePublished','casePublished']);
    expect(f.tick(7,'C3')).toHaveLength(2);
    const basis=f.tick(7,'C4');
    expect(basis.map(e=>e.kind)).toEqual(['credibilityBasis','credibilityBasis']);
    return {notices,basis,view:f.view('C')};
  }
  const result=run('a','z');
  expect(run('z','a')).toEqual(result);
  expect(result.basis.map(e=>e.data)).toEqual(result.notices.slice(1).map(e=>e.data));
});

test('DIP-006/008: declaration IDs cannot shift public penalties or which notice supports sanctions',()=>{
  function run(free:string,charged:string) {
    const f=setup();
    f.tick(0,'W5',[{...battle,data:{attackerUnitId:'B',defenderUnitId:'A',round:1,battleId:'raid'}}]);
    const claim={targetId:'B',incidentId:'treaty.1'};
    f.act(4,'A','classifyCause',claim);
    f.act(4,'A','declareWar',{...claim,cause:'confirmed'},undefined,free);
    f.act(4,'A','declareWar',{targetId:'C',cause:'fabricated'},undefined,charged);
    f.tick(4,'W5');
    expect(f.tick(7,'C3')).toMatchObject([{data:{factionId:'A',amount:20}}]);
    const notices=f.tick(7,'C4');
    expect(notices.map(e=>e.kind)).toEqual(['casePublished','casePublished']);
    for(const e of notices) {
      const {publicFactId:noticeId,publicFacts:{assessed}}=e.data as {publicFactId:string;publicFacts:{assessed:number}};
      f.act(8,'D','sanction',{campaignId:'call',targetId:'A',noticeId,responseType:'embargo'},assessed===20?undefined:'noticeRequired');
    }
    expect(f.state.campaigns).toHaveLength(1);
    return {notices,view:f.view('D')};
  }
  expect(run('a','z')).toEqual(run('z','a'));
});

test('DIP-005/006: holder, target and version bind the declaration; costs are independent',()=>{
  const f=setup();f.tick(0,'W5',[battle]);
  f.act(1,'B','transferProof',{incidentId:'treaty.1',recipientId:'C',copy:'clue'});
  const claim={targetId:'A',incidentId:'treaty.1'};
  expect(f.act(4,'C','classifyCause',claim)[0]?.data).toMatchObject({strength:'suspected'});
  f.act(4,'C','declareWar',{...claim,cause:'confirmed'},'invalidCause');
  f.act(4,'C','declareWar',{...claim,targetId:'B',cause:'suspected'},'invalidCause');
  f.act(4,'C','declareWar',{...claim,cause:'suspected'});
  f.act(4,'D','declareWar',{targetId:'B',cause:'fabricated'});
  f.tick(4,'W5');expect(f.tick(7,'C3').map(e=>e.data)).toMatchObject([{factionId:'C',amount:5},{factionId:'D',amount:20}]);
  const g=setup();g.court.cases.push({kind:'incident',incidentId:'ambush',weekIndex:0,actorId:'A',victimId:'B',loss:30,release:'private',
    proof:{holderId:'B',characterId:null,establishedWeekIndex:1,responsibilityId:'original',grant:null,appliedMonthIndex:null,reviewed:false,publicFactId:null}});
  const c={targetId:'A',incidentId:'ambush'};
  expect(g.act(4,'C','classifyCause',c)[0]?.data).toMatchObject({strength:'none'});
  expect(g.act(4,'B','classifyCause',c)[0]?.data).toMatchObject({strength:'confirmed'});
  g.court.cases[0]!.proof!.characterId='replacement';
  g.act(4,'B','declareWar',{...c,cause:'confirmed'},'staleCause');expect(g.tick(7,'C3')).toEqual([]);
});

test('DIP-008: no sanctions before publication, independent responses and per-target fatigue',()=>{
  const f=setup();f.tick(0,'W5',[battle]);
  const request={campaignId:'call',targetId:'A',noticeId:'diplomacy.1',responseType:'embargo'};
  f.act(0,'C','sanction',request,'noticeRequired');
  f.act(1,'B','publishProof',{incidentId:'treaty.1'});
  expect(f.tick(3,'C3')[0]?.data).toMatchObject({factionId:'A',amount:25});f.tick(3,'C4');
  for(let i=1;i<=6;i++) {
    const campaignId=`call${i}`;
    f.act(4,'C','sanction',{...request,campaignId});
    f.act(4,'D','respondSanction',{campaignId,decision:'refuse',baseWillingness:80});
    f.act(4,'B','respondSanction',{campaignId,decision:'accept',baseWillingness:80});
  }
  expect(f.state.campaigns.map(x=>x.responses[0]!.willingness)).toEqual([80,80,80,56,40,24]);
  expect(f.state.declarations).toEqual([]);
});

test('DIP-009: accepted deliveries only, no receipt reuse, one grace week, conserved resources',()=>{
  for(const extra of [19,20]) {
    const f=setup();f.agree(flex);
    const payment={...clause,fromCityId:'A',amount:80};
    f.act(0,'B','deliver',payment,'unauthorizedParty');
    f.act(0,'A','deliver',payment,undefined,'lot');f.act(0,'A','deliver',payment,'duplicateOrder','lot');
    f.tick(1,'W5',[closure]);expect(f.state.agreements[0]).toMatchObject({status:'grace',due:2,delivered:80});
    f.act(2,'A','deliver',{...payment,amount:extra});f.tick(2,'W5',[closure]);
    expect(f.state.cases).toHaveLength(extra===20?0:1);
    expect(f.world.cities.slice(0,2).map(c=>c.grain)).toEqual([120-extra,280+extra]);
    expect(f.tick(3,'C3')).toEqual([]);
  }
  for(const [amount,enabled,closed] of [[79,true,true],[80,false,true],[80,true,false]] as const) {
    const f=setup();f.agree({...flex,experimentalFlex:enabled});
    f.act(0,'A','deliver',{...clause,fromCityId:'A',amount});f.tick(1,'W5',closed?[closure]:[]);
    expect(f.state.cases).toHaveLength(1);
  }
  const g=setup();g.agree({...loan,actionType:'gold'});
  g.act(0,'A','deliver',{...clause,fromCityId:'A',amount:100});
  expect(g.world.cities.map(c=>c.gold)).toEqual([100,300,200,200]);
});