import {expect,test} from 'bun:test';
import {canonical} from '../engine/core/canonical.ts';
import {advance,advanceBy,createWorld,project,projectEvents,restore,save,type Session} from '../engine/core/kernel.ts';
import type {Script} from '../protocol/model.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

const rules=await loadRuleset('.','standard',digest);
const base:Script=await Bun.file('scenarios/court.json').json();
const run=(s:Script,steps:number)=>advanceBy(createWorld(s,rules,digest),steps,digest);
const resume=(s:Session)=>restore(JSON.parse(canonical(save(s,digest))),rules,digest);
const read=(s:Session,seat='commander')=>(projectEvents(s,seat) as {kind:string;weekIndex:number;data:Record<string,unknown>}[])
  .filter(e=>['credibilityClosed','casePublished','credibilityBasis'].includes(e.kind));
const notice={publicFactId:'diplomacy.1',liableFactionId:'south',actionType:'declaration',assessed:20};
const ambush={publicFactId:'court.1',liableFactionId:'south',actionType:'ambush',assessed:25};
function fixture(ids:string[],war=true):Script {
  const s=structuredClone(base);
  s.domains=['treaties'];
  s.facts=ids.map(incidentId=>({kind:'incident',incidentId,weekIndex:0,actorId:'south',victimId:'north',release:'W5',loss:30}));
  s.intents=ids.map((incidentId,sequence)=>({kind:'investigate',seatId:'commander',incidentId,sequence,weekIndex:1,intentId:'seek.'+sequence}));
  if(war)s.intents.push({kind:'act',domain:'treaties',action:'declareWar',args:{targetId:'north',cause:'fabricated'},
    intentId:'originalDeclaration',sequence:0,seatId:'observer',weekIndex:0});
  return s;
}

test('DIP-006/007: only diplomacy, mixed liabilities and monthly cap all close once, with every basis',()=>{
  for(const [n,deduction,next,tier] of [[0,20,70,'可盟'],[1,45,45,'观望'],[2,50,40,'观望']] as const){
    const s=fixture(['privateA','privateB'].slice(0,n)),before=run(s,38);
    expect(read(before)).toEqual([]);
    const end=advance(resume(before),digest);
    const facts=[notice,...Array.from({length:n},(_,i)=>({...ambush,publicFactId:`court.${i+1}`}))];
    for(const {id} of s.genesis.seats){
      const rows=read(end,id);
      expect(rows.filter(e=>e.kind==='casePublished').map(e=>e.data)).toEqual(expect.arrayContaining(facts));
      expect(rows).toHaveLength(facts.length+1);
      expect(rows.filter(e=>e.kind==='credibilityClosed').map(e=>e.data)).toEqual([{factionId:'south',deduction,next,tier}]);
      expect(canonical(rows)).not.toMatch(/responsibilityId|originalDeclaration|privateA|privateB|behaviorRef|releasePhase/);
      expect(project(end,id).court).toMatchObject({credibility:[{factionId:'north',credibility:90},{factionId:'south',credibility:next,tier}]});
      expect(project(end,id).domains.treaties).toMatchObject({notices:[notice]});
    }
    const retry=run({...s,intents:[...s.intents.toReversed(),s.intents[0]!]},39);
    expect(retry.commits).toEqual(end.commits);
    expect(read(advanceBy(resume(end),39,digest))).toEqual(read(end));
  }
});

test('VIEW-001: missing or mismatched evidence and partial totals abort C6 without a published delta',()=>{
  const s=run(fixture(['secret']),38),draft=s.candidate!,before=canonical([s.state,s.history,s.commits]);
  const events=draft.events,attempt=(rows:typeof events)=>advance({...s,candidate:{...draft,events:rows}},digest);
  for(const e of events.filter(e=>['casePublished','credibilityClosed','treatyDebit','treatyPenalty','responsibilityApplied'].includes(e.kind))){
    expect(()=>attempt(events.filter(row=>row!==e))).toThrow('MISSING_PUBLIC_BASIS');
  }
  const treaty=events.find(e=>e.source==='treaties'&&e.kind==='casePublished')!;
  const changed=(patch:object)=>events.map(e=>e===treaty?{...e,...patch}:e);
  expect(()=>attempt(changed({source:'core'}))).toThrow('MISSING_PUBLIC_BASIS');
  expect(()=>attempt(changed({data:{publicFactId:'diplomacy.1',publicFacts:{...notice,assessed:19}}}))).toThrow('MISSING_PUBLIC_BASIS');
  expect(()=>attempt([...events,treaty])).toThrow('MISSING_PUBLIC_BASIS');
  expect(()=>attempt(events.map(e=>e.kind==='treatyDebit'?{...e,data:{...e.data as object,amount:1}}:e))).toThrow('MISSING_PUBLIC_BASIS');
  expect(()=>attempt(events.map(e=>e.kind==='credibilityClosed'?{...e,data:{...e.data as object,deduction:25}}:e))).toThrow('MISSING_PUBLIC_BASIS');
  expect(canonical([s.state,s.history,s.commits])).toBe(before);
  expect(s.commits).toHaveLength(4);
  expect(read(advance(resume(s),digest))).toHaveLength(3);
});

test('INF-010: diplomatic C4 first release announces now and repeats only its basis with next month’s debit',()=>{
  const s=fixture([],false);
  s.intents=[base.intents.find(i=>i.kind==='attack')!,{kind:'act',domain:'treaties',action:'reviewProof',args:{incidentId:'treaty.1'},
    intentId:'review',sequence:0,seatId:'observer',weekIndex:3}];
  const first=run(s,39),before=advanceBy(resume(first),38,digest),draft=before.candidate!;
  const basis={publicFactId:'diplomacy.1',liableFactionId:'north',actionType:'surprise',assessed:25};
  expect(read(first)).toMatchObject([{kind:'casePublished',weekIndex:3,data:basis}]);
  expect(()=>advance({...before,candidate:{...draft,events:draft.events.filter(e=>e.kind!=='credibilityBasis')}},digest)).toThrow('MISSING_PUBLIC_BASIS');
  const end=advanceBy(resume(before),40,digest);
  expect(read(end)).toMatchObject([{kind:'casePublished',weekIndex:3,data:basis},{kind:'credibilityBasis',weekIndex:7,data:basis},
    {kind:'credibilityClosed',weekIndex:7,data:{factionId:'north',deduction:25,next:65,tier:'可盟'}}]);
  expect(projectEvents(end,'observer',projectEvents(first,'observer').length)).toEqual(projectEvents(run(s,117),'observer').slice(projectEvents(first,'observer').length));
});

test('G33: renaming a private original cannot change which public reference accompanies next month’s debit',()=>{
  function observe(original:string){
    const s=fixture([original,'middle'],false),late=s.facts[1]!;
    if(late.kind!=='incident')throw Error('fixture');
    late.release='C4';late.loss=10;
    const month=run(s,39),end=advanceBy(resume(month),39,digest);
    expect(read(end,'observer').filter(e=>e.kind==='credibilityBasis')).toHaveLength(1);
    return [month,end].map(x=>[project(x,'observer'),projectEvents(x,'observer'),x.history.public]);
  }
  expect(observe('aaa')).toEqual(observe('zzz'));
});
