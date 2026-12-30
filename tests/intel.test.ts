import {beforeAll,expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {Action,Context,Frame,Notice,Params} from '../protocol/domain.ts';
import type {Phase,Script} from '../protocol/model.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {intel} from '../engine/rules/intel.ts';
import {domainInputs} from '../engine/core/queries.ts';
import {postLinkedReceipts} from '../engine/ledgers/receipts.ts';
import {advanceBy,createWorld,project,projectEvents,restore,save,type Session} from '../engine/core/kernel.ts';
import {canonical} from '../engine/core/canonical.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

let rules:CompiledRuleset;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);});
const run=(script:Script,n:number)=>advanceBy(createWorld(script,rules,digest),n,digest);
const log=(s:Session,kind:string)=>s.commits.flatMap(x=>x.events).filter(e=>e.kind===kind).map(e=>e.data);
function fixture():Script {
  const s:Script=JSON.parse(readFileSync('scenarios/court.json','utf8'));
  s.domains=['intel'];s.intents=[];s.facts=[];
  s.genesis.seats.push({id:'local',role:'governor',cityId:'A',factionId:'north',weeklyActionLimit:3,politics:80});
  return s;
}
function act(intentId:string,action:string,args:Params,sequence=0,weekIndex=0,seatId='commander',domain='intel'):Action {
  return {kind:'act',domain,intentId,action,args,sequence,weekIndex,seatId};
}
function trial(domains?:Record<string,unknown>) {
  const g=fixture().genesis;
  const world:Frame={...g,weekIndex:0,rosters:[],letters:{A:3},remaining:[],controls:[]};
  const state=intel.init(world);
  function step(phase:Phase,weekIndex:number,o:Action|null=null,events:Notice[]=[],lockedIds:string[]=[]) {
    // Standalone reducer tests count their own spending; only the host posts shared fees.
    const states=domains?domainInputs('intel',domains,{},[]):{sharedBudget:false};
    const ctx:Context={world,weekIndex,phase,events,states,orders:[],lockedIds,hungryIds:[],besiegedIds:[],
      actor:world.seats.find(a=>a.id===o?.seatId)??null};
    return intel.apply(state,ctx,o);
  }
  return {world,state,step,view:(id='commander')=>intel.view(state,world.seats.find(a=>a.id===id)!,world)};
}
const profile={fame:50,loyalty:60,previousLoyalty:55,reputation:60,intellect:80,discernment:true};
const target={personId:'local'};
test('G17: half-width 15 → 6, distinct signs, cooldown across month, real loyalty for recruitment',()=>{
  const t=trial();
  t.step('M4',8,act('envoy','profile',profile,0,8));
  t.step('M4',8,act('person','profile',profile,0,8,'local'));
  t.step('M4',8);
  expect(t.view()).toMatchObject({clues:[{halfWidth:15,attitude:null}]});
  expect(t.step('W0',8,act('visit','visit',target,1,8)).reject).toBeUndefined();
  t.step('W5',8);
  expect(t.view()).toMatchObject({clues:[{halfWidth:6,attitude:'安分',trend:'↑',interval:[{low:74,high:86,attributeId:'intellect'}]}]});
  expect(t.step('W0',11,act('early','visit',target,0,11)).reject).toBe('visitCoolingDown');
  const rumor={observerId:'commander',subjectId:'local',cityId:'A',bias:-5,sign:true};
  t.step('W0',11,act('r1','rumor',rumor,1,11));
  t.step('W0',11,act('r2','rumor',rumor,2,11));
  expect(t.view()).toMatchObject({clues:[{attitude:'安分',signFlags:{resentful:true}}]});
  t.step('M0',12);
  t.step('W0',12,act('r3','rumor',{...rumor,cityId:'B',bias:8},0,12,'local'));
  expect(t.view()).toMatchObject({clues:[{attitude:'难测'}],rumors:[{bias:-3,conflict:true},{bias:-3,conflict:true},{bias:8,conflict:true}]});
  t.step('M4',12,act('update','profile',{...profile,loyalty:70},1,12,'local'));
  t.step('M4',12,act('wish','preference',{envoyId:'commander',relation:40,wishMet:true,hostile:true},2,12,'local'));
  expect(t.step('W0',12,act('again','visit',target,3,12)).reject).toBeUndefined();
  t.step('W0',12,act('try','recruit',target,4,12));
  expect(t.step('W5',12).events).toContainEqual({ledger:'information',kind:'recruitmentScored',data:{contactId:'try',delta:23}});
  expect(canonical(t.view())).not.toMatch(/loyalty|delta|previousLoyalty/);
  expect(t.view('observer')).toMatchObject({rumors:[],contacts:[]});
});
const report=(pageId:string,difficulty=65)=>({cityId:'A',pageId,voucherId:'v'+pageId,reported:40,difficulty});
const payment=(id:string):Notice=>({ledger:'material',kind:'paymentPosted',data:{chargeId:'v'+id,cityId:'A',walletId:'city:A',paid:100}});
const query={cityId:'A',caseId:'A',method:'covert'};
test('INF-007: shared quota is read again after posting, never charged twice by intel',()=>{
  const pool={factionId:'north',factionQuota:2};
  const domains={politics:{pools:[pool]}};
  const t=trial(domains);
  t.step('W0',0,act('file','report',report('A')));
  for(const n of [2,1]){
    const order=act('read'+n,'inquire',query);
    const result=t.step('W0',0,order);
    expect(result.reject).toBeUndefined();
    expect(pool.factionQuota).toBe(n);
    expect(postLinkedReceipts(t.world,domains,order,result.events,id=>id==='politics'?domains.politics:undefined)).toBeUndefined();
    expect(pool.factionQuota).toBe(n-1);
  }
  expect(t.step('W0',0,act('empty','inquire',query)).reject).toBe('insufficientBudget');
  expect(t.state.inquiries).toHaveLength(2);
});

