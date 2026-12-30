import {expect,test} from 'bun:test';
import type {Action,Context,Frame,Notice,Params,Signatures} from '../protocol/domain.ts';
import {specs} from '../protocol/domains/politics.ts';
import {authorityOrder,budget,decide,openPoliticalWeek,politics,rank,voteWeight,weeklyLimit} from '../engine/rules/politics.ts';
import {initControls} from '../engine/rules/conquest.ts';
import {canonical} from '../engine/core/canonical.ts';
import {domainInputs} from '../engine/core/queries.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';

const rules=await loadRuleset('.','standard',digest);
function fixture(domains:Record<string,unknown>={},receipts:Notice[]=[]){
  const cities=['A','B','C','D'].map(id=>({id,ownerId:id==='D'?'enemy':'F',capitalId:id==='D'?'D':'A',agriculture:50,commerce:50,
    grain:100,gold:100,cityMorale:80,citySecurity:80,alienation:0,shortage:false}));
  const world:Frame={worldSeed:'p',worldId:'world',randomProfile:'zero',weekIndex:0,cities,controls:initControls(cities),
    seats:[{id:'lord',characterId:'L',role:'ruler',factionId:'F',cityId:'A',politics:60,weeklyActionLimit:1},
      {id:'officer',characterId:'O',role:'general',factionId:'F',cityId:'A',politics:40,weeklyActionLimit:2},
      {id:'minister',role:'minister',characterId:'M',factionId:'F',cityId:'A',weeklyActionLimit:1}],
    units:['u','v','z'].map(id=>({id,cityId:'A',ownerId:'F',rationLineId:id,troopCount:20,morale:80,routed:0,deserted:0})),
    roads:[{id:'road',from:'A',to:'B',open:true,cost:2,penalty:0}],letters:{},remaining:[],rosters:[]};
  const state=politics.init(world);
  let seq=0;
  function context(phase:Context['phase'],weekIndex:number,events:Notice[]=[]):Context {
    world.weekIndex=weekIndex;
    return {world,weekIndex,phase,events,actor:null,lockedIds:[],hungryIds:[],besiegedIds:[],
      states:domainInputs('politics',domains,{gameplay:rules.gameplay},receipts),orders:[]};
  }
  function tick(phase:Context['phase'],week:number,events:Notice[]=[]){return politics.apply(state,context(phase,week,events),null).events;}
  function order(action:string,args:Params,weekIndex=0,seatId='lord',intentId='i'+(++seq)){
    const phase=(specs as Signatures)[action]!.phase,c=context(phase,weekIndex);
    c.actor=world.seats.find(x=>x.id===seatId)!;
    const i:Action={kind:'act',domain:'politics',action,args,weekIndex,seatId,intentId,sequence:seq};
    return politics.apply(state,c,i);
  }
  return {world,state,context,tick,order};
}
const appointment={cityId:'B',targetSeatId:'officer'};
const trial={regime:'monarchy',reserveGrant:2,governmentClarity:43};
test('G05: departure 3 + 2, entry at W0(5) only; blocked/revoked/occupied/dead variants do not grant office',()=>{
  for(const change of ['none','closed','revoked','captured','dead']){
    const {world,state,tick,order}=fixture();
    tick('M0',0);
    expect(order('appoint',appointment,3,'minister').reject).toBe('outOfScope');
    expect(order('appoint',appointment,3).reject).toBeUndefined();
    tick('M4',3);tick('W0',3);tick('W1',3);
    expect(tick('W1',3)).toEqual([]);
    const trip=state.appointments[0]!;
    expect(trip.etaWeekIndex).toBe(5);
    if(change==='closed')world.roads[0]!.open=false;
    if(change==='revoked'){order('dismiss',{targetSeatId:'officer'},4);tick('M4',4);}
    if(change==='captured')world.controls[1]!.militaryControlId='enemy';
    if(change==='dead')delete world.seats[1]!.characterId;
    tick('W0',4);tick('W1',4);
    expect(world.seats[1]!.role).toBe('general');
    const events=tick('W0',5);
    expect(world.seats[1]!.role).toBe(change==='none'?'governor':'general');
    expect(events.filter(x=>x.kind==='officerArrived')).toHaveLength(change==='none'?1:0);
    if(change!=='none')expect(trip.etaWeekIndex).toBeNull();
    else expect(world.seats[1]!.weeklyActionLimit).toBe(4);
    const snapshot=canonical({world,state});
    expect(tick('W0',5)).toEqual([]);expect(canonical({world,state})).toBe(snapshot);
    expect(tick('W5',5).filter(x=>x.kind==='reliefRecorded')).toHaveLength(change==='none'?1:0);
    if(change==='closed'){
      world.roads[0]!.open=true;tick('W1',5);tick('W0',6);
      expect(trip.status).toBe('arrived');
    }
  }
});
test('ROLE-001~004: former snapshot cannot expand, seasonal pools, pacification approval and replay',()=>{
  const {state,world,order,tick}=fixture();
  expect(order('enableTrial',{...trial,reserveGrant:4}).reject).toBe('invalidPoolInput');
  expect(order('enableTrial',{...trial,adviserBonus:1}).reject).toBeUndefined();
  tick('M0',0);const p=state.pools[0]!;
  expect([p.factionQuota,p.tacticalReserve,world.letters.B]).toEqual([7,2,3]);
  world.cities[3]!.ownerId='F';world.controls[3]!.militaryControlId='F';world.controls[3]!.administrationId='F';
  expect(order('appoint',{...appointment,cityId:'D'}).reject).toBe('outOfScope');
  world.cities[1]!.alienation=65;
  expect(order('pacify',{cityId:'B'}).reject).toBe('approvalMissing');
  expect(p.factionQuota).toBe(7);
  order('propose',{motionId:'proposal',topic:'pacify',cityId:'B'});
  expect(order('vote',{motionId:'proposal',choice:'yes'},4,'officer').reject).toBe('notElector');
  order('vote',{motionId:'proposal',choice:'yes'},4);tick('M4',4);
  expect(order('pacify',{cityId:'B',motionId:'proposal'},4).reject).toBeUndefined();
  expect(order('pacify',{cityId:'B',motionId:'proposal'},4).reject).toBe('approvalMissing');
  expect(p.factionQuota).toBe(6);expect(state.relief[0]!.amount).toBe(10);
  tick('M0',8);expect(p.factionQuota).toBe(6);
  tick('M0',12);expect(p.factionQuota).toBe(7);
});
test('G10: limit, not remaining points, caps instances. Dropped plans survive and fallback is not an instance',()=>{
  const {state,world,order,tick,context}=fixture();
  tick('M0',0);openPoliticalWeek(state,context('W0',0));
  expect(weeklyLimit(world.seats[1]!)).toBe(2);
  expect(rank(world.seats[0]!)).toBeLessThan(rank(world.seats[1]!));
  const plan={planId:'p',operation:'create',unitId:'u',templateId:'hold'};
  expect(order('plan',plan,0,'officer').reject).toBeUndefined();
  world.remaining=[{seatId:'officer',points:0}];
  expect(order('plan',{...plan,planId:'q'},0,'officer').reject).toBe('planLimitExceeded');
  expect(world.units).toHaveLength(3);expect(state.plans).toHaveLength(1);expect(world.remaining[0]!.points).toBe(0);
  expect(order('redirect',{planId:'p',unitId:'u'},0,'officer').reject).toBeUndefined();
  expect(state.pools[0]!.tacticalReserve).toBe(1);
  expect(tick('W0',0)).toEqual([]);
});
test('ROLE-003/006/008/012: exact limits, rank before merit, half-up, abstentions, regime gates',()=>{
  expect(budget('ruler',80,39,['office','office'],['east','west'])).toBe(9);
  expect(budget('governor',40,39)).toBe(3);
  const base={intentId:'a',seatId:'b',sequence:1,politicalMerit:50};
  expect(authorityOrder({...base,basis:'resolution'},{...base,basis:'charter',politicalMerit:100})).toBeLessThan(0);
  expect(voteWeight('governor',250,100,1000,240)).toBe(5);
  expect(voteWeight('governor',250,100,1000,0)).toBe(5);
  expect(voteWeight('governor',-500,100,1000,0)).toBe(0);
  expect(decide('monarchy',6,11,false,true).passed).toBeFalse();
  expect(decide('council',6,11,false,true).passed).toBeTrue();
  expect(decide('military',6,11,false,true).shortfall).toBe(2);
});
test('ROLE-012: only explicit trials read the allowed regimes, not default approvals',()=>{
  const {state,world,context,tick,order}=fixture();
  const ctx=context('M0',0);ctx.actor=world.seats[0]!;
  const enable:Action={domain:'politics',kind:'act',action:'enableTrial',args:trial,seatId:'lord',intentId:'enable',sequence:0,weekIndex:0};
  const before=canonical(state);
  expect(()=>politics.apply(state,{...ctx,states:{}},enable)).toThrow('MISSING_HOOK:M0.regimes');
  expect(()=>politics.apply(state,{...ctx,states:{regimes:{enabled:[]}}},enable)).toThrow('INVALID_REGIMES');
  expect(canonical(state)).toBe(before);
  ctx.states={regimes:{enabled:['military']}};
  expect(politics.apply(state,ctx,enable).reject).toBe('regimeDisabled');
  expect(canonical(state)).toBe(before);
  tick('M0',0);world.cities[1]!.alienation=65;
  expect(order('pacify',{cityId:'B'}).reject).toBe('approvalMissing');
  order('propose',{topic:'pacify',motionId:'m',cityId:'B'});order('vote',{motionId:'m',choice:'yes'},4);
  const result=politics.apply(state,{...context('M4',4),states:ctx.states},null);
  expect(result.events.find(e=>e.kind==='motionDecided')?.data).toMatchObject({regime:'council',passed:true});
});
test('ROLE-008: only the matching character contributes fame and title to a vote',()=>{
  const {tick,order,state}=fixture({life:{lives:[{id:'L',fame:100,titleBonusPermille:150,deckIndex:7}]}});
  tick('M0',0);
  expect(order('propose',{motionId:'m',topic:'pacify',cityId:'B'}).reject).toBeUndefined();
  const electors=state.motions[0]!.electors;
  expect(electors.find(x=>x.characterId==='L')?.weight).toBe(9);
  expect(electors.find(x=>x.characterId==='M')?.weight).toBe(1);
  expect(canonical(electors)).not.toMatch(/fame|titleBonusPermille|deckIndex/);
});

