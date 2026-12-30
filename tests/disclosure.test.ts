import {beforeAll,expect,test} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {Action,Params} from '../protocol/domain.ts';
import type {Script} from '../protocol/model.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import {capture} from '../engine/core/visibility.ts';
import {canonical} from '../engine/core/canonical.ts';
import {advanceBy,createWorld,project,projectEvents,restore,save,type Session} from '../engine/core/kernel.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

let rules:CompiledRuleset;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);});
function fixture():Script {
  const s:Script=JSON.parse(readFileSync('scenarios/court.json','utf8'));
  s.domains=['intel'];s.facts=[];s.intents=[];
  s.genesis.cities.push({...s.genesis.cities[0]!,id:'F',ownerId:'west',capitalId:'F'});
  s.genesis.seats.push({id:'third',factionId:'west',role:'ruler',weeklyActionLimit:3},
    {id:'local',factionId:'north',role:'governor',cityId:'B',characterId:'official',politics:0,weeklyActionLimit:3});
  return s;
}
function act(domain:string,action:string,args:Params,sequence:number,seatId='commander',weekIndex=0):Action {
  return {kind:'act',domain,action,args,intentId:action+'.'+sequence,sequence,seatId,weekIndex};
}
const seek=(incidentId:string,sequence=0)=>({kind:'investigate' as const,incidentId,sequence,
  seatId:'commander',weekIndex:1,intentId:'seek.'+sequence});
const run=(s:Script,steps:number)=>advanceBy(createWorld(s,rules,digest),steps,digest);
const log=(s:Session,kind:string)=>s.commits.flatMap(c=>c.events).filter(e=>e.kind===kind);
function resume(s:Session) {
  const restored=restore(JSON.parse(canonical(save(s,digest))),rules,digest);
  expect(restored.commits).toEqual(s.commits);
  return restored;
}
function closed(s:Session,months:number) {
  expect(s.commits).toHaveLength(5*months);
  for(let m=0;m<months;m++) {
    const block=s.commits.slice(5*m,5*m+5);
    expect(block.map(c=>c.kind)).toEqual(['week','week','week','week','month']);
    expect(block[4]!.weekRefs).toEqual(block.slice(0,4).map(c=>c.hash));
  }
}
const stream=(s:Session,seatId:string)=>projectEvents(s,seatId) as {seq:number;kind:string;phase:string;data:Params}[];

test('G15: anonymous loss cannot name the real actor or a third party as suspect',()=>{
  const s=fixture(),incidentId='hiddenRaid';
  s.domains=['intel','treaties'];
  s.facts=[{kind:'incident',incidentId,actorId:'south',victimId:'north',loss:30,release:'private',weekIndex:0}];
  for(const [i,targetId] of ['south','west'].entries()) {
    for(const field of ['actorId','suspectId']) {
      expect(()=>createWorld({...s,intents:[{...seek(incidentId),[field]:targetId}]},rules,digest)).toThrow('unexpected field '+field);
    }
    s.intents.push(act('treaties','classifyCause',{targetId,incidentId},i,'commander',4),
      act('treaties','declareWar',{targetId,incidentId,cause:'suspected'},i+2,'commander',4));
  }
  const first=run(s,12),end=advanceBy(resume(first),66,digest);
  closed(end,2);
  for(const state of [first,end]) {
    const view=project(state,'commander'),rows=stream(state,'commander');
    expect(view.court).toMatchObject({losses:[{loss:30}],evidence:[],notices:[]});
    expect(rows.filter(e=>e.kind==='lossObserved')).toMatchObject([{phase:'W6',data:{loss:30}}]);
    expect(canonical([view,rows])).not.toMatch(/actorId|suspectId|hiddenRaid|responsibilityId/);
  }
  expect(log(end,'causeClassified').map(e=>e.data)).toMatchObject(['south','west'].map(targetId=>({targetId,strength:'none',proofRefs:[]})));
  expect(log(end,'rejected')).toMatchObject([2,3].map(i=>({phase:'M4',data:{id:'declareWar.'+i,reason:'invalidCause'}})));
  for(const kind of ['warDeclared','declarationCostRecorded','responsibilityApplied','treatyDebit','credibilityClosed'])
    expect(log(end,kind)).toHaveLength(0);
  expect(end.state.court.scores.map(x=>x.published)).toEqual([90,90,90]);
  expect(end.commits).toEqual(run(s,78).commits);
});