test('INF-011: only a node of the target faction substitutes for a bureau listing',()=>{
  const tech=[{factionId:'north',nodeId:'own'},{factionId:'south',nodeId:'forge',chainId:'private'}];
  const t=trial({economy:{tech}});
  const fee:Notice={kind:'paymentPosted',ledger:'material',data:{chargeId:'fee',cityId:'A',seatId:'commander',
    walletId:'private:commander',purpose:'anonymousSpy',status:'paid',paid:5,amount:5}};
  const spy=(nodeId:string)=>t.step('W0',0,act(nodeId,'spy',{cityId:'A',targetCityId:'E',nodeId,
    acquisition:85,exposure:0,delayMonths:1,voucherId:'fee'}),[fee]);
  expect(spy('own').reject).toBe('missingSpyInputs');
  expect(spy('private').reject).toBe('missingSpyInputs');
  expect(spy('forge').reject).toBeUndefined();
  expect(t.state.operations).toMatchObject([{nodes:['forge']}]);
  t.step('W5',0);
  expect(t.view()).toMatchObject({operations:[{materialRefs:['forge']}]});
  expect(canonical(t.view())).not.toContain('chainId');
});
test('G18: canonical twenty reads, three originals, transfer after fourth, no rolls or double consumption',()=>{
  const t=trial();t.world.randomProfile='low';
  for (const id of ['C','A','B']) t.step('W0',0,act('file'+id,'report',report(id)));
  for (const id of ['z','c','b','a']) expect(t.step('W0',0,act(id,'inquire',query)).reject).toBeUndefined();
  const {events}=t.step('W5',0,null,['C','A','B'].map(payment));
  const reads=events.filter(e=>e.kind==='covertChecked').map(e=>e.data);
  expect(reads).toMatchObject([{inquiryId:'a',rumor:15},{inquiryId:'b',rumor:30},{inquiryId:'c',rumor:45},
    {inquiryId:'z',rumor:60,checkCount:4,pageRefs:[...'ABCABCABCABCABCABCAB']}]);
  expect(events.filter(e=>e.kind==='ledgerTransferTriggered')).toHaveLength(1);
  expect(events.filter(e=>/roll/i.test(e.kind))).toHaveLength(0);
  expect(t.state.checks).toHaveLength(3);
  expect(t.step('W5',0).events).toEqual([]);
  expect(t.step('W0',1,act('fifth','inquire',query,1,1)).reject).toBe('insufficientBudget');
  expect(t.view('observer')).toMatchObject({reports:[],checks:[],transfers:[]});
});
test('INF-004/006: 24 weeks, two letters read 65 not 66, missing vouchers cannot establish guilt',()=>{
  for (const difficulty of [65,66]) {
    const t=trial();
    t.step('W0',10,act('file','report',report('A',difficulty),0,10,'local'));
    t.step('W5',10,null,[payment('A')]);
    const args={...query,method:'open',letters:2};
    t.world.units[0]!.cityId='A';
    expect(t.step('W0',33,act('battle','inquire',args,0,33),[],[t.world.units[0]!.id]).reject).toBe('battleInspectionLocked');
    expect(t.step('W0',33,act('read','inquire',args,1,33)).events[0]!.data).toMatchObject({threshold:65,cityWorkOrder:2});
    expect(t.step('W0',33,act('more','inquire',args,2,33)).reject).toBe('insufficientBudget');
    t.step('W5',33);
    expect(t.view()).toMatchObject({checks:difficulty===65?[{actual:100,difference:60}]:[],reports:[{reported:40}],evidence:[]});
    expect(t.view('local')).toMatchObject({checks:[]});
    const replacement=structuredClone(t.world);
    replacement.seats[0]!.characterId='replacement';
    expect(intel.view(t.state,replacement.seats[0]!,replacement)).toMatchObject({checks:[],reports:[],inquiries:[]});
    expect(t.step('W0',34,act('late','inquire',args,1,34)).reject).toBe('windowExpired');
    expect(t.step('C4',35,act('fake','publish',{caseId:'A'},1,35)).reject).toBe('insufficientProof');
  }
});
const bureau={cityId:'A',nodeId:'forge',secondNodeId:'bellows',level:2,decoyLimit:1};
const application={cityId:'A',nodeId:'forge'};
test('G28: sole W0 reservation, retry and reverse input, failed three-action batch, no planting after revocation',()=>{
  const script=fixture();
  const plant=act('plant','plantDecoy',{applicationId:'apply'},2);
  script.intents=[act('b','bureau',bureau),act('apply','applyDecoy',application,1),plant,plant,
    ...[3,4,5].map(n=>({...act('visit'+n,'visit',target,n),batchId:'three'}))];
  const s=run(script,12);
  expect(log(s,'decoysPlanted')).toHaveLength(1);
  expect(project(s,'commander').remaining).toBe(2);
  expect(log(s,'rejected')).toMatchObject([{reason:'NO_WAL'},{reason:'NO_WAL'},{reason:'NO_WAL'}]);
  expect(project(s,'observer').domains.intel).toMatchObject({decoys:[]});
  expect(run({...script,intents:[...script.intents].reverse()},12).commits).toEqual(s.commits);
  expect(restore(JSON.parse(canonical(save(s,digest))),rules,digest).commits).toEqual(s.commits);
  const t=trial();t.step('M4',0,act('b','bureau',bureau));
  expect(t.step('M4',0,act('two','applyDecoy',{...application,secondNodeId:'bellows'})).reject).toBe('invalidDecoyCount');
  t.step('M4',0,act('apply','applyDecoy',application));
  expect(t.view()).toMatchObject({decoys:[]});
  t.world.seats[0]!.role='general';
  expect(t.step('W0',0,plant).reject).toBe('outOfScope');
  expect(t.state.applications[0]!.planted).toBeFalse();
});