test('GOV-003: reward needs a matching full payment from this batch, usable only once',()=>{
  const receipts:(Notice & {source:string})[]=[];
  const {tick,order,state}=fixture({},receipts);
  tick('M0',0);
  const args={cityId:'A',chargeId:'gift'};
  const data={...args,seatId:'lord',status:'paid',purpose:'reward',amount:10,paid:10,paymentId:'payment'};
  const payment={source:'economy',ledger:'material' as const,kind:'paymentPosted',data};
  receipts.push({...payment,source:'intel'},{...payment,data:{...data,paid:9}},{...payment,data:{...data,seatId:'officer'}});
  expect(order('reward',args).reject).toBe('paymentRequired');
  receipts.push(payment);
  expect(order('reward',args).events[0]?.data).toMatchObject({paymentId:'payment'});
  expect(order('reward',args).reject).toBe('paymentRequired');
  expect(state.relief).toHaveLength(1);
});

test('G40: only verified facts, 45 to 53, no duplicate on replay, net revisions',()=>{
  const {state,tick}=fixture();
  state.merits.push({characterId:'M',politicalMerit:45});
  const fact=(meritKind:string,revisionId:string,fields:Params={}):Notice=>({ledger:'information',kind:'meritConfirmed',
    data:{characterId:'M',confirmed:true,sourceEventId:meritKind,meritKind,revisionId,...fields}});
  tick('C4',3,[fact('spyDetected','1',{confirmed:false})]);expect(state.merits[0]!.politicalMerit).toBe(45);
  const facts=[fact('spyDetected','1')];
  expect(tick('C4',7,facts)).toHaveLength(1);expect(tick('C4',7,facts)).toEqual([]);
  expect(state.merits[0]!.politicalMerit).toBe(53);
  tick('C4',11,[...facts,fact('defeated','1',{defeated:250})]);expect(state.merits[0]!.politicalMerit).toBe(55);
  const revise=fact('defeated','2',{defeated:90});
  tick('C4',15,[revise,revise]);expect(state.merits[0]!.politicalMerit).toBe(53);
  tick('C4',19,[fact('production','1',{gold:199,grain:201}),fact('recommended','1')]);
  expect(state.merits[0]!.politicalMerit).toBe(61);
  expect(canonical(politics.view(state,fixture().world.seats[0]!,fixture().world))).not.toContain('spyDetected');
});
test('ROLE-009~011: exclusive answer, two real signers, evidence, C4 verdict, next W0 demotion',()=>{
  const {state,tick,order,world}=fixture();
  order('enableTrial',trial);tick('M0',0);
  order('command',{orderId:'task',targetSeatId:'minister',unitId:'u'});tick('M4',0);
  expect(order('answer',{orderId:'task',response:'refuse'},0,'minister').reject).toBeUndefined();
  expect(order('answer',{orderId:'task',response:'obey'},0,'minister').reject).toBe('alreadyAnswered');
  const args={caseId:'case',targetSeatId:'minister',charge:'disobedience',evidenceId:'task',sanction:'demote'};
  order('endorse',args);order('endorse',args);
  expect(order('impeach',args).reject).toBe('insufficientSupport');
  order('endorse',args,0,'officer');expect(order('impeach',args).reject).toBeUndefined();
  expect(tick('C3',3).filter(e=>e.kind==='moraleAdjustment')).toHaveLength(3);
  expect(tick('C3',3)).toEqual([]);tick('C4',3);
  order('vote',{motionId:'case',choice:'yes'},4);tick('M4',4);
  expect(tick('C4',7).filter(x=>x.kind==='sanctionOrdered')).toHaveLength(1);
  expect(tick('C4',7)).toEqual([]);expect(world.seats[2]!.role).toBe('minister');
  tick('W0',8);expect(world.seats[2]!.role).toBe('general');
});

