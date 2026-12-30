import {expect,test} from 'bun:test';
import {canonical,deepFreeze} from '../engine/core/canonical.ts';
import {advanceBy,createWorld} from '../engine/core/kernel.ts';
import {runModules,type HostFrame} from '../engine/core/modules.ts';
import {proposeLinkedEffect,proposeTreatyEffects} from '../engine/ledgers/proposals.ts';
import {postLinkedReceipts,settleTreatyReceipts} from '../engine/ledgers/receipts.ts';
import type {PoliticsState} from '../engine/rules/politics.ts';
import type {Action,Notice} from '../protocol/domain.ts';
import type {Script} from '../protocol/model.ts';
import {digest} from '../simulator/cli.ts';
import {loadRuleset} from '../simulator/loader.ts';

const rules=await loadRuleset('.','standard',digest);
const script:Script=await Bun.file('scenarios/season.json').json();
const initial=advanceBy(createWorld({...script,intents:[]},rules,digest),6,digest).candidate!.state;
const report:Action={kind:'act',seatId:'commander',domain:'intel',action:'report',intentId:'file',weekIndex:0,sequence:0,
  args:{cityId:'B',pageId:'page',voucherId:'v',reported:2,difficulty:5}};
const open:Action={...report,action:'inquire',intentId:'read',sequence:1,batchId:'audit',
  args:{cityId:'B',caseId:'page',method:'open',letters:2}};
const covert:Action={...open,intentId:'spy',sequence:2,args:{cityId:'B',caseId:'page',method:'covert'}};
const fee={applicantId:'commander',inquiryId:'read',caseId:'page',method:'open',threshold:65,cityWorkOrder:2,factionQuota:0};
const accepted:Notice={ledger:'information',kind:'inquiryAccepted',data:fee};
const secret:Notice={...accepted,data:{...fee,inquiryId:'spy',method:'covert',threshold:null,cityWorkOrder:0,factionQuota:1}};
const migrate:Action={...open,weekIndex:3,domain:'economy',action:'migrate',intentId:'move',
  args:{cityId:'C',toCityId:'A',persons:50510}};
const neverWrite=():never=>{throw Error('unexpected clone');};
function run(world:HostFrame,orders:Action[],phase:'W0'|'C2'='W0'){
  return runModules(world,{orders,phase,weekIndex:phase==='C2'?3:0,digest,states:{},events:[],lockedIds:[],besiegedIds:[],hungryIds:[]},
    {...initial.balances},'orders');
}

const penalty=(responsibilityId:string,amount:number,factionId='north')=>({source:'treaties',kind:'treatyPenalty',
  ledger:'information' as const,data:{responsibilityId,amount,factionId}});

test('DIP-007: detached C3 proposal binds the original liability, not the month or the quote',()=>{
  const key=canonical(['season','north',canonical(['battle','raid'])]);
  const raw=penalty(key,40),effects=proposeTreatyEffects([raw],'C3',3);
  raw.data.amount=5;raw.data.factionId='south';
  expect(JSON.parse(canonical(effects))).toEqual([{kind:'debitCredibility',businessKey:key,phase:'C3',
    source:{domain:'treaties',ledger:'information',receiptKind:'treatyPenalty',weekIndex:3,factionId:'north',responsibilityId:key},
    owner:{ledger:'information',account:'court',factionId:'north'},cost:{wal:0,assessed:40}}]);
  const signals=[penalty(key,25),penalty('second',20),penalty(key,40),penalty('third',5)];
  const paid=settleTreatyReceipts(initial.court,[],signals,'C3',3);
  expect(paid.consumed).toEqual([key,'second','third']);
  expect(paid.events).toEqual([penalty(key,40),penalty('second',10),penalty('third',0)]
    .map(({data})=>({kind:'treatyDebit',ledger:'information',data})));
  expect(settleTreatyReceipts(initial.court,paid.consumed,signals,'C3',7)).toEqual({state:initial.court,consumed:paid.consumed,events:[]});
});

