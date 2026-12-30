import {beforeAll,expect,test} from 'bun:test';
import {domainInputs} from '../engine/core/queries.ts';
import {advanceBy,createWorld,restore,save} from '../engine/core/kernel.ts';
import {validateLedgers} from '../engine/core/ledgers.ts';
import {executionAbility,openWorkOrders} from '../engine/domain/authority.ts';
import {alienationAdjustment,politics,type PoliticsState} from '../engine/rules/politics.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import type {Script} from '../protocol/model.ts';
import type {Action} from '../protocol/domain.ts';

let rules:CompiledRuleset,scenario:Script;
beforeAll(async()=>{rules=await loadRuleset('.','standard',digest);scenario=await Bun.file('scenarios/season.json').json();});
const season=()=>structuredClone(scenario);
const run=(s:Script,n=39)=>advanceBy(createWorld(s,rules,digest),n,digest);
const events=(s:ReturnType<typeof run>,kind:string)=>s.commits.flatMap(c=>c.events).filter(e=>e.kind===kind);
const city=(s:ReturnType<typeof run>)=>s.state.cities.find(c=>c.id==='C')!;
const leaf=(s:Script,action:string)=>s.intents.find((i):i is Action=>i.kind==='act'&&i.action===action)!;

test('ROLE-002: direct, appointed and remote execution use different inputs, independent of efficiency',()=>{
  const w=season().genesis,b=w.cities[1]!;
  Object.assign(b,{cityMorale:30,citySecurity:30});
  expect(executionAbility(w,w.cities[0]!)).toBe(85);
  Object.assign(w.seats[2]!,{cityId:'B',role:'governor',politics:80});
  expect(executionAbility(w,b)).toBe(70);
  w.seats[2]!.role='general';
  for(const [score,n] of [[39,1],[40,2],[100,3]] as const){
    b.cityMorale=b.citySecurity=score;
    expect(executionAbility(w,b)).toBe(score);expect(openWorkOrders(w).B).toBe(n);
  }
  b.citySecurity=101;expect(()=>openWorkOrders(w)).toThrow('invalidPoolInput');
});

test('ROLE-002: Q1 B opens one letter and rejects a two-letter inquiry with politics on or off',()=>{
  for(const enabled of [false,true]){
    const d=season();d.domains=enabled?['intel','politics']:['intel'];
    d.genesis.seats[0]!.politics=90;Object.assign(d.genesis.cities[1]!,{cityMorale:30,citySecurity:30});
    d.intents=[{action:'report',args:{cityId:'B',pageId:'case',voucherId:'v',reported:2,difficulty:5}},
      {action:'inquire',args:{cityId:'B',caseId:'case',method:'open',letters:2}}].map((x,sequence)=>({...x,sequence,
        kind:'act',domain:'intel',intentId:x.action,seatId:'commander',weekIndex:0}));
    const s=run(d,12);
    expect(s.state.letters.B).toBe(1);expect(events(s,'inquiryAccepted')).toEqual([]);
    expect(events(s,'rejected').map(e=>e.data)).toEqual([{id:'inquire',seatId:'commander',reason:'insufficientBudget'}]);
    expect(events(s,'poolsOpened').filter(e=>(e.data as {factionId:string}).factionId==='north')).toHaveLength(enabled?1:0);
    leaf(d,'inquire').args.letters=1;
    const ok=run(d,12);expect(events(ok,'inquiryAccepted')).toHaveLength(1);expect(ok.state.letters.B).toBe(0);
  }
});

test('dockyard: compare the debit to the opening balance of the same city profile',async()=>{
  const d:Script=await Bun.file('scenarios/dockyard.json').json();
  for(const [morale,opening,debit] of [[90,3,1],[70,2,0]] as const){
    d.genesis.cities[2]!.cityMorale=morale;
    const unused=run({...d,intents:[]},12),actual=run(d,12);
    expect(unused.state.letters.C).toBe(opening);expect(actual.state.letters.C).toBe(opening-debit);
    expect(events(actual,'mustered')).toHaveLength(debit);
  }
});

test('GOV-002/003: season 19 + 1 - 8; a payment alone is not relief, retries and recovery agree',()=>{
  const d=season(),full=run(d);
  expect(city(full).alienation).toBe(12);
  expect(events(full,'alienationAdjustment')).toHaveLength(5);expect(events(full,'alienation')).toHaveLength(5);
  expect(events(full,'pressure')).toEqual([]);expect(events(full,'governanceSample')).toHaveLength(20);
  for(const kind of ['rewardOrdered','paymentPosted','reliefRecorded'])expect(events(full,kind)).toHaveLength(1);
  expect(events(full,'alienation').map(e=>e.data)).toContainEqual({cityId:'C',alienation:12,previous:19,delta:-7,sampleScale:2,samples:[2,2,2,2]});
  d.intents.push(leaf(d,'pay'),leaf(d,'reward'));d.intents.reverse();
  expect(advanceBy(restore(save(run(d,19),digest),rules,digest),20,digest).commits).toEqual(full.commits);
  for(const mode of ['none','paidOnly','politicsOff']){
    const data=season();
    data.intents=data.intents.filter(i=>i.kind!=='act'||(i.action!=='reward'&&(mode!=='none'||i.action!=='pay')&&
      (mode!=='politicsOff'||i.domain!=='politics')));
    if(mode==='politicsOff')data.domains=data.domains!.filter(x=>x!=='politics');
    const s=run(data);
    expect(city(s).alienation).toBe(20);expect(city(s).gold).toBe(mode==='none'?500:485);
    expect(events(s,'reliefRecorded')).toEqual([]);expect(events(s,'pressure')).toHaveLength(mode==='politicsOff'?20:0);
    expect(events(s,'governanceSample')).toHaveLength(mode==='politicsOff'?0:20);
  }
});

