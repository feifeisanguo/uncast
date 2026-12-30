import { expect, test } from 'bun:test';
import { domainInputs } from '../engine/core/queries.ts';
import {loadRuleset} from '../simulator/loader.ts';
import {digest} from '../simulator/cli.ts';
const policyInput={policy:(await loadRuleset('.','standard',digest)).gameplay!.policy!};
import type { Action, Context, Frame, Notice, Params } from '../protocol/domain.ts';
import type { City, Phase } from '../protocol/model.ts';
import { specs } from '../protocol/domains/economy.ts';
import { canonical } from '../engine/core/canonical.ts';
import { initControls } from '../engine/rules/conquest.ts';
import { canTrain, demandBand, economy, reprice, reservedGold } from '../engine/rules/economy.ts';

function town(id:string,gold:number,ownerId='f'):City {
  return {id,ownerId,capitalId:id,agriculture:0,commerce:0,grain:10,gold,cityMorale:60,citySecurity:60,
    alienation:0,shortage:false,populationPersons:50500};
}
const material=(kind:string,data:unknown):Notice=>({kind,data,ledger:'material'});
const info=(kind:string,data:unknown):Notice=>({kind,data,ledger:'information'});
const data=(events:Notice[],kind:string)=>events.find(e=>e.kind===kind)?.data;
function fixture(gold=150) {
  const cities=[town('a',gold),town('b',0)];
  const world:Frame={worldId:'world',worldSeed:'seed',randomProfile:'zero',cities,roads:[],controls:initControls(cities),
    units:[{id:'u',ownerId:'f',cityId:'a',rationLineId:'u',troopCount:100,morale:70,deserted:0,routed:0}],
    seats:[{id:'r',factionId:'f',role:'ruler',weeklyActionLimit:6},
      {id:'g',factionId:'f',role:'governor',cityId:'a',weeklyActionLimit:3},
      {id:'e',factionId:'enemy',role:'ruler',weeklyActionLimit:6},
      {id:'m',factionId:'f',role:'minister',weeklyActionLimit:3}],weekIndex:0,rosters:[],remaining:[],letters:{}};
  let state=economy.init(world),sequence=0;
  const domains:Record<string,unknown>={},extras:Record<string,unknown>={};
  function total(w=world,s=state) {
    const extra=economy.totals!(s);
    return [w.cities.reduce((n,c)=>n+c.gold,extra.gold!),w.cities.reduce((n,c)=>n+c.grain,extra.food!),
      w.cities.reduce((n,c)=>n+c.populationPersons!,extra.people??0)];
  }
  // Like the host, publish only accepted candidates. Check the signed world delta on every transition.
  function run(phase:Phase,weekIndex:number,order:Action|null,events:Notice[],reject?:string) {
    const w=structuredClone(world);
    w.weekIndex=weekIndex;
    const ctx:Context={phase,weekIndex,world:w,events,states:domainInputs('economy',domains,extras,[]),orders:[],lockedIds:[],besiegedIds:[],hungryIds:[],
      actor:w.seats.find(s=>s.id===order?.seatId)??null};
    const result=economy.apply(structuredClone(state),ctx,order);
    expect(result.reject).toBe(reject);
    if (reject) {
      expect(result.events).toEqual([]);
      return [];
    }
    const [g,f,p]=total();
    expect(total(w,result.state)).toEqual([g!+(result.delta?.gold??0),f!+(result.delta?.food??0),p!+(result.delta?.people??0)]);
    canonical(result);
    state=result.state;
    Object.assign(world,w);
    return result.events;
  }
  function act(action:keyof typeof specs,args:Params,weekIndex=0,seatId='r',reject?:string,intentId?:string) {
    const i=++sequence;
    return run(specs[action].phase,weekIndex,{action,args,kind:'act',domain:'economy',weekIndex,seatId,
      sequence:intentId ? 0 : i,intentId:intentId??'i'+i},[],reject);
  }
  function tick(phase:Phase,weekIndex:number,events:Notice[]=[],reject?:string) {
    return run(phase,weekIndex,null,events,reject);
  }
  function tax(amount:number,week=0) {
    world.cities[0]!.gold+=amount;
    tick('W2',week,[material('produced',{cityId:'a',grain:0,gold:amount})]);
  }
  return {world,domains,extras,total,act,tick,tax,get s(){return state;},get a(){return world.cities[0]!;},get b(){return world.cities[1]!;}};
}
const charge={cityId:'a',wallet:'cityGold',purpose:'expedition',baseGold:125,chargeId:'q'};
const terms={loanId:'debt',cityId:'a',amount:1000,wallet:'cityGold',cutoff:'beforePayment',priority:'interestFirst'};