test('DIP-007: wrong origin, timing, account, liability or payload aborts the batch without writes',()=>{
  const state=deepFreeze(structuredClone(initial.court)),consumed=['old'];const before=canonical([state,consumed]);
  const good=penalty('one',25),next=penalty('two',20);
  const bad:(Notice & {source:string;phase?:string;weekIndex?:number})[]=[{...next,source:'intel'},{...next,ledger:'relationship'},
    {...next,phase:'W5'},{...next,weekIndex:7},{...next,data:null},{...next,data:{...next.data,publicationEligible:false}},
    penalty('',10),penalty('two',20,''),penalty('two',20,'absent'),penalty(canonical(['season','south','raid']),20),
    ...[0,-1,1.5,Number.MAX_SAFE_INTEGER+1].map(n=>penalty('two',n))];
  for(const row of bad)expect(()=>settleTreatyReceipts(state,consumed,[good,row],'C3',3)).toThrow('INVALID_TREATY_PENALTY');
  for(const [phase,week] of [['W5',3],['C4',3],['C3',4],['C3',-1]] as const)
    expect(()=>settleTreatyReceipts(state,consumed,[good],phase,week)).toThrow('INVALID_TREATY_PENALTY');
  expect(()=>settleTreatyReceipts(state,consumed,[good,penalty('one',40,'south')],'C3',3)).toThrow('CONFLICTING_LIABILITY');
  const proof={...good,kind:'responsibilityEstablished',data:{publicationEligible:false}};
  expect(settleTreatyReceipts(state,consumed,[proof],'W5',1)).toEqual({state,consumed,events:[]});
  expect(canonical([state,consumed])).toBe(before);
});

test('INF-006: a detached JSON proposal binds issuer, receipt, window, owner and price without posting',()=>{
  const world=deepFreeze(structuredClone(initial)),before=canonical(world);
  const order=structuredClone(open),receipt=structuredClone(accepted);
  const effect=proposeLinkedEffect(world,order,[receipt]);
  order.args.cityId='A';(receipt.data as typeof fee).caseId='tampered';
  expect(effect).toEqual({kind:'spendCityWorkOrder',phase:'W0',businessKey:canonical(['season','W0',0,'commander','read']),
    source:{worldId:'season',weekIndex:0,domain:'intel',action:'inquire',seatId:'commander',factionId:'north',
      intentId:'read',sequence:1,batchId:'audit',ledger:'information',receiptKind:'inquiryAccepted',inquiryId:'read',
      caseId:'page',cityId:'B',method:'open'},owner:{ledger:'authority',account:'letters',cityId:'B'},cost:{wal:1,cityWorkOrder:2}});
  expect(JSON.parse(canonical(effect))).toEqual(effect);
  expect(proposeLinkedEffect(world,covert,[secret])).toMatchObject({kind:'spendFactionQuota',phase:'W0',
    owner:{ledger:'authority',account:'politics',factionId:'north'},cost:{wal:1,factionQuota:1}});
  const cross={...covert,args:{...covert.args,method:'cross'}};
  expect(proposeLinkedEffect(world,cross,[{...secret,data:{...fee,inquiryId:'spy',method:'cross',threshold:null,cityWorkOrder:0}}])).toBeUndefined();
  expect(postLinkedReceipts(world,{},covert,[secret],neverWrite)).toBeUndefined();
  expect(canonical(world)).toBe(before);
});

test('INF-006: forged, missing, orphaned and duplicate receipts abort before any debit',()=>{
  const world={...initial,letters:{...initial.letters}},before=canonical(world),keys=new Set<string>();
  const bad: (Notice & {source?:string;phase?:string})[][]=[[],[accepted,accepted],[{...accepted,ledger:'authority'}],
    [{...accepted,source:'economy'}],[{...accepted,phase:'C2'}],
    ...[{applicantId:'observer'},{inquiryId:'other'},{caseId:'other'},{method:'covert'},{cityWorkOrder:1},
      {factionQuota:1},{threshold:90},{cityId:'A'}].map(change=>[{...accepted,data:{...fee,...change}}])];
  for(const events of bad)expect(()=>postLinkedReceipts(world,{},open,events,neverWrite,keys)).toThrow('INVALID_DOMAIN_RECEIPT');
  for(const order of [report,{...open,weekIndex:1},{...open,args:{...open.args,cityId:'E'}},{...open,args:{...open.args,letters:'2'}}])
    expect(()=>postLinkedReceipts(world,{},order,[accepted],neverWrite,keys)).toThrow('INVALID_DOMAIN_RECEIPT');
  expect(keys.size).toBe(0);expect(canonical(world)).toBe(before);
});

test('ROLE-002: a short account rejects without claiming a key or cloning; a replay cannot debit again',()=>{
  const world={...initial,letters:{...initial.letters,B:1}},keys=new Set<string>();
  expect(postLinkedReceipts(world,{},open,[accepted],neverWrite,keys)).toBe('insufficientBudget');
  expect(world.letters.B).toBe(1);
  const pool={factionId:'north',factionQuota:0},states={politics:{pools:[pool]}};
  expect(postLinkedReceipts(world,states,covert,[secret],neverWrite,keys)).toBe('insufficientBudget');
  expect(keys.size).toBe(0);
  pool.factionQuota=-1;
  expect(()=>postLinkedReceipts(world,states,covert,[secret],neverWrite,keys)).toThrow('INVALID_LINKED_BALANCE');
  pool.factionQuota=2;
  let clones=0;
  expect(postLinkedReceipts(world,states,covert,[secret],id=>{
    expect(id).toBe('politics');clones++;return states.politics=structuredClone(states.politics);
  },keys)).toBeUndefined();
  expect([clones,pool.factionQuota,states.politics.pools[0]!.factionQuota,keys.size]).toEqual([1,2,1,1]);
  expect(()=>postLinkedReceipts(world,states,{...covert,sequence:7},[secret],neverWrite,keys)).toThrow('DUPLICATE_LINKED_EFFECT');
  expect(states.politics.pools[0]!.factionQuota).toBe(1);
});

