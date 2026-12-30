import {expect,test} from 'bun:test';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import type {Action,Context,Frame,Notice,Params} from '../protocol/domain.ts';
import type {Phase,Script} from '../protocol/model.ts';
import {canonical} from '../engine/core/canonical.ts';
import {drawFor,drawRegistry} from '../engine/core/draw.ts';
import {advanceBy,createWorld,projectEvents,restore,save} from '../engine/core/kernel.ts';
import {economy} from '../engine/rules/economy.ts';
import {intel} from '../engine/rules/intel.ts';
import {life} from '../engine/rules/life.ts';
import {loadRuleset} from '../simulator/loader.ts';

const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
const paths=(await loadRuleset('.','standard',digest)).gameplay!.paths!;
const script=():Script=>JSON.parse(readFileSync('scenarios/court.json','utf8'));
const act=(intentId:string,action:string,args:Params,sequence=0,seatId='commander'):Action=>
  ({intentId,action,args,sequence,seatId,kind:'act',domain:'intel',weekIndex:0});
const report=(pageId:string)=>act('file'+pageId,'report',{pageId,cityId:'A',voucherId:'v'+pageId,reported:1,difficulty:1});
const inquire=(id:string)=>act(id,'inquire',{cityId:'A',caseId:'A',method:'covert'},1);
function context(phase:Phase,weekIndex:number,profile:Frame['randomProfile']='full'):Context {
  const world:Frame={...script().genesis,randomProfile:profile,weekIndex,controls:[],letters:{},remaining:[],rosters:[]};
  return {world,phase,weekIndex,orders:[],states:{paths},actor:null,events:[],lockedIds:[],hungryIds:[],besiegedIds:[]};
}

test('RNG-001: fixed, serializable point versions and independent object, week and index streams',()=>{
  expect(JSON.parse(canonical(drawRegistry))).toEqual(drawRegistry);
  for(const point of drawRegistry) {
    expect(Object.isFrozen(point.range)).toBeTrue();
    expect(point).toMatchObject({version:'1.0.0',visibility:'private',domain:'strategy'});
  }
  const events:Notice[]=[],inputs:string[]=[];
  const draw=(week:number)=>drawFor('private-seed',week,'W5',s=>{inputs.push(s);return digest(s);},events);
  const first=draw(48),a=first('intel.covert','A',1,17),b=first('intel.covert','B',1,17);
  expect(first('intel.covert','A',1,17)).toBe(a);
  expect(events).toHaveLength(2);
  const reverse=drawFor('private-seed',48,'W5',digest,[]);
  expect(reverse('intel.covert','B',1,17)).toBe(b);
  reverse('intel.spyDelay','A',0,3);
  expect(reverse('intel.covert','A',1,17)).toBe(a);
  first('intel.covert','A',0,17);
  draw(49)('intel.covert','A',1,17);
  expect(new Set(inputs).size).toBe(4);
  expect(JSON.parse(inputs[0]!)).toMatchObject({year:2,month:1,weekOfMonth:1,unitId:null,battleId:null,
    point:{owner:'intel',version:'1.0.0'},key:{targetId:'A',rollPointId:'intel.covert',rollIndex:1,weekIndex:48}});
  expect(canonical(events)).not.toContain('private-seed');
  expect(events[0]).toMatchObject({kind:'strategyRoll',ledger:'information',data:{value:a,range:17,visibility:'private'}});
  expect(()=>first('intel.covert','A',1,4)).toThrow('ROLL_CONFLICT');
});