test('G06: four W5 samples, with and without effective travel, are handed off only once',()=>{
  for(const travelling of [false,true]){
    const {world,tick,order,state}=fixture();
    tick('M0',0);
    if(travelling){
      world.roads[0]!.cost=4;
      expect(order('appoint',appointment).reject).toBeUndefined();tick('M4',0);
    }
    for(const [week,e] of [250,500,700,950].entries()){
      tick('W0',week);tick('W1',week);
      const lane:Notice={ledger:'authority',kind:'governed',data:{cityId:'B',efficiency:travelling?250:e,siege:false}};
      tick('W5',week,[lane]);expect(tick('W5',week,[lane])).toEqual([]);
    }
    expect(state.samples.map(x=>x.twiceRisk)).toEqual(travelling?[6,6,6,6]:[12,6,2,0]);
    expect(tick('C3',3).find(x=>x.kind==='alienationAdjustment')?.data).toEqual({cityId:'B',monthId:0,delta:3,vacuumWeeks:travelling?4:3});
    expect(tick('C3',3)).toEqual([]);expect(world.cities[1]!.alienation).toBe(0);
  }
});
test('G11: core batch preflight rejects two operations on one point, or commits both atomically',async()=>{
  const {runModules}=await import('../engine/core/modules.ts');
  for(const points of [1,2]){
    const {world,state,tick}=fixture();tick('M0',0);tick('W0',0);
    world.remaining=[{seatId:'officer',points}];
    const host={...world,domains:{politics:state}};
    const orders:Action[]=['create','disable'].map((operation,sequence)=>({kind:'act',domain:'politics',seatId:'officer',
      weekIndex:0,sequence,intentId:'bat'+sequence,batchId:'batch',action:'plan',args:sequence===0?
        {planId:'pair',operation,unitId:'u',templateId:'hold'}:{planId:'pair',operation}}));
    const events=runModules(host,{phase:'W0',weekIndex:0,digest:()=>{throw Error('unexpected roll');},orders:orders.reverse(),events:[],lockedIds:[],besiegedIds:[],hungryIds:[],states:{}},
      {food:0,people:0,gold:0});
    expect(host.remaining[0]!.points).toBe(points===1?1:0);
    expect(host.domains.politics.plans.length).toBe(points===1?0:1);
    expect(events.filter(x=>x.kind==='accepted')).toHaveLength(points===1?0:2);
    if(points===2)expect(host.domains.politics.plans[0]!.active).toBeFalse();
  }
});