test('ECO-001: pending access blocks only that city without spending a letter',()=>{
  const f=fixture();
  f.world.letters={a:1,b:1};f.extras.pendingAccess=['a'];
  f.act('policy',{cityId:'a',policy:'develop'},0,'r','outOfScope');
  f.act('policy',{cityId:'b',policy:'develop'});
  expect(f.world.letters).toEqual({a:1,b:0});
});

test('G32: 150 locks 138 + 12, not another 1; release, fulfill once at the original price',()=>{
  const f=fixture();
  f.s.markets[0]!.index=1100;
  expect(data(f.act('quote',charge),'paymentReserved')).toMatchObject({amount:138,indexUsed:1100});
  expect(f.a.gold).toBe(150);
  const fixed={...charge,chargeId:'b',purpose:'supply',baseGold:13};
  f.act('quote',fixed,0,'r','insufficientAvailable');
  f.act('quote',{...fixed,baseGold:12});
  f.act('quote',{...fixed,chargeId:'c',baseGold:1},0,'r','insufficientAvailable');
  expect(reservedGold(f.s,'a')).toBe(150);
  f.act('cancel',{chargeId:'b'});
  f.tick('M4',0);
  f.tick('C2',3);
  f.tick('M0',4);
  expect(f.s.markets[0]!.index).toBe(1090);
  f.act('pay',{chargeId:'q'},4,'g','missingCharge');
  f.act('pay',{chargeId:'q'},4,'r',undefined,'pay');
  expect(f.act('pay',{chargeId:'q'},4,'r',undefined,'pay')).toEqual([]);
  f.act('pay',{chargeId:'q'},4,'r','missingCharge');
  expect(f.a.gold).toBe(12);
  expect(reservedGold(f.s,'a')).toBe(0);
  f.tick('C2',7);
});

test('ECO-006: isolated wallets, authorized trade, partial pay, no supply via private gold',()=>{
  const f=fixture();
  f.act('quote',charge,0,'m','outOfScope');
  f.act('quote',{...charge,cityId:'b'},0,'g','outOfScope');
  f.act('quote',{...charge,purpose:'trade'},0,'r','missingCounterparty');
  f.act('quote',{...charge,purpose:'trade',toCityId:'b'});
  f.act('quote',{...charge,chargeId:'reward',purpose:'reward',toSeatId:'g',baseGold:25});
  f.act('pay',{chargeId:'reward'});
  expect(f.total()[0]).toBe(150);
  f.act('pay',{chargeId:'q',amount:100});
  expect([f.a.gold,f.b.gold,reservedGold(f.s,'a')]).toEqual([25,100,0]);
  const personal={...charge,wallet:'privateGold',purpose:'supply',baseGold:15,chargeId:'p'};
  f.act('quote',personal,4,'g','privateSupplyForbidden');
  f.act('quote',{...personal,purpose:'anonymousSpy'},4,'g');
  f.act('pay',{chargeId:'p'},4,'g');
  expect(f.total()[0]).toBe(135);
  expect(economy.view(f.s,f.world.seats[1]!,f.world,policyInput)).toMatchObject({privateGold:10});
  expect(economy.view(f.s,f.world.seats[0]!,f.world,policyInput)).toMatchObject({privateGold:0});
  expect(canonical(economy.view(f.s,f.world.seats[2]!,f.world,policyInput))).not.toContain('anonymousSpy');
});