test('RNG-001: deny unknown points, wrong phases, bad bounds and malformed digests before audit',()=>{
  const events:Notice[]=[];
  const draw=drawFor('s',3,'C2',()=>{throw Error('unexpected digest');},events);
  for(const id of ['weather.weekly','battle.attack','__proto__'])expect(()=>draw(id,'x',0,6)).toThrow('ROLL_UNREGISTERED');
  expect(()=>draw('life.paths','x',0,6)).toThrow('ROLL_DOMAIN');
  expect(()=>draw('economy.market','',0,6)).toThrow('ROLL_SCOPE');
  for(const i of [-1,-0,2,1.5,NaN])expect(()=>draw('economy.market','A',i,6)).toThrow('ROLL_RANGE');
  for(const n of [0,5,7,Infinity])expect(()=>draw('economy.market','A',0,n)).toThrow('ROLL_RANGE');
  expect(()=>drawFor('s',-1,'C2',digest,events)).toThrow('INVALID_WEEK');
  expect(()=>drawFor('s',3,'C2',()=>'A'.repeat(64),events)('economy.market','A',0,6)).toThrow('INVALID_DIGEST');
  expect(events).toEqual([]);
  // 2^256 mod 6 = 4. The incomplete bucket is rejected, then 11 mod 6 = 5.
  const retry=drawFor('s',3,'C2',s=>JSON.parse(s).retry===0?'f'.repeat(64):'b'.padStart(64,'0'),events);
  expect(retry('economy.market','A',0,6)).toBe(5);
  expect(events).toMatchObject([{data:{retry:1,value:5,rollIndex:0}}]);
});

test('LIFE-002 / ECO-008: shrinking weights, legacy receipts, missing point and two one-based dice',()=>{
  const ctx=context('C5',11);
  ctx.world.seats=ctx.world.seats.slice(0,1);
  const start=life.apply(life.init(ctx.world),{...ctx,phase:'M0',weekIndex:0},null).state;
  expect(()=>life.apply(start,ctx,null)).toThrow('ROLL_UNREGISTERED');
  const totals=[50,40,30],offerId='path.0.actor.commander';
  ctx.events=totals.map((total,rollIndex)=>({kind:'strategyRoll',ledger:'information',
    data:{rollPointId:'life.paths',offerId,rollIndex,total,value:total-1}}));
  const legacy=life.apply(start,ctx,null);
  expect(legacy.state.lives[0]!.offers[0]!.cards.map(c=>c.id)).toEqual(['e','d','c']);
  const calls:number[]=[];
  ctx.draw=(point,scope,i,n)=>{
    expect([point,scope,i]).toEqual(['life.paths',offerId,calls.length]);calls.push(n);return n-1;
  };
  expect(life.apply(start,ctx,null)).toEqual(legacy);
  expect(calls).toEqual(totals);
  const market=context('C2',3),state=economy.init(market.world),events:Notice[]=[];
  Object.assign(state.markets[0]!,{index:1105,demand:1});
  market.draw=drawFor('s',3,'C2',()=>'5'.padStart(64,'0'),events);
  expect(economy.apply(state,market,null).reject).toBeUndefined();
  expect(state.markets[0]).toMatchObject({index:1105,next:1344});
  expect(events.map(e=>e.data)).toMatchObject([{rollIndex:0,value:5},{rollIndex:1,value:5}]);
});

test('INF-007: twenty draws with replacement, empty after transfer, zero/low never touch the source across domains',()=>{
  for(const profile of ['full','low','zero'] as const) {
    const ctx=context('W0',0,profile),state=intel.init(ctx.world),calls:number[]=[];
    ctx.world.seats[0]!.politics=90;
    ctx.actor=ctx.world.seats[0]!;
    ctx.draw=(point,scope,i,n)=>{
      if(profile!=='full')throw Error('unexpected draw');
      expect([point,n]).toEqual(['intel.covert',3]);calls.push(i);return 1;
    };
    for(const order of [report('C'),report('A'),report('B'),...['a','b','c','d','e'].map(inquire)])
      expect(intel.apply(state,ctx,order).reject).toBeUndefined();
    const tick={...ctx,phase:'W5' as const,actor:null};
    const reads=intel.apply(state,tick,null).events.filter(e=>e.kind==='covertChecked');
    expect(reads[0]!.data).toMatchObject({pageRefs:[...(profile==='full'?'B'.repeat(20):'ABCABCABCABCABCABCAB')]});
    expect(reads[4]!.data).toMatchObject({pageRefs:[],rumor:75});
    expect(intel.apply(state,tick,null).events).toEqual([]);
    if(profile!=='full') {
      const start=life.apply(life.init(ctx.world),{...ctx,phase:'M0'},null).state;
      expect(life.apply(start,{...ctx,weekIndex:11,phase:'C5'},null).state.lives[0]!.offers[0]!.rolls).toEqual([]);
      expect(economy.apply(economy.init(ctx.world),{...ctx,weekIndex:3,phase:'C2'},null).reject).toBeUndefined();
    }
    expect(calls).toEqual(profile==='full'?Array.from({length:80},(_,i)=>i%20):[]);
  }
});