test('G28: M4 decoy retry plants once, but W0 dismissal preserves the entire newly opened wallet',()=>{
  for(const dismiss of [false,true]) {
    const s=fixture();s.domains=['intel','politics'];
    const nodes={cityId:'B',nodeId:'forge'};
    const apply=act('intel','applyDecoy',nodes,1,'local');
    const plant=act('intel','plantDecoy',{applicationId:apply.intentId},2,'local');
    s.intents=[act('intel','bureau',{...nodes,level:2,decoyLimit:1},0),apply,apply,plant,plant];
    if(dismiss)s.intents.push(act('politics','dismiss',{targetSeatId:'local'},1));
    else s.intents.push(act('intel','profile',{fame:50,loyalty:60,reputation:60,intellect:80,discernment:false},1),
      ...[3,4,5].map(i=>({...act('intel','recommend',{personId:'commander'},i,'local'),batchId:'three'})));
    const m4=run(s,5);
    expect(m4.commits).toHaveLength(0);
    expect(m4.candidate!.events.filter(e=>e.kind==='decoyApplied')).toHaveLength(1);
    expect(m4.candidate!.events.some(e=>e.kind==='decoysPlanted'||e.kind==='weekBudgetOpened')).toBeFalse();
    expect(m4.candidate!.state.domains.intel).toMatchObject({applications:[{id:apply.intentId,planted:false}]});
    const week=advanceBy(resume(m4),7,digest);
    const budget=log(week,'weekBudgetOpened').filter(e=>(e.data as Params).seatId==='local');
    expect(budget).toMatchObject([{phase:'W0',data:{weeklyActionsLeft:dismiss?2:3}}]);
    expect(log(week,'decoyApplied')).toMatchObject([{phase:'M4',data:{applicationId:apply.intentId}}]);
    expect(log(week,'decoysPlanted')).toHaveLength(dismiss?0:1);
    expect(week.state.domains.intel).toMatchObject({applications:[{planted:!dismiss}]});
    expect(project(week,'local').remaining).toBe(2);
    expect(project(week,'local').domains.intel).toMatchObject({decoys:dismiss?[]:[{cityId:'B',nodes:['forge']}]});
    if(dismiss) {
      expect(log(week,'officeChanged')).toMatchObject([{phase:'W0',data:{seatId:'local',reason:'dismiss'}}]);
      expect(log(week,'rejected')).toMatchObject([{phase:'W0',data:{id:plant.intentId,reason:'outOfScope'}}]);
      expect(log(week,'accepted').some(e=>(e.data as Params).id===plant.intentId)).toBeFalse();
      const noPlant=run({...s,intents:s.intents.filter(i=>i.intentId!==plant.intentId)},12);
      expect(week.state.remaining).toEqual(noPlant.state.remaining);
    } else {
      expect(log(week,'rejected')).toMatchObject([3,4,5].map(i=>({data:{id:'recommend.'+i,reason:'NO_WAL'}})));
      expect(log(week,'accepted').filter(e=>(e.data as Params).id===plant.intentId)).toMatchObject([{phase:'W0',data:{remaining:2}}]);
    }
    const end=advanceBy(resume(week),27,digest);
    closed(end,1);
    expect(log(end,'decoysPlanted')).toHaveLength(dismiss?0:1);
    expect(end.commits).toEqual(run({...s,intents:s.intents.toReversed()},39).commits);
  }
});

// A second, independently releasable investigation gives the bystander a real
// award. The private +8 must not change its alias, amount or visible position.
function disclosure(incidentId:string,actorId:string,release:'private'|'C4',publicSource='middleOriginal') {
  const s=fixture();
  const loss={kind:'incident' as const,victimId:'north',weekIndex:0};
  s.facts=[{...loss,actorId,incidentId,loss:30,release},
    {...loss,actorId:'west',incidentId:publicSource,loss:10,release:'C4'}];
  s.intents=[seek(incidentId),seek(incidentId,1),seek(publicSource,2)];
  return s;
}