test('ECO-007: real bank counterparty, 20 + 20 simple interest, close once, repayments do not erase history',()=>{
  const f=fixture(1040);
  f.act('borrow',terms,0,'r','insufficientAvailable');
  f.act('fundBank',{cityId:'a',amount:1000});
  f.act('borrow',{...terms,cutoff:'unknown'},0,'r','missingLoanTerms');
  f.act('borrow',terms);
  expect(f.total()[0]).toBe(1040);
  expect(data(f.tick('C2',3),'loanSettled')).toEqual({loanId:'debt',interestGold:20,paidGold:0,outstandingGold:1020});
  expect(f.tick('C2',3)).toEqual([]);
  const p={loanId:'debt',amount:1040};
  f.act('repay',p,7,'r',undefined,'p');
  f.act('repay',p,7,'r',undefined,'p');
  expect(data(f.tick('C2',7),'loanSettled')).toEqual({loanId:'debt',interestGold:20,paidGold:1040,outstandingGold:0});
  expect(f.a.gold).toBe(0);
  expect(economy.totals!(f.s).gold).toBe(1040);
  expect(f.s.loans[0]!.recordUntil).toBe(13);
  f.tick('M0',48);
  expect(f.s.loans).toHaveLength(1);
  f.tick('M0',52);
  expect(f.s.loans).toHaveLength(0);
});

test('ECO-007: payment priority, no overpayment, unpaid principal remains collectible',()=>{
  for (const priority of ['interestFirst','principalFirst']) {
    const f=fixture(1000);
    f.act('fundBank',{cityId:'a',amount:1000});
    f.act('borrow',{...terms,cutoff:'afterPayment',priority});
    f.tick('C2',3);
    f.act('repay',{loanId:'debt',amount:2000},7);
    const close=data(f.tick('C2',7),'loanSettled');
    expect(close).toMatchObject({interestGold:0,paidGold:1000,outstandingGold:20});
    expect(f.s.loans[0]!.principalGold).toBe(priority==='principalFirst'?0:20);
    f.act('repay',{loanId:'debt',amount:1},11,'r','insufficientAvailable');
  }
});

test('ECO-008: signed half rounding, clamp, full requires two registered dice, delayed activation',()=>{
  expect(reprice(1105,150,'low')).toBe(1244);
  expect(reprice(1105,150,'full',[6,6])).toBe(1344);
  expect(reprice(1400,150,'zero')).toBe(1400);
  expect(reprice(700,-150,'full',[1,1])).toBe(700);
  expect(()=>reprice(1105,150,'full')).toThrow('unregisteredMarketRoll');
  expect(()=>reprice(1105,151,'zero')).toThrow('missingDemandBand');
  const f=fixture();
  f.s.markets[0]!.index=1105;
  f.a.grain+=20;
  f.tick('W2',0,[material('produced',{cityId:'a',grain:100,gold:0}),material('fed',{cityId:'a',need:110,paid:80})]);
  f.world.randomProfile='full';
  f.tick('C2',3,[],'unregisteredMarketRoll');
  f.tick('C2',3,[info('marketRolled',{monthIndex:0,marketId:'global',die1:6,die2:6})]);
  expect(f.s.markets[0]).toMatchObject({index:1105,next:1344});
  f.tick('M0',4);
  expect(f.s.markets[0]).toMatchObject({index:1344,supply:0,demand:0});
});

test('ECO-009: partition replaces global; only delivered cross-zone grain counts, once',()=>{
  expect(demandBand(100,99,false)).toBe(-150);
  expect(demandBand(100,99,true)).toBe(-50);
  for (const received of [false,true]) {
    const f=fixture();
    f.act('zone',{cityId:'a',theaterId:'x'});
    f.act('zone',{cityId:'a',theaterId:'z'},0,'r','ambiguousZone');
    f.tick('M4',0,[],'ambiguousZone');
    f.act('zone',{cityId:'b',theaterId:'y'});
    f.tick('M4',0);
    f.a.grain+=20; f.b.grain+=21;
    f.tick('W2',0,['a','b'].flatMap(cityId=>[material('produced',{cityId,grain:100,gold:0}),
      material('fed',{cityId,need:cityId==='a'?110:99,paid:cityId==='a'?80:79})]));
    const lot={intentId:'lot',ownerId:'f',fromCityId:'b',toCityId:'a',amount:20};
    f.b.grain-=20;
    f.tick('W0',1,[material('dispatched',lot)]);
    if (received) {
      f.a.grain+=20;
      f.tick('W1',2,[material('delivered',lot),material('delivered',lot)]);
    }
    f.tick('C2',3);
    expect(f.s.markets.map(m=>m.next)).toEqual(received?[950,1150]:[1150,950]);
  }
});