test('G11: repeated same batch input is normalized before WAL is reserved; restore preserves the receipt',async()=>{
  const {createWorld,advanceBy,save,restore}=await import('../engine/core/kernel.ts');
  const {world}=fixture();
  const {worldSeed,worldId,randomProfile,cities,roads,units,seats}=world;
  const genesis={worldSeed,worldId,randomProfile,cities,roads,units,seats};
  const create:Action={kind:'act',domain:'politics',action:'plan',seatId:'officer',intentId:'new',weekIndex:0,sequence:1,
    batchId:'both',args:{operation:'create',planId:'p',unitId:'u',templateId:'hold'}};
  const disable:Action={...create,intentId:'stop',sequence:2,args:{operation:'disable',planId:'p'}};
  const run=(intents:Action[])=>advanceBy(createWorld({genesis,facts:[],domains:['politics'],intents},rules,digest),12,digest);
  const one=run([create,disable]),twice=run([disable,create,create,disable]);
  expect(twice.commits).toEqual(one.commits);
  expect(twice.commits[0]!.events.filter(e=>e.kind==='planAdmission')).toHaveLength(2);
  expect(twice.state.remaining.find(x=>x.seatId==='officer')?.points).toBe(0);
  expect(restore(save(twice,digest),rules,digest).state).toEqual(twice.state);
});
test('petition defers without penalty; unity and unpriced gifts fail closed',()=>{
  const {state,order,tick,context}=fixture();
  tick('M0',0);order('command',{orderId:'c',unitId:'u',targetSeatId:'officer'});tick('M4',0);
  expect(order('answer',{orderId:'c',response:'petition'},0,'officer').events.some(x=>x.kind==='loyaltyAdjustment')).toBeFalse();
  expect(state.commands[0]!.status).toBe('petition');
  expect(order('answer',{orderId:'c',response:'refuse'},0,'officer').reject).toBe('alreadyAnswered');
  expect(order('reward',{chargeId:'fake',cityId:'A'}).reject).toBe('paymentRequired');
  openPoliticalWeek(state,{...context('W0',1),besiegedIds:['A']});
  expect(order('propose',{motionId:'a',topic:'pacify',cityId:'B'},1).reject).toBe('unityLock');
});