test('GOV-003: short payment rolls back the batch; another batch cannot borrow the paid receipt',()=>{
  for(const split of [false,true]){
    const d=season();
    if(split)leaf(d,'reward').batchId='other';else leaf(d,'pay').args.amount=14;
    const s=run(d);
    expect(events(s,'paymentPosted')).toHaveLength(split?1:0);expect(city(s).gold).toBe(split?485:500);
    expect(events(s,'rejected').map(e=>e.data)).toContainEqual({id:'act.6',seatId:'commander',reason:'paymentRequired'});
    expect(events(s,'reliefRecorded')).toEqual([]);expect(city(s).alienation).toBe(20);
  }
});

test('GOV-003: loss at W5 invalidates an actual W0 order even if control returns before C3',()=>{
  for(const lost of [false,true]){
    const draft=structuredClone(run(season(),10).candidate!);
    const {domains,worldId,worldSeed,randomProfile,cities,units,roads,seats,rosters,remaining,letters,controls}=draft.state;
    const world={worldId,worldSeed,randomProfile,cities,units,roads,seats,rosters,remaining,letters,controls,weekIndex:draft.state.weekIndex};
    const state=domains.politics as PoliticsState;
    expect(state.relief).toMatchObject([{amount:8,recorded:false}]);
    const control=world.controls.find(c=>c.cityId==='C')!;
    if(lost)control.militaryControlId='south';
    for(let weekIndex=0;weekIndex<4;weekIndex++){
      const tick=()=>politics.apply(state,{world,weekIndex,phase:'W5',events:draft.events,actor:null,lockedIds:[],hungryIds:[],
        besiegedIds:[],states:domainInputs('politics',domains,{},[]),orders:[]},null).events;
      expect(tick().filter(e=>e.kind==='reliefRecorded')).toHaveLength(!lost&&weekIndex===0?1:0);
      control.militaryControlId='north';expect(tick()).toEqual([]);
      if(weekIndex<3)expect(()=>alienationAdjustment(state,'C','north',0)).toThrow('INCOMPLETE_MONTH');
    }
    // Lost only in week 0: ceil((6 + 1 + 1 + 1) / 4) = 3, with no recovery.
    expect(state.samples.filter(x=>x.cityId==='C').map(x=>x.twiceRisk)).toEqual([lost?12:2,2,2,2]);
    expect(alienationAdjustment(state,'C','north',0).delta).toBe(lost?3:-7);
    if(!lost){
      state.relief.push({...state.relief[0]!});
      expect(()=>alienationAdjustment(state,'C','north',0)).toThrow('DUPLICATE_LEDGER_KEY');
    }
  }
});

test('GOV-003: pacification pauses growth, clamps only at C3 and never carries into the next month',()=>{
  for(const initial of [9,19]){
    const d=season();d.genesis.cities[2]!.alienation=initial;d.domains=['politics'];
    d.intents=[{kind:'act',domain:'politics',action:'pacify',seatId:'commander',intentId:'pacify',
      args:{cityId:'C'},weekIndex:0,sequence:0}];
    const week=run(d,12),month=advanceBy(week,27,digest),next=advanceBy(month,39,digest);
    expect(city(week).alienation).toBe(initial);
    expect(events(week,'reliefRecorded').map(e=>e.data)).toMatchObject([{amount:15,pauseIncrease:true}]);
    expect(city(month).alienation).toBe(initial===9?0:4);
    expect(city(next).alienation).toBe(initial===9?1:5);
    expect(events(next,'reliefRecorded')).toHaveLength(1);
  }
});

test('KERNEL-001: broken payment, missing W5 voucher, duplicate recovery and forged C3 totals are refused',()=>{
  const week=run(season(),12),month=run(season());
  const journal=week.commits[0]!.events,close=month.commits.at(-1)!.events;
  for(const kind of ['paymentPosted','rewardOrdered','reliefRecorded','governanceSample']){
    const row=journal.find(e=>e.kind===kind)!;
    expect(()=>validateLedgers(week.state,journal.filter(e=>e!==row))).toThrow();
    expect(()=>validateLedgers(week.state,[...journal,row])).toThrow();
  }
  const bad=journal.map(e=>e.kind==='paymentPosted'?{...e,data:{...e.data as object,paid:14,released:1}}:e);
  expect(()=>validateLedgers(week.state,bad)).toThrow('INVALID_PAYMENT');
  for(const kind of ['alienation','alienationAdjustment']){
    const forged=close.map(e=>e.kind===kind?{...e,data:{...e.data as object,delta:100}}:e);
    expect(()=>validateLedgers(month.state,forged)).toThrow('INVALID_ADJUSTMENT');
  }
  validateLedgers(week.state,journal);validateLedgers(month.state,close);
});