test('INTENT-001: late overdraft discards both debits and all private writes; reverse delivery gives identical results',()=>{
  function trial(reverse:boolean){
    const world={...initial};
    expect(run(world,[report]).at(-1)?.kind).toBe('accepted');
    const original={...world},before=canonical(original);
    const fail={...open,intentId:'excess',sequence:3};
    const orders=[open,covert,fail];
    const rejected=run(world,reverse?orders.reverse():orders);
    expect(rejected.map(e=>[e.kind,(e.data as {reason:string}).reason])).toEqual(Array(3).fill(['rejected','insufficientBudget']));
    expect(world.domains).toBe(original.domains);expect(world.letters).toBe(original.letters);
    expect(world.remaining).toBe(original.remaining);expect(canonical(world)).toBe(before);
    const ok=run(world,reverse?[covert,open]:[open,covert]);
    expect(ok.map(e=>e.kind)).toEqual(['inquiryAccepted','inquiryAccepted','accepted','accepted']);
    const quota=(w:HostFrame)=>(w.domains.politics as PoliticsState).pools.find(p=>p.factionId==='north')!.factionQuota;
    expect(world.letters.B).toBe(0);expect(quota(world)).toBe(quota(original)-1);
    expect(world.remaining[0]!.points).toBe(original.remaining[0]!.points-2);
    expect(canonical(original)).toBe(before);
    return canonical({world,ok,rejected});
  }
  expect(trial(true)).toBe(trial(false));
});

test('ECO-003 / BTL-019: failed C2 sibling rolls back population and service; only the exact flow can relocate veterans',()=>{
  const retire=script.intents.find((i):i is Action=>i.kind==='act'&&i.action==='retire')!;
  const close=advanceBy(createWorld({...script,intents:[retire]},rules,digest),34,digest).candidate!.state;
  const world={...close}; // after C1, including the W0 retirement and its economic receipt
  expect(world.domains.registry).toMatchObject({retired:[{cityId:'C',batch:{troopCount:10}}]});
  const prior={...world},before=canonical(world);
  const bad={...migrate,intentId:'excess',sequence:2,args:{...migrate.args,persons:1}};
  const rejected=run(world,[bad,migrate],'C2');
  expect(rejected.map(e=>[e.kind,(e.data as {reason:string}).reason])).toEqual(Array(2).fill(['rejected','negativePersons']));
  expect(canonical(world)).toBe(before);expect(world.cities).toBe(prior.cities);expect(world.domains).toBe(prior.domains);
  const result=run(world,[migrate],'C2');
  expect(result.map(e=>e.kind)).toEqual(['personsMoved','accepted']);
  expect(world.domains.registry).toMatchObject({retired:[{cityId:'A',batch:{troopCount:10,training:50}}]});
  expect(canonical(prior)).toBe(before);
  const receipt=result[0]!,states={...prior.domains},keys=new Set<string>();
  expect(proposeLinkedEffect(world,migrate,[receipt])).toMatchObject({kind:'relocateVeterans',phase:'C2',
    source:{domain:'economy',receiptKind:'personsMoved',flowId:canonical(['commander','move'])},remainingPersons:0,
    owner:{ledger:'material',account:'registry',fromCityId:'C',toCityId:'A'},cost:{wal:0,persons:50510}});
  for(const change of [{flowId:'other'},{fromCityId:'B'},{toCityId:'B'},{persons:1}]){
    const forged={...receipt,data:{...receipt.data as object,...change}};
    expect(()=>postLinkedReceipts(world,states,migrate,[forged],neverWrite,keys)).toThrow('INVALID_DOMAIN_RECEIPT');
  }
  expect(states.registry).toBe(prior.domains.registry);expect(keys.size).toBe(0);
  expect(postLinkedReceipts(world,states,migrate,[receipt],neverWrite,keys)).toBeUndefined();
  expect(states.registry).toEqual(world.domains.registry);
  expect(()=>postLinkedReceipts(world,states,migrate,[receipt],neverWrite,keys)).toThrow('DUPLICATE_LINKED_EFFECT');
  expect(canonical(prior)).toBe(before);
});