test('G26: independent funded diversions 10 and 20, partial return 5, false report changes no troops or cash',()=>{
  const f=fixture(0);
  f.tax(100);
  const tax={cityId:'a',caseId:'case',ratePermille:100};
  f.act('divertTax',tax,3,'r',undefined,'one');
  f.act('divertTax',tax,3,'r',undefined,'one');
  f.act('divertTax',{...tax,ratePermille:200},3);
  f.act('returnLoot',{caseId:'case',assetId:'gold',amount:5},3);
  const report=f.act('falseReport',{unitId:'u',claim:'troops',ratePermille:1400},3);
  expect(data(report,'falseReportFiled')).toMatchObject({actual:100,reported:140});
  expect(f.world.units[0]!.troopCount).toBe(100);
  expect(f.a.gold).toBe(75);
  expect(economy.totals!(f.s).gold).toBe(25);
  expect(f.s.claims[0]).toMatchObject({illicit:30,paid:5});
  expect(f.total()[0]).toBe(100);
  f.tick('C2',3);
});

test('ECO-010: tax 200 at 20%, real voucher only; cumulative diversions capped; separate grain ledger',()=>{
  const f=fixture(0),tax={cityId:'a',caseId:'x',ratePermille:200};
  f.tax(200);
  f.tick('W5',0,[material('payrollVerified',{sourceVoucherId:'pay',cityId:'a',authorized:10,paid:5,assetId:'grain'})]);
  f.act('divertTax',tax,3);
  expect([f.a.gold,economy.totals!(f.s).gold]).toEqual([160,40]);
  f.act('divertTax',{...tax,ratePermille:401},3,'r','invalidTaxRate');
  f.act('divertTax',{...tax,sourceWeekIndex:2},3,'r','unfundedDiversion');
  f.act('divertTax',{...tax,ratePermille:400},3);
  f.act('divertTax',{...tax,ratePermille:400},3);
  f.act('divertTax',tax,3,'r','unfundedDiversion');
  const pay={cityId:'a',caseId:'x',sourceVoucherId:'pay',amount:5};
  f.act('divertPay',pay,3);
  f.act('divertPay',pay,3,'r','unfundedDiversion');
  f.act('returnLoot',{caseId:'x',assetId:'grain',amount:10},3);
  expect([f.a.grain,economy.totals!(f.s).food]).toEqual([8,2]);
  expect(f.total().slice(0,2)).toEqual([200,20]);
  f.tick('C2',3);
});

test('ECO-011: merged private returns, C4 ruling never backdates, next C2 collects only 80; debt 70',()=>{
  const f=fixture(0);
  f.tax(500);
  f.act('divertTax',{cityId:'a',caseId:'x',ratePermille:200},3,'g');
  const refund={caseId:'x',assetId:'gold',amount:30};
  f.act('returnLoot',refund,3,'g');
  f.act('returnLoot',refund,3,'g');
  f.act('returnLoot',refund,3,'g','duplicateClaim');
  expect(f.a.gold).toBe(450);
  f.tick('C2',3);
  const ref=f.s.claims[0]!.sources[0]!.traceId;
  const ruling={caseId:'x',related:true,voucherRefs:[ref,ref],finePermille:2000};
  f.tick('C4',3,[info('recoveryOrdered',{...ruling,finePermille:1999})],'invalidFineRate');
  f.tick('C4',3,[info('recoveryOrdered',{...ruling,voucherRefs:['forged']})],'duplicateClaim');
  f.tick('C4',3,[info('recoveryOrdered',ruling)]);
  expect(f.s.claims[0]!.paid).toBe(50);
  f.tick('M0',4);
  f.act('quote',{...charge,purpose:'reward',toSeatId:'g',baseGold:30},4);
  f.act('pay',{chargeId:'q'},4);
  const close=f.tick('C2',7);
  expect(data(close,'recoveryPosted')).toMatchObject({paid:80,returnedToSource:50,fineToTreasury:30,due:70});
  expect(f.s.accounts.find(a=>a.id==='treasury:f')!.gold).toBe(30);
  expect(f.s.accounts.find(a=>a.id==='private:r')!.gold).toBe(0);
  expect(f.a.gold).toBe(470);
  expect(f.total()[0]).toBe(500);
  expect(f.tick('C2',7)).toEqual([]);
  expect(f.s.claims).toHaveLength(1);
});