test('G33: private incident references disappear from bystander snapshots and streams; court settles once',()=>{
  function scenario(incidentId:string,actorId:string,release:'private'|'C4') {
    const s=fixture();
    s.genesis.cities.push({...s.genesis.cities[0]!,id:'F',ownerId:'west',capitalId:'F'});
    s.genesis.seats.push({id:'third',role:'ruler',factionId:'west',weeklyActionLimit:3});
    s.facts=[{kind:'incident',weekIndex:0,loss:30,victimId:'north',actorId,incidentId,release}];
    s.intents=[{kind:'investigate',intentId:'seek',incidentId,seatId:'commander',weekIndex:1,sequence:0},
      act('copy','transfer',{caseId:incidentId,recipientId:'third'},0,2)];
    return run(s,78);
  }
  const a=scenario('secretOne','south','private'), b=scenario('secretTwo','west','private');
  expect(project(a,'local')).toEqual(project(b,'local'));
  expect(projectEvents(a,'local')).toEqual(projectEvents(b,'local'));
  expect(project(a,'local').court).toMatchObject({losses:[{loss:30}],evidence:[],notices:[]});
  expect(project(a,'third').domains.intel).toMatchObject({evidence:[{actorId:'south',establishedWeekIndex:1}]});
  expect(log(a,'responsibilityApplied')).toHaveLength(0);
  const c=scenario('late','west','C4');
  expect(log(c,'responsibilityApplied')).toHaveLength(1);
  expect(log(c,'casePublished')).toHaveLength(1);
});