test('INF-011/012: funded spy uses declared axes, trace only on exposure and no repeat decoy draw at W0',()=>{
  const ctx=context('M4',0),state=intel.init(ctx.world),audit:Notice[]=[];
  const run=(phase:Phase,o:Action|null)=>intel.apply(state,{...ctx,phase,actor:ctx.world.seats.find(s=>s.id===o?.seatId)??null,
    draw:drawFor('s',0,phase,()=>'2'.padStart(64,'0'),audit)},o);
  const nodes={cityId:'E',nodeId:'forge',secondNodeId:'bellows'};
  expect(run('M4',act('b','bureau',{...nodes,level:2,decoyLimit:2},0,'observer')).reject).toBeUndefined();
  expect(run('M4',act('two','applyDecoy',nodes,1,'observer')).reject).toBe('invalidDecoyCount');
  expect(run('M4',act('one','applyDecoy',{cityId:'E',nodeId:'forge'},2,'observer')).reject).toBeUndefined();
  expect(run('W0',act('plant','plantDecoy',{applicationId:'one'},3,'observer')).reject).toBeUndefined();
  const spy={...nodes,cityId:'A',targetCityId:'E',acquisition:85,exposure:60,delayMonths:1,voucherId:'fee'};
  expect(run('W0',act('spy','spy',spy)).reject).toBe('missingSpyInputs');
  ctx.events=['fee','quiet'].map(chargeId=>({ledger:'material',kind:'paymentPosted',data:{chargeId,cityId:'A',seatId:'commander',
    walletId:'private:commander',purpose:'anonymousSpy',status:'paid',amount:1,paid:1}}));
  expect(run('W0',act('spy','spy',spy)).reject).toBeUndefined();
  expect(run('W0',act('quiet','spy',{...spy,voucherId:'quiet',exposure:29})).reject).toBeUndefined();
  run('W5',null);
  expect(state.operations[0]).toMatchObject({dueMonthIndex:3,acquisition:85,exposure:60,trueNodeIds:['bellows']});
  expect(audit.map(e=>e.data)).toMatchObject([{rollPointId:'intel.decoyLimit'},{rollPointId:'intel.decoyLimit'},{rollPointId:'intel.spyDelay'}]);
});

test('RNG-001: a foreign owner cannot draw even in the registered phase, no commit on failure',async()=>{
  const rules=await loadRuleset('.','weather',digest),s=script();
  s.domains=['economy','intel','life'];s.facts=[];s.intents=[];s.genesis.randomProfile='full';
  const parent=advanceBy(createWorld(s,rules,digest),10,digest);
  const before=canonical(save(parent,digest)),apply=economy.apply;
  try {
    economy.apply=(state,ctx,order)=>{
      if(ctx.phase==='W5')ctx.draw!('intel.covert','A',0,1);
      return apply(state,ctx,order);
    };
    expect(()=>advanceBy(parent,2,digest)).toThrow('ROLL_OWNER');
  } finally {
    economy.apply=apply;
  }
  expect(canonical(save(parent,digest))).toBe(before);
  expect(parent.commits).toHaveLength(0);
});

test('weather integration: three domains, reverse order, private journal and recovery',async()=>{
  const rules=await loadRuleset('.','weather',digest),s=script();
  s.domains=['economy','intel','life'];s.facts=[];s.genesis.randomProfile='full';
  s.intents=[report('A'),report('B'),inquire('inspect')];
  const run=()=>advanceBy(createWorld(s,rules,digest),117,digest);
  const game=run(),rolls=game.commits.flatMap(c=>c.events).filter(e=>e.kind==='strategyRoll');
  for(const [id,count] of [['intel',20],['economy',6],['life',6]] as const)
    expect(rolls.filter(e=>e.source===id)).toHaveLength(count);
  expect(canonical(projectEvents(game,'observer'))).not.toContain('strategyRoll');
  s.intents.reverse();
  expect(run().commits).toEqual(game.commits);
  expect(restore(JSON.parse(canonical(save(game,digest))),rules,digest).commits).toEqual(game.commits);
});