test('ECO-003/012: muster 55 and retirement 5 posted once, migration 20 paired; reject unexplained drift',()=>{
  const f=fixture();
  f.a.populationPersons=50450;
  f.a.gold-=55;
  f.tick('W0',0,[material('mustered',{seatId:'r',intentId:'m',cityId:'a',persons:55,paid:55}),
    material('serviceMoved',{sourceEventId:'retire',cityId:'a',from:'active',to:'resident',persons:5})]);
  const migration={cityId:'a',toCityId:'b',persons:20};
  f.act('migrate',{...migration,persons:60000},3,'r','negativePersons');
  f.act('migrate',migration,3);
  expect([f.a.populationPersons,f.b.populationPersons]).toEqual([50430,50520]);
  f.b.populationPersons!--;
  f.tick('C2',3,[],'unbalancedFlow');
  f.b.populationPersons!++;
  f.a.grain--;
  f.tick('C2',3,[],'unbalancedLedger');
  f.a.grain++;
  f.tick('C2',3);
});

test('ECO-003: W0 private recruit receipts count all batches, no second deduction on replay',()=>{
  const f=fixture();
  const receipt=material('privateRecruited',{characterId:'wanderer',cityId:'a',unitId:'army',persons:100});
  for (const week of [0,1,2,3]) {
    const events=week===0 ? [receipt,receipt] : week===2 ? [receipt] : [];
    f.a.populationPersons!-=100*events.length;
    f.tick('W0',week,events);
    f.tick('W0',week,events);
    f.tick('W2',week,events);
    f.tick('W5',week,events);
  }
  expect(f.s.population[0]!.flowIds).toHaveLength(3);
  expect(data(f.tick('C2',3),'populationClosed')).toMatchObject({cityId:'a',populationPersons:50200});
  expect(f.a.populationPersons).toBe(50200);
});

test('ECO-003: verified births/deaths change the net; migrants remain real in transit across month close',()=>{
  const f=fixture();
  const flow=(kind:string,weekIndex:number,flowId:string,persons:number,cityId='a')=>
    material('populationFlowVerified',{kind,weekIndex,flowId,cityId,toCityId:'b',persons});
  const birth=flow('birth',0,'birth',5);
  f.tick('C2',3,[flow('departure',3,'lot',20),flow('death',2,'death',2),birth,birth]);
  expect([f.a.populationPersons,economy.totals!(f.s).people,f.total()[2]]).toEqual([50483,20,101003]);
  f.tick('C2',7,[flow('arrival',4,'lot',19,'b')],'unbalancedFlow');
  f.tick('C2',7,[flow('arrival',4,'lot',20,'b')]);
  expect([f.b.populationPersons,economy.totals!(f.s).people,f.total()[2]]).toEqual([50520,0,101003]);
});

test('G07 / ECO-012: 10 + 103 - 80 - 12 - 3 = 18, hold 5 leaves 13; actual 17 rejects',()=>{
  const f=fixture();
  const lot={ownerId:'f',intentId:'cargo',amount:12,fromCityId:'a',toCityId:'b'};
  for (const [week,grain] of [25,25,25,28].entries()) {
    if (week===1) {
      f.a.grain-=12;
      f.tick('W0',week,[material('dispatched',lot)]);
    }
    f.a.grain+=grain-20;
    const fed=material('fed',{cityId:'a',paid:20,need:20});
    f.tick('W2',week,[material('produced',{cityId:'a',gold:0,grain}),fed,fed]);
  }
  f.a.grain-=3;
  const loss=material('stockLost',{cityId:'a',assetId:'grain',amount:3,voucherId:'lost'});
  f.tick('W5',3,[loss,loss,material('stockReserved',{cityId:'a',assetId:'grain',amount:5,voucherId:'lock'})]);
  f.extras.shipments=[lot];
  expect(f.a.grain).toBe(18);
  f.a.grain--;
  f.tick('C2',3,[],'unbalancedLedger');
  f.a.grain++;
  const balances=f.tick('C2',3).filter(e=>e.kind==='balanceChecked').map(e=>e.data);
  expect(balances).toContainEqual({monthIndex:0,accountId:'city:a',assetId:'grain',actualClose:18,available:13});
  expect(f.s.transit[0]!.amount).toBe(12);
  expect(economy.totals!(f.s).food).toBe(0);
});