test('ECO-010: C2 false report is not a W5 fact, audit does not overwrite troops or leak through a copy',()=>{
  const s=fixture();s.domains=['economy','intel'];
  s.genesis.seats.find(x=>x.id==='local')!.cityId='C';
  const audit={cityId:'C',caseId:'fake',method:'open',letters:1};
  s.intents=[act('fake','falseReport',{unitId:'garrison',claim:'troops',ratePermille:1400},0,3,'local','economy'),
    act('early','inquire',audit,1,3),act('audit','inquire',audit,0,4),
    act('forbidden','publish',{caseId:'fake'},0,7,'observer'),act('publish','publish',{caseId:'fake'},1,7)];
  const first=run(s,39);
  expect(log(first,'inquiryAccepted')).toHaveLength(0);
  expect(project(first,'commander').domains.intel).toMatchObject({reports:[{reported:140}],checks:[],evidence:[]});
  const mid=advanceBy(first,12,digest);
  expect(project(mid,'commander').domains.intel).toMatchObject({checks:[{actual:100,difference:-40}],evidence:[{actorId:'local'}]});
  expect(project(mid,'observer').domains.intel).toMatchObject({reports:[],checks:[],evidence:[],notices:[]});
  const end=advanceBy(mid,27,digest);
  expect(end.state.units.find(u=>u.id==='garrison')!.troopCount).toBe(100);
  expect(log(end,'casePublished')).toHaveLength(1);
  expect(project(end,'observer').domains.intel).toMatchObject({notices:[{publicFactId:'intel.1',actorId:'local'}]});
  expect(canonical(project(end,'observer').domains.intel)).not.toContain('fake');
});

test('INF-011/012: funded spy, true and decoy channels, delayed exposure is not attribution',()=>{
  const s=fixture();s.domains=['economy','intel'];
  const eco=(id:string,action:string,args:Params,n:number)=>act(id,action,args,n,0,'commander','economy');
  const spy={cityId:'A',targetCityId:'E',nodeId:'forge',secondNodeId:'bellows',acquisition:85,exposure:60,delayMonths:2,voucherId:'fee'};
  s.intents=[eco('fund','fundBank',{cityId:'A',amount:20},0),
    eco('loan','borrow',{cityId:'A',loanId:'cash',amount:10,wallet:'privateGold',cutoff:'beforePayment',priority:'interestFirst'},1),
    eco('price','quote',{cityId:'A',chargeId:'fee',wallet:'privateGold',purpose:'anonymousSpy',baseGold:5},2),
    eco('pay','pay',{chargeId:'fee'},3),act('mission','spy',spy,4),act('reuse','spy',spy,5),
    act('office','bureau',{...bureau,cityId:'E'},0,0,'observer'),
    act('request','applyDecoy',{...application,cityId:'E'},1,0,'observer'),
    act('plant','plantDecoy',{applicationId:'request'},2,0,'observer')];
  const first=run(s,12);
  expect(log(first,'spyResolved')).toMatchObject([{acquisitionTier:'完整链',trueNodeIds:['bellows']}]);
  expect(project(first,'commander').domains.intel).toMatchObject({operations:[{materialRefs:['bellows','forge']}]});
  expect(project(first,'observer').domains.intel).toMatchObject({operations:[],traces:[]});
  const later=advanceBy(first,66,digest);
  expect(log(later,'techMaterial')).toMatchObject([{nodeId:'bellows',weekIndex:0}]);
  expect(log(later,'spyTraceDue')).toHaveLength(0);
  const due=advanceBy(later,12,digest);
  expect(project(due,'observer').domains.intel).toMatchObject({traces:[{cityId:'E',dueMonthIndex:2,exposureTier:'确证活动'}],evidence:[]});
  expect(canonical(project(due,'observer').domains.intel)).not.toMatch(/commander|mission|actorId/);
  expect(log(due,'responsibilityApplied')).toHaveLength(0);
  expect(log(due,'techAdvanced')).toHaveLength(0);
});