test('G33: private actor and original are invisible beside a real public merit; C4 release debits once',()=>{
  const a=disclosure('aaaSecret','south','private'),b=disclosure('zzzSecret','west','private');
  const observed=(s:Session)=>[project(s,'local'),projectEvents(s,'local'),s.state.visibility.public];
  const first=run(a,19),other=run(b,19);
  expect(project(first,'commander').court).toMatchObject({evidence:[{actorId:'south'},{actorId:'west'}]});
  expect(log(other,'evidenceFrozen').map(e=>e.data)).toMatchObject([{actorId:'west',incidentId:'zzzSecret'},{actorId:'west',incidentId:'middleOriginal'}]);
  expect(observed(first)).toEqual(observed(other));
  const month=advanceBy(resume(first),20,digest),changed=advanceBy(other,20,digest);
  closed(month,1);
  expect(observed(month)).toEqual(observed(changed));
  expect(observed(month)).toEqual(observed(run(disclosure('aaaSecret','south','private','anotherOriginal'),39)));
  expect(observed(month)).toEqual(observed(run({...a,intents:[seek('middleOriginal',2)]},39)));
  expect(log(month,'meritPosted')).toHaveLength(2);
  expect(month.state.court.cases.filter(c=>c.proof?.publicMeritId==='merit.1').map(c=>c.incidentId)).toEqual(['middleOriginal']);
  expect(log(month,'rejected')).toMatchObject([{data:{id:'seek.1',reason:'DUPLICATE_INQUIRY'}}]);
  const award={publicFactId:'merit.1',meritKind:'spyDetected',characterId:'actor.commander',delta:8};
  expect(project(month,'local').court).toMatchObject({publicMerits:[award],losses:[{loss:10},{loss:30}],evidence:[],
    credibility:['north','south','west'].map(factionId=>({factionId,credibility:90,tier:'卓著'}))});
  const rows=stream(month,'local');
  expect(rows.filter(e=>e.kind==='meritPublished').map(e=>e.data)).toEqual([award]);
  expect(rows.map(e=>e.seq)).toEqual(rows.map((_,i)=>i+1));
  expect(canonical(observed(month))).not.toMatch(/Secret|Original|sourceEventId|responsibilityId|incidentId|politicalMerit|releasePhase/);
  const end=advanceBy(resume(month),78,digest);
  closed(end,3);
  expect(observed(end)).toEqual(observed(advanceBy(changed,78,digest)));
  expect(projectEvents(end,'local',rows.length)).toEqual(projectEvents(end,'local').slice(rows.length));
  expect(log(end,'responsibilityApplied')).toMatchObject([{data:{liableFactionId:'west',assessed:25}}]);
  expect(project(end,'local').court).toMatchObject({publicMerits:[award]});

  const released=disclosure('aaaSecret','south','C4');
  const pending=run(released,38);
  expect(log(pending,'casePublished')).toHaveLength(0);
  const announced=advanceBy(resume(pending),1,digest);
  expect(log(announced,'responsibilityApplied')).toHaveLength(0);
  expect(log(announced,'casePublished')).toHaveLength(2);
  const beforeDebit=advanceBy(resume(announced),38,digest);
  const draft=beforeDebit.candidate!;
  const missing=draft.events.filter(e=>e.kind!=='credibilityBasis'||(e.data as Params).publicFactId!=='court.1');
  expect(()=>capture(beforeDebit.state.visibility,draft.state,missing,'C6')).toThrow('MISSING_PUBLIC_BASIS');
  expect(stream(beforeDebit,'local').filter(e=>e.kind==='credibilityClosed')).toHaveLength(0);
  const settled=advanceBy(resume(beforeDebit),40,digest);
  const publicRows=stream(settled,'local');
  expect(publicRows.filter(e=>e.kind==='credibilityBasis').map(e=>e.data)).toEqual(['south','west'].map((liableFactionId,i)=>
    ({publicFactId:'court.'+(i+1),liableFactionId,actionType:'ambush',assessed:25})));
  expect(publicRows.filter(e=>e.kind==='credibilityClosed')).toMatchObject(['south','west'].map(factionId=>
    ({phase:'C6',weekIndex:7,data:{factionId,deduction:25,next:65,tier:'可盟'}})));
  closed(settled,3);
  expect(settled.commits).toEqual(run(released,117).commits);
  expect(log(settled,'responsibilityApplied')).toMatchObject(['south','west'].map(liableFactionId=>({phase:'C3',data:{liableFactionId,assessed:25}})));
  expect(log(settled,'credibilityClosed').map(e=>e.data)).toEqual(['south','west'].map(factionId=>({monthIndex:1,factionId,deduction:25,next:65,tier:'可盟'})));
  expect(project(settled,'local').court).toMatchObject({credibility:[{credibility:90},{credibility:65},{credibility:65}]});
  expect(canonical(observed(settled))).not.toMatch(/Secret|Original|sourceEventId|responsibilityId|incidentId|politicalMerit/);
});