const tech={chainId:'ships',nodeId:'fire',baseCost:200,studyPerWeek:150,minLagWeeks:12,rollbackPermille:400,restudyPermille:600};
function chain(f:ReturnType<typeof fixture>,seat='r') {
  for (const nodeId of ['fire','wood','sail']) f.act('techNode',{...tech,nodeId,...(nodeId==='fire'?{}:{requires:'fire'})},0,seat);
}
test('G24 / ECO-013: ownership changes neither damage nor faction tech; no pre-W0 expansion',()=>{
  const f=fixture();
  f.a.trainingSite={ownerId:'f',technology:true,region:true,level:2,damaged:true};
  f.a.ownerId='enemy';
  Object.assign(f.world.controls[0]!,{militaryControlId:'enemy',administrationId:'enemy',legalOwnerId:'enemy'});
  const events=f.tick('C1',3,[{kind:'controlSettled',ledger:'authority',data:f.world.controls[0]}]);
  expect(data(events,'siteInherited')).toMatchObject({legalOwnerId:'enemy',facilityStates:[{level:2,damaged:true,region:true}]});
  f.act('quote',charge,4,'e','outOfScope');
  f.act('quote',charge,4,'r','outOfScope');
  f.a.trainingSite!.damaged=false;
  expect(canTrain(f.s,f.a,'enemy',2)).toBe(false);
  f.tick('W0',4);
  f.act('quote',charge,8,'e');
});

test('ECO-014: DAG and calibrated lag; ally imitation 120 from week 10 unlocks at week 22, not 21',()=>{
  const f=fixture();
  chain(f);
  chain(f,'e');
  f.tick('M4',0);
  f.act('study',{nodeId:'fire',method:'original'},8,'e');
  f.tick('W5',9);
  f.tick('W5',10);
  f.domains.treaties={agreements:[{key:'allied',beneficiary:'f',revokedAt:null,
    terms:{obligorId:'enemy',actionType:'alliance',startWeekIndex:0,endWeekIndex:30}}]};
  f.act('study',{nodeId:'fire',method:'imitate',sourceFactionId:'enemy'},12);
  f.a.trainingSite={ownerId:'enemy',technology:true,region:true,level:1,damaged:false};
  f.tick('W5',21);
  expect(f.s.tech[0]).toMatchObject({progress:120,cost:120,sourceWeekIndex:10,unlockedWeek:null});
  expect(canTrain(f.s,f.a,'f',1,'fire')).toBe(false);
  f.tick('W5',22);
  expect(canTrain(f.s,f.a,'f',1,'fire')).toBe(true);
  f.a.trainingSite!.damaged=true;
  expect(canTrain(f.s,f.a,'f',1,'fire')).toBe(false);
});

test('ECO-014/015: cycles, decoys, out-of-scope disruption rejected; 85 loses 60, 90 clears only one node',()=>{
  const bad=fixture();
  for (const [nodeId,requires] of [['a','b'],['b','a'],['c','a']] as const) bad.act('techNode',{...tech,nodeId,requires});
  bad.tick('M4',0,[],'invalidTechDag');
  const f=fixture();
  chain(f);
  f.act('study',{nodeId:'fire',method:'original'});
  f.tick('W5',0);
  const spy={operationId:'op',factionId:'enemy',victimId:'f',acquisition:85,trueNodeIds:['fire'],disruptNodeIds:['fire']};
  f.tick('W5',1,[info('spyResolved',{...spy,trueNodeIds:[]})],'asymmetricTarget');
  const hits=f.tick('W5',1,[info('spyResolved',spy),info('spyResolved',spy)]);
  expect(data(hits,'techDisrupted')).toMatchObject({lostProgress:60});
  expect(f.s.tech[0]).toMatchObject({progress:90,unlockedWeek:null,cost:120});
  f.act('study',{nodeId:'fire',method:'original'},4);
  f.tick('W5',4);
  expect(f.s.tech[0]!.unlockedWeek).toBe(4);
  f.tick('W5',5,[info('spyResolved',{...spy,acquisition:90,operationId:'op2'})]);
  expect(f.s.tech[0]).toMatchObject({progress:0,unlockedWeek:null,cost:120});
  expect(f.s.tech[1]!.cost).toBe(200);
});
