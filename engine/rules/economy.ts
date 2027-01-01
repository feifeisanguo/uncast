import type { Action, Context, Domain, DomainInputs, Frame, Notice, Params, Result } from '../../protocol/domain.ts';
import type { EraData, EraGear } from '../../protocol/era.ts';
import type { ScenarioData } from '../../protocol/plugin.ts';
import { createWorks, eraEquipment, worksView, type EraWorks } from './era-works.ts';
import { verifyRoster } from './roster.ts';
import { navalOrder, navyView, portBlocked, tickNavy, type Dock, type Navy, type Posting } from './navy.ts';
import type { TalentInputs, localTalents } from './era-talents.ts';
import type { City, Genesis, Seat } from '../../protocol/model.ts';
import { specs } from '../../protocol/domains/economy.ts';
import { defensePermille, initialPolicies, isPolicy, type CityPolicy } from './policy.ts';
import { canonical, compare } from '../core/canonical.ts';
import { battleFacts } from '../domain/battle-facts.ts';

type Talents=ReturnType<typeof localTalents>;
const talents=(ctx:Context)=>(ctx.states as TalentInputs).eraTalents?.(ctx);
type Asset = 'gold' | 'grain';
type Stock = Record<Asset, number>;
type Account = Stock & { id:string };
type Quote = {
  chargeId:string; seatId:string; cityId:string; walletId:string; payee:string|null; purpose:string;
  amount:number; indexUsed:number; status:'reserved'|'paid'|'cancelled'; paid:number;
};
type Loan = {
  loanId:string; seatId:string; walletId:string; bankId:string; principalGold:number; accruedGold:number;
  cutoff:string; priority:string; paidGold:number; interestGold:number; lastMonth:number; recordUntil:number;
};
type Voucher = {
  sourceVoucherId:string; cityId:string; weekIndex:number; assetId:Asset; amount:number; taken:number; tax:boolean;
};
type Claim = {
  caseId:string; seatId:string; assetId:Asset; treasuryId:string; illicit:number; paid:number;
  sources:{traceId:string;cityId:string;amount:number;returned:number}[];
  ruling:{monthIndex:number;finePermille:number;related:boolean;total:number}|null;
};
type Market = {marketId:string; index:number; next:number; supply:number; demand:number};
type Tech = {
  factionId:string; chainId:string; nodeId:string; requires:string[]; baseCost:number; studyPerWeek:number;
  minLagWeeks?:number; rollbackPermille?:number; restudyPermille?:number; progress:number; cost:number;
  method:string|null; sourceWeekIndex:number; unlockedWeek:number|null; pausedUntil:number; restudy:boolean;
};
type Material = {factionId:string;nodeId:string;sourceId:string;weekIndex:number;method:string};
export interface EconomyState {
  works?:EraWorks;
  navy?:Navy;
  policies:CityPolicy[];
  accounts:Account[]; book:Account[]; charges:Quote[]; loans:Loan[]; claims:Claim[]; vouchers:Voucher[];
  population:{cityId:string;expected:number;flowIds:string[]}[];
  markets:Market[]; zones:{cityId:string;theaterId:string}[];
  grants:{seatId:string;cityId:string}[]; tech:Tech[]; materials:Material[]; usedRights:string[];
  receipts:{key:string;payload:string}[]; lastTick:Record<string,number>;
  transit:{id:string;fromCityId:string;toCityId:string;amount:number}[];
  holds:{id:string;asset:Asset;amount:number;voucher:string}[];
  pendingResidents:{flowId:string;toCityId:string;persons:number}[];
  delivered:string[]; losses:{unitId:string;amount:number}[];
}

class Rejection extends Error {}
function check(ok:unknown, code:string):asserts ok { if (!ok) throw new Rejection(code); }
function integer(n:number, code='integerOverflow', min=0, max=Number.MAX_SAFE_INTEGER) {
  check(Number.isSafeInteger(n) && n>=min && n<=max,code);
  return n;
}
function rate(value:number, permille:number) {
  const scaled=BigInt(value)*BigInt(permille);
  return integer(Number((scaled<0n ? scaled-500n : scaled+500n)/1000n),'integerOverflow',Number.MIN_SAFE_INTEGER);
}
function sum(items:number[]) { return items.reduce((n,v)=>integer(n+v),0); }
function get<T>(item:T|undefined, code:string):T { check(item!==undefined,code); return item; }
const cityKey=(id:string)=>'city:'+id;
const privateKey=(id:string)=>'private:'+id;
const bankKey=(id:string)=>'bank:'+id;
const treasuryKey=(id:string)=>'treasury:'+id;
const account=(id:string):Account=>({id,gold:0,grain:0});
const market=(marketId:string,index=1000):Market=>({marketId,index,next:index,supply:0,demand:0});
const assets:Asset[]=['gold','grain'];
const ruler=(seat:Seat)=>seat.role===undefined || seat.role==='ruler';
function allowed(world:Frame, seat:Seat, cityId:string) {
  const control=world.controls.find(c=>c.cityId===cityId);
  return control?.administrationId===seat.factionId && control.militaryControlId===seat.factionId &&
    control.legalOwnerId===seat.factionId && world.cities.some(c=>c.id===cityId && c.ownerId===seat.factionId) &&
    (ruler(seat) || (seat.role==='governor' && seat.cityId===cityId));
}
function grants(world:Frame) {
  return world.seats.flatMap(seat=>world.cities.filter(c=>allowed(world,seat,c.id)).map(c=>({seatId:seat.id,cityId:c.id})));
}
function init(world:Frame):EconomyState {
  const factions=[...new Set(world.seats.map(s=>s.factionId))].sort(compare);
  const accounts=[...world.seats.map(s=>account(privateKey(s.id))),
    ...factions.flatMap(id=>[account(bankKey(id)),account(treasuryKey(id))])];
  const book=[...world.cities.map(c=>({id:cityKey(c.id),gold:c.gold,grain:c.grain})),...accounts.map(a=>({...a}))];
  const population=world.cities.flatMap(c=>c.populationPersons===undefined ? [] :
    [{cityId:c.id,expected:c.populationPersons,flowIds:[]}]);
  return {accounts,book,population,charges:[],loans:[],claims:[],vouchers:[],markets:[market('global')],zones:[],
    policies:initialPolicies(world),grants:grants(world),tech:[],materials:[],usedRights:[],receipts:[],lastTick:{},transit:[],holds:[],pendingResidents:[],delivered:[],losses:[]};
}

export { eraEquipment, portBlocked };
export function initializeEraWorks(s:EconomyState,world:Frame,scenario:ScenarioData,era:EraData):void {
  check(!s.works && !s.tech.length && !Object.keys(s.lastTick).length && !s.receipts.length,'eraAlreadyInitialized');
  const works=createWorks(world,scenario,era);
  const factions=scenario.factions.filter(f=>f.playable && world.seats.some(a=>a.factionId===f.id)).map(f=>f.id).sort(compare);
  check(factions.length && new Set(factions).size===factions.length,'invalidEraFaction');
  // Original research only. No implicit diffusion, disruption or restudy coefficients.
  s.tech=factions.flatMap(factionId=>works.nodes.map(n=>({factionId,nodeId:n.id,chainId:n.chain,
    requires:n.requires===null ? [] : [n.requires],baseCost:n.cost,cost:n.cost,studyPerWeek:n.rate,
    progress:0,sourceWeekIndex:0,unlockedWeek:null,pausedUntil:0,method:null,restudy:false})));
  s.works=works;
}

// ECO-008/009. Only reviewed receipts enter these counters, never submitted quantities.
export function reprice(index:number, band:number, profile:Genesis['randomProfile'], dice?:readonly [number,number]) {
  integer(index,'missingPrice',700,1400);
  integer(band,'missingDemandBand',-150,150);
  let noise=0;
  if (profile==='full') {
    check(dice,'unregisteredMarketRoll');
    noise=(integer(dice[0],'invalidRoll',1,6)+integer(dice[1],'invalidRoll',1,6)-7)*20;
  }
  return Math.max(700,Math.min(1400,index+rate(1000-index,100)+band+noise));
}
export function demandBand(supply:number,demand:number,zoned:boolean) {
  const gap=integer(demand)-integer(supply);
  if (!gap) return 0;
  const large=BigInt(Math.abs(gap))*10n>=BigInt(Math.max(1,supply));
  return Math.sign(gap)*(!zoned || large ? 150 : 50);
}
function price(s:EconomyState,cityId:string) {
  const id=s.zones.find(z=>z.cityId===cityId)?.theaterId ?? 'global';
  return get(s.markets.find(m=>m.marketId===id) ?? (s.markets.length===1 ? s.markets[0] : undefined),'missingPrice');
}
function locks(s:EconomyState,id:string) {
  return sum(s.charges.filter(q=>q.status==='reserved' && q.walletId===id).map(q=>q.amount));
}
function city(w:Frame,id:string) { return get(w.cities.find(c=>c.id===id),'unknownCity'); }
function stock(s:EconomyState,w:Frame,id:string):Stock {
  return id.startsWith('city:') ? city(w,id.slice(5)) : get(s.accounts.find(a=>a.id===id),'unknownAccount');
}
function available(s:EconomyState,w:Frame,id:string,asset:Asset='gold') {
  const held=sum(s.holds.filter(h=>h.id===id && h.asset===asset).map(h=>h.amount));
  return integer(stock(s,w,id)[asset]-held-(asset==='gold' ? locks(s,id) : 0),'negativeAvailable');
}
function emit(events:Notice[],kind:string,data:unknown,ledger:Notice['ledger']='material') {
  events.push({kind,data,ledger});
}

// Separate expected balances from actual wallets; core postings are observed, never repeated.
function post(s:EconomyState,id:string,asset:Asset,delta:number) {
  const line=get(s.book.find(a=>a.id===id),'unknownAccount');
  line[asset]=integer(line[asset]+delta,'unbalancedLedger');
}
// City rows can be shared with the previous sealed world. Private accounts already belong to this batch.
function editCity(w:Frame,id:string){
  const index=w.cities.findIndex(c=>c.id===id);
  return w.cities[index]={...get(w.cities[index],'unknownCity')};
}
function editStock(s:EconomyState,w:Frame,id:string):Stock {
  return id.startsWith('city:')?editCity(w,id.slice(5)):stock(s,w,id);
}
function move(s:EconomyState,w:Frame,from:string,to:string|null,asset:Asset,n:number) {
  check(from!==to && integer(n)<=available(s,w,from,asset),'insufficientAvailable');
  const payer=editStock(s,w,from);
  payer[asset]-=n;
  post(s,from,asset,-n);
  if (to!==null) {
    const payee=editStock(s,w,to);
    payee[asset]=integer(payee[asset]+n);
    post(s,to,asset,n);
  }
}
function population(s:EconomyState,w:Frame,id:string,n:number,flowId:string,posted=false) {
  const line=get(s.population.find(p=>p.cityId===id),'unbalancedFlow');
  check(!line.flowIds.includes(flowId),'unbalancedFlow');
  line.expected=integer(line.expected+n,'negativePersons');
  line.flowIds.push(flowId);
  if(posted)return;
  const c=editCity(w,id);
  c.populationPersons=integer(get(c.populationPersons,'unbalancedFlow')+n,'negativePersons');
}
// Only authenticated material entries can create births, deaths or residents in transit.
// Retirement is already posted by the military register and cannot be requested here.
function closeResidents(s:EconomyState,ctx:Context,events:Notice[]) {
  const flows=ctx.events.filter(e=>e.ledger==='material' && e.kind==='populationFlowVerified')
    .map(e=>e.data as {flowId:string;weekIndex:number;kind:string;persons:number;cityId:string;toCityId:string});
  let people=0;
  for (const f of flows.sort((a,b)=>a.weekIndex-b.weekIndex || compare(a.flowId,b.flowId))) {
    check(f.flowId && f.weekIndex<=ctx.weekIndex && Math.floor(f.weekIndex/4)===Math.floor(ctx.weekIndex/4),'unbalancedFlow');
    const key=canonical(['population',f.kind,f.flowId]),payload=canonical(f);
    const old=s.receipts.find(r=>r.key===key);
    if (old) { check(old.payload===payload,'unbalancedFlow'); continue; }
    const n=integer(f.persons,'negativePersons',1);
    if (f.kind==='birth' || f.kind==='death') {
      const delta=f.kind==='birth' ? n : -n;
      population(s,ctx.world,f.cityId,delta,key);
      people=integer(people+delta,'unbalancedFlow',Number.MIN_SAFE_INTEGER);
    } else if (f.kind==='departure') {
      check(f.cityId!==f.toCityId && s.population.some(p=>p.cityId===f.toCityId),'unbalancedFlow');
      population(s,ctx.world,f.cityId,-n,key);
      s.pendingResidents.push({flowId:f.flowId,toCityId:f.toCityId,persons:n});
    } else {
      const lot=get(s.pendingResidents.find(l=>l.flowId===f.flowId),'unbalancedFlow');
      check(f.kind==='arrival' && lot.toCityId===f.cityId && lot.persons===n,'unbalancedFlow');
      population(s,ctx.world,f.cityId,n,key);
      s.pendingResidents=s.pendingResidents.filter(l=>l!==lot);
    }
    s.receipts.push({key,payload});
    emit(events,'populationPosted',{...f});
  }
  return people;
}
function closeBooks(s:EconomyState,ctx:Context,monthIndex:number,events:Notice[]) {
  const w=ctx.world;
  const manifest=ctx.states.shipmentManifest;
  if (manifest) check(canonical(manifest)===canonical(s.transit),'unbalancedLedger');
  for (const p of s.population) {
    check(p.expected===city(w,p.cityId).populationPersons,'unbalancedFlow');
    emit(events,'populationClosed',{cityId:p.cityId,populationPersons:p.expected,flowIds:p.flowIds});
    p.flowIds=[];
  }
  for (const line of s.book) for (const assetId of assets) {
    const actualClose=stock(s,w,line.id)[assetId];
    check(actualClose===line[assetId],'unbalancedLedger');
    emit(events,'balanceChecked',{monthIndex,accountId:line.id,assetId,actualClose,available:available(s,w,line.id,assetId)});
  }
  for (const lot of s.transit) emit(events,'balanceChecked',{monthIndex,accountId:'transit:'+lot.id,
    assetId:'grain',actualClose:lot.amount,available:0});
}

function quote(s:EconomyState,ctx:Context,seat:Seat,args:Params,events:Notice[]) {
  const w=ctx.world;
  const {cityId,chargeId,purpose,toCityId,toSeatId}=args as Record<string,string>;
  check(cityId && chargeId && purpose,'missingPrice');
  check(!s.charges.some(q=>q.chargeId===chargeId),'duplicateCharge');
  const personal=args.wallet==='privateGold';
  const privateUse=['reward','anonymousSpy','recommendation'].includes(purpose);
  check(!personal || privateUse,'privateSupplyForbidden');
  check(personal || !['anonymousSpy','recommendation'].includes(purpose),'invalidWallet');
  const walletId=personal ? privateKey(seat.id) : cityKey(cityId);
  let payee:string|null=null;
  if (purpose==='trade') {
    check(toCityId && !toSeatId && toCityId!==cityId,'missingCounterparty');
    payee=cityKey(toCityId);
    const dest=city(w,toCityId);
    check(dest.ownerId===seat.factionId || tradeRight(ctx,seat.factionId,dest.ownerId),'tradeForbidden');
  } else if (purpose==='reward') {
    check(toSeatId && !toCityId && w.seats.some(a=>a.id===toSeatId && a.factionId===seat.factionId),'missingCounterparty');
    payee=privateKey(toSeatId);
    check(walletId!==payee,'invalidCounterparty');
  } else check(!toSeatId && !toCityId,'invalidCounterparty');
  const indexUsed=['recover','expedition','repair'].includes(purpose) ? price(s,cityId).index : 1000;
  const amount=rate(integer(args.baseGold as number,'missingPrice',1),indexUsed);
  check(amount<=available(s,w,walletId),'insufficientAvailable');
  const q:Quote={chargeId,seatId:seat.id,cityId,walletId,payee,purpose,amount,indexUsed,status:'reserved',paid:0};
  s.charges.push(q);
  emit(events,'paymentReserved',{...q});
}
function accrue(loan:Loan) {
  loan.interestGold=rate(loan.principalGold,20);
  loan.accruedGold=integer(loan.accruedGold+loan.interestGold);
}
function repay(s:EconomyState,w:Frame,loan:Loan,amount:number,month:number,events:Notice[],paymentId:string) {
  check(loan.lastMonth<month,'loanAlreadySettled');
  if (!loan.paidGold && loan.cutoff==='beforePayment') accrue(loan);
  const paidGold=Math.min(amount,integer(loan.principalGold+loan.accruedGold),available(s,w,loan.walletId));
  check(paidGold>0,'insufficientAvailable');
  const interest=loan.priority==='interestFirst' ? Math.min(paidGold,loan.accruedGold) : Math.max(0,paidGold-loan.principalGold);
  move(s,w,loan.walletId,loan.bankId,'gold',paidGold);
  loan.accruedGold-=interest;
  loan.principalGold-=paidGold-interest;
  loan.paidGold=integer(loan.paidGold+paidGold);
  emit(events,'loanPayment',{loanId:loan.loanId,paymentId,paidGold,interest,principal:paidGold-interest});
}
function settleLoans(s:EconomyState,month:number,events:Notice[]) {
  for (const loan of s.loans) {
    if (loan.lastMonth>=month || !(loan.paidGold || loan.principalGold || loan.accruedGold)) continue;
    if (!loan.paidGold || loan.cutoff==='afterPayment') accrue(loan);
    const outstandingGold=integer(loan.principalGold+loan.accruedGold);
    emit(events,'loanSettled',{loanId:loan.loanId,interestGold:loan.interestGold,paidGold:loan.paidGold,outstandingGold});
    loan.lastMonth=month;
    loan.recordUntil=month+12;
    loan.paidGold=0;
    loan.interestGold=0;
  }
}

// ECO-010/011. The source list is both the provenance and the FIFO loss-restoration order.
function divert(s:EconomyState,ctx:Context,order:Action,seat:Seat,events:Notice[]) {
  const {args}=order, cityId=args.cityId as string, caseId=args.caseId as string;
  const tax=order.action==='divertTax';
  const sources=s.vouchers.filter(v=>v.cityId===cityId && v.tax===tax && (tax ?
    args.sourceWeekIndex===undefined || v.weekIndex===args.sourceWeekIndex : v.sourceVoucherId===args.sourceVoucherId));
  const assetId=get(sources[0],'unfundedDiversion').assetId;
  const base=sum(sources.map(v=>v.amount));
  const amount=tax ? rate(base,integer(args.ratePermille as number,'invalidTaxRate',100,400)) : args.amount as number;
  check(amount>0 && amount<=sum(sources.map(v=>v.amount-v.taken)) &&
    amount<=available(s,ctx.world,cityKey(cityId),assetId),'unfundedDiversion');
  let claim=s.claims.find(c=>c.caseId===caseId && c.assetId===assetId);
  check(!s.claims.some(c=>c.caseId===caseId && (c.seatId!==seat.id || c.ruling)),'duplicateClaim');
  if (!claim) {
    claim={caseId,seatId:seat.id,assetId,treasuryId:treasuryKey(seat.factionId),illicit:0,paid:0,sources:[],ruling:null};
    s.claims.push(claim);
  }
  move(s,ctx.world,cityKey(cityId),privateKey(seat.id),assetId,amount);
  claim.illicit=integer(claim.illicit+amount);
  let left=amount;
  for (const v of sources) {
    const taken=Math.min(left,v.amount-v.taken);
    if (!taken) continue;
    left-=taken;
    v.taken+=taken;
    const traceId=canonical([seat.id,order.intentId,v.sourceVoucherId]);
    claim.sources.push({traceId,cityId,amount:taken,returned:0});
    emit(events,'diversionPosted',{sourceVoucherId:v.sourceVoucherId,assetId,amount:taken,traceId,caseId,cityId,seatId:seat.id});
  }
}
function recover(s:EconomyState,world:Frame,c:Claim,amount:number,events:Notice[],receiptId:string) {
  const {caseId,assetId}=c, payer=privateKey(c.seatId);
  const target=c.ruling?.total ?? rate(c.illicit,500);
  const paid=Math.min(target-c.paid,amount,available(s,world,payer,assetId));
  let left=paid;
  for (const source of c.sources) {
    const returned=Math.min(left,source.amount-source.returned);
    if (!returned) continue;
    move(s,world,payer,cityKey(source.cityId),assetId,returned);
    source.returned+=returned;
    left-=returned;
  }
  if (left) move(s,world,payer,c.treasuryId,assetId,left);
  c.paid+=paid;
  emit(events,'recoveryPosted',{caseId,assetId,receiptId,paid,returnedToSource:paid-left,fineToTreasury:left,due:target-c.paid});
}
function rulings(s:EconomyState,ctx:Context,monthIndex:number) {
  for (const e of ctx.events) if (e.kind==='recoveryOrdered' && e.ledger==='information') {
    const {caseId,finePermille,related,voucherRefs}=e.data as {caseId:string;finePermille:number;related:boolean;voucherRefs:string[]};
    const claims=s.claims.filter(c=>c.caseId===caseId);
    check(claims.length && !claims.some(c=>c.ruling),'duplicateClaim');
    integer(finePermille,'invalidFineRate',2000,3000);
    const refs=claims.flatMap(c=>c.sources.map(v=>v.traceId));
    check(Array.isArray(voucherRefs) && typeof related==='boolean' &&
      canonical([...new Set(voucherRefs)].sort(compare))===canonical(refs.sort(compare)),'duplicateClaim');
    for (const c of claims) c.ruling={monthIndex,finePermille,related,total:rate(c.illicit,finePermille)};
  }
}

// ECO-013..015. Training consumes the facility's real state and the current faction's
// entitlement separately. The technology bit on TrainingSite belongs to its original owner.
export function canTrain(s:EconomyState,c:City,factionId:string,level:number,nodeId?:string) {
  const site=c.trainingSite;
  return !!site && c.ownerId===factionId && site.region && !site.damaged && level>=1 && site.level>=level &&
    (nodeId===undefined ? site.ownerId===factionId && site.technology :
      s.tech.some(t=>t.factionId===factionId && t.nodeId===nodeId && t.unlockedWeek!==null));
}
function tradeRight(ctx:Context,a:string,b:string,alliance=false) {
  return ctx.states.tradeRight?.(a,b,ctx.weekIndex,ctx.world.roads.filter(r=>r.open).map(r=>r.id),alliance);
}
function node(s:EconomyState,factionId:string,nodeId:string) {
  return s.tech.find(t=>t.factionId===factionId && t.nodeId===nodeId);
}
function orderedTech(s:EconomyState) {
  const chains=new Map<string,Tech[]>();
  for (const t of s.tech) {
    const key=canonical([t.factionId,t.chainId]);
    const group=chains.get(key) ?? [];
    group.push(t);
    chains.set(key,group);
  }
  const ordered:Tech[]=[];
  for (const key of [...chains.keys()].sort(compare)) {
    let pending=chains.get(key)!;
    check(pending.length>=3 && pending.length<=5,'invalidTechDag');
    const done=new Set<string>();
    while (pending.length) {
      const layer=pending.filter(t=>t.requires.every(id=>done.has(id))).sort((a,b)=>compare(a.nodeId,b.nodeId));
      check(layer.length,'invalidTechDag');
      for (const t of layer) { done.add(t.nodeId); ordered.push(t); }
      pending=pending.filter(t=>!done.has(t.nodeId));
    }
  }
  return ordered;
}
function configure(s:EconomyState,ctx:Context,factionId:string,a:Params) {
  const nodeId=a.nodeId as string,chainId=a.chainId as string;
  const requires=[a.requires,a.requires2,a.requires3,a.requires4].filter((id):id is string=>typeof id==='string');
  check(ctx.weekIndex===0 && !node(s,factionId,nodeId) && !requires.includes(nodeId) &&
    requires.length===new Set(requires).size,'invalidTechDag');
  const baseCost=integer(a.baseCost as number,'missingStudyBasis',100,300);
  s.tech.push({nodeId,factionId,chainId,requires,baseCost,cost:baseCost,
    studyPerWeek:integer(a.studyPerWeek as number,'missingStudyBasis',1),
    minLagWeeks:integer(a.minLagWeeks as number,'missingStudyBasis',12,24),
    rollbackPermille:integer(a.rollbackPermille as number,'missingStudyBasis',400,700),
    restudyPermille:integer(a.restudyPermille as number,'missingStudyBasis',600,800),
    progress:0,sourceWeekIndex:0,unlockedWeek:null,pausedUntil:0,method:null,restudy:false});
}
function study(s:EconomyState,ctx:Context,factionId:string,a:Params) {
  const week=ctx.weekIndex;
  const t=get(node(s,factionId,a.nodeId as string),'invalidTechDag');
  const method=a.method as string;
  if (s.works) {
    check(method==='original' && a.sourceId===undefined && a.sourceFactionId===undefined,'studyUnavailable');
    check(t.requires.every(id=>node(s,factionId,id)?.unlockedWeek!=null),'prerequisiteLocked');
    check(!s.tech.some(x=>x.factionId===factionId && x.method!==null && x.unlockedWeek===null),'studyUnavailable');
  }
  check(t.unlockedWeek===null && week>=t.pausedUntil && (t.method===null ||
    (t.method==='trade' && method==='trade')),'studyUnavailable');
  let sourceWeekIndex=week, multiplier=1000;
  if (method==='imitate' || method==='trade') {
    const other=a.sourceFactionId as string;
    const source=node(s,other,t.nodeId);
    check(other!==factionId && source && source.unlockedWeek!==null,'missingStudyBasis');
    sourceWeekIndex=source.unlockedWeek;
    const right=tradeRight(ctx,factionId,other,method==='imitate');
    if (method==='imitate') multiplier=right ? 600 : 700;
    else {
      check(right!==undefined,'tradeForbidden');
      const key=canonical([factionId,right,Math.floor(week/12)]);
      check(!s.usedRights.includes(key),'duplicateStudy');
      s.usedRights.push(key);
      t.progress=integer(t.progress+50);
    }
  } else if (method!=='original') {
    const material=get(s.materials.find(m=>m.factionId===factionId && m.nodeId===t.nodeId &&
      m.method===method && m.sourceId===a.sourceId),'missingStudyBasis');
    sourceWeekIndex=material.weekIndex;
    if (method==='artisan') multiplier=500;
  }
  if (!t.method) t.sourceWeekIndex=sourceWeekIndex;
  t.method=method;
  t.cost=rate(t.baseCost,t.restudy ? get(t.restudyPermille,'missingStudyBasis') : multiplier);
}
function advanceTech(s:EconomyState,ctx:Context,events:Notice[],local?:Talents) {
  const week=ctx.weekIndex;
  for (const e of ctx.events) {
    if (s.works || e.ledger!=='information') continue;
    if (e.kind==='techMaterial') {
      const m=e.data as Material & {verified:boolean};
      if (m.verified===true && ['fragment','artisan','spy'].includes(m.method) && m.weekIndex<=week &&
        !s.materials.some(x=>x.sourceId===m.sourceId && x.nodeId===m.nodeId)) {
        s.materials.push({sourceId:m.sourceId,factionId:m.factionId,nodeId:m.nodeId,weekIndex:m.weekIndex,method:m.method});
      }
    }
    if (e.kind!=='spyResolved') continue;
    const d=e.data as {operationId:string;victimId:string;factionId:string;acquisition:number;
      trueNodeIds?:string[];disruptNodeIds?:string[]};
    const targets=d.disruptNodeIds ?? [], real=d.trueNodeIds ?? [];
    if (!(real.length || targets.length)) continue;
    integer(d.acquisition,'missingSpyInputs',0,100);
    check(targets.every(id=>real.includes(id) && node(s,d.victimId,id)),'asymmetricTarget');
    for (const nodeId of [...new Set(real)].sort(compare)) {
      if (d.acquisition<40 || s.materials.some(m=>m.method==='spy' && m.sourceId===d.operationId && m.nodeId===nodeId)) continue;
      s.materials.push({nodeId,method:'spy',factionId:d.factionId,weekIndex:week,sourceId:d.operationId});
      if (!targets.includes(nodeId)) continue;
      const t=get(node(s,d.victimId,nodeId),'asymmetricTarget');
      const lostProgress=d.acquisition>=90 ? t.progress : d.acquisition>=65 ? rate(t.progress,get(t.rollbackPermille,'missingStudyBasis')) : 0;
      t.progress-=lostProgress;
      if (d.acquisition<65) t.pausedUntil=(Math.floor(week/12)+1)*12;
      else if (d.acquisition>=90 || t.progress<t.cost) {
        t.unlockedWeek=null;
        t.restudy=true;
        t.method=null;
        t.cost=rate(t.baseCost,get(t.restudyPermille,'missingStudyBasis'));
      }
      emit(events,'techDisrupted',{operationId:d.operationId,victimId:t.factionId,nodeId,lostProgress,pausedUntil:t.pausedUntil});
    }
  }
  for (const t of orderedTech(s)) {
    if (!t.method || t.unlockedWeek!==null || week<t.pausedUntil) continue;
    const bonus=t.method==='original' && t.requires.length ? local?.study(t.factionId)??0 : 0;
    if (t.method!=='trade') t.progress=Math.min(t.cost,integer(t.progress+t.studyPerWeek+bonus));
    const ready=t.method==='original' || week>=t.sourceWeekIndex+get(t.minLagWeeks,'missingStudyBasis');
    const unlocked=ready && t.progress>=t.cost && t.requires.every(id=>node(s,t.factionId,id)!.unlockedWeek!==null);
    if (unlocked) t.unlockedWeek=week;
    emit(events,'techAdvanced',{factionId:t.factionId,nodeId:t.nodeId,progress:t.progress,unlocked});
    if(unlocked&&s.works)for(const seat of ctx.world.seats.filter(a=>a.factionId===t.factionId&&a.role==='ruler').sort((a,b)=>compare(a.id,b.id))){
      emit(events,'craftLearned',{seatId:seat.id,factionId:t.factionId,nodeId:t.nodeId});
    }
  }
}

function quoteMarkets(s:EconomyState,ctx:Context,monthIndex:number,events:Notice[]) {
  for (const m of s.markets) {
    const {marketId,supply,demand}=m;
    const band=demandBand(supply,demand,s.zones.length>0);
    if (s.zones.length) emit(events,'zoneDemandReady',{marketId,supply,demand,demandBand:band});
    let dice:[number,number]|undefined;
    if (ctx.world.randomProfile==='full') {
      if (ctx.draw) {
        dice=[1+ctx.draw('economy.market',marketId,0,6),1+ctx.draw('economy.market',marketId,1,6)];
      } else {
        const rolls=ctx.events.filter(e=>e.kind==='marketRolled').map(e=>e.data as Params)
          .filter(r=>r.marketId===marketId && r.monthIndex===monthIndex);
        check(rolls.length===1,'unregisteredMarketRoll');
        dice=[rolls[0]!.die1 as number,rolls[0]!.die2 as number];
      }
    }
    m.next=reprice(m.index,band,ctx.world.randomProfile,dice);
    emit(events,'marketQuoted',{marketId,monthIndex,next:m.next});
  }
}

function crossZone(s:EconomyState,fromCityId:string,toCityId:string,amount:number) {
  const from=price(s,fromCityId),to=price(s,toCityId);
  if (from!==to) {
    from.demand=integer(from.demand+amount);
    to.supply=integer(to.supply+amount);
  }
}
// Core journal is cumulative within a transaction. Consume each kind only at its writer's heartbeat.
function observe(s:EconomyState,ctx:Context) {
  const {world:w,phase,weekIndex}=ctx;
  const unitCity=(id:string)=>get(w.units.find(u=>u.id===id),'unbalancedLedger').cityId;
  // Life can accept two equal batches for the same private unit in a week. Its notice has
  // no intent ID, so the committed journal ordinal distinguishes them; lastTick guards replay.
  let privateBatch=0;
  const rationKeys=new Set<string>();
  for (const e of ctx.events) {
    if (e.ledger!=='material') continue;
    const d=e.data as Record<string,unknown>;
    const cityId=d.cityId as string;
    const unitId=d.unitId as string;
    if (phase==='W0' && e.kind==='mustered') {
      post(s,cityKey(cityId),'gold',-integer(d.paid as number));
      population(s,w,cityId,-integer(d.persons as number),canonical(['muster',d.seatId,d.intentId]),true);
    }
    if (phase==='W0' && e.kind==='privateRecruited') {
      const flowId=canonical(['privateRecruit',weekIndex,d.characterId,unitId,privateBatch++]);
      population(s,w,cityId,-integer(d.persons as number,'negativePersons',1),flowId,true);
    }
    if (phase==='W0' && e.kind==='serviceMoved' && d.from==='active' && d.to==='resident') {
      population(s,w,cityId,integer(d.persons as number),d.sourceEventId as string,true);
    }
    if (phase==='W0' && e.kind==='deliveryAccepted') {
      const id=canonical(['treaty',d.receiptId]);
      if (s.delivered.includes(id)) continue;
      const from=d.fromCityId as string,to=d.toCityId as string,n=integer(d.amount as number);
      check(d.asset==='gold' || d.asset==='grain','unbalancedLedger');
      post(s,cityKey(from),d.asset,-n);
      post(s,cityKey(to),d.asset,n);
      s.delivered.push(id);
      if (d.asset==='grain') crossZone(s,from,to,n);
    }
    // C1 transfers wages from the city to the personal purse. C2 consumes
    // that receipt once in the expected book, never charging the city twice.
    if (phase==='C2' && e.kind==='careerPaid') {
      check(!!s.works && typeof d.characterId==='string','invalidCareerPayment');
      post(s,cityKey(cityId),'gold',-integer(d.amount as number,'invalidCareerPayment',1));
    }
    if (phase==='W0' && e.kind==='custodyExchanged') {
      const n=integer(d.price as number);
      post(s,cityKey(unitCity(unitId)),'gold',-n);
      post(s,cityKey(unitCity(d.captorUnitId as string)),'gold',n);
    }
    if ((phase==='W0' && e.kind==='rejoined') || (phase==='W5' && ['trained','rested'].includes(e.kind))) {
      post(s,cityKey(cityId ?? unitCity(unitId)),'gold',-integer(d.paid as number));
    }
    if (phase==='W0' && e.kind==='dispatched') {
      const id=canonical([d.seatId??d.ownerId,d.intentId]), fromCityId=d.fromCityId as string, toCityId=d.toCityId as string;
      if (s.transit.some(l=>l.id===id) || s.delivered.includes(id)) continue;
      const amount=integer(d.amount as number);
      post(s,cityKey(fromCityId),'grain',-amount);
      s.transit.push({id,fromCityId,toCityId,amount});
    }
    if (phase==='W1' && e.kind==='delivered') {
      const id=canonical([d.seatId??d.ownerId,d.intentId]);
      if (s.delivered.includes(id)) continue;
      const lot=get(s.transit.find(l=>l.id===id),'unbalancedLedger');
      check(lot.amount===d.amount && lot.fromCityId===d.fromCityId && lot.toCityId===d.toCityId,'unbalancedLedger');
      s.transit=s.transit.filter(l=>l!==lot);
      s.delivered.push(id);
      post(s,cityKey(lot.toCityId),'grain',lot.amount);
      crossZone(s,lot.fromCityId,lot.toCityId,lot.amount);
    }
    if (phase==='W2' && e.kind==='produced') {
      const sourceVoucherId=canonical(['tax',cityId,weekIndex]);
      if (s.vouchers.some(v=>v.sourceVoucherId===sourceVoucherId)) continue;
      const grain=integer(d.grain as number),gold=integer(d.gold as number),m=price(s,cityId);
      post(s,cityKey(cityId),'gold',gold);
      post(s,cityKey(cityId),'grain',grain);
      m.supply=integer(m.supply+grain);
      s.vouchers.push({cityId,sourceVoucherId,weekIndex,assetId:'gold',tax:true,amount:gold,taken:0});
    }
    if (phase==='W2' && e.kind==='fed') {
      const weekFlow=canonical([weekIndex,cityId,d.groupId??null]);
      if (rationKeys.has(weekFlow)) continue;
      rationKeys.add(weekFlow);
      const m=price(s,cityId), paid=integer(d.paid as number),need=integer(d.need as number);
      check(need>=paid,'unbalancedLedger');
      post(s,cityKey(cityId),'grain',-paid);
      m.demand=integer(m.demand+need);
    }
    if (phase==='W5' && (e.kind==='stockLost' || e.kind==='stockReserved' || e.kind==='stockReleased')) {
      const id=cityKey(cityId),asset=d.assetId;
      check(asset==='gold' || asset==='grain','unbalancedLedger');
      const amount=integer(d.amount as number,'unbalancedLedger',1),voucher=d.voucherId as string;
      check(voucher,'unbalancedLedger');
      const key=canonical([e.kind,voucher]),payload=canonical(d),prior=s.receipts.find(r=>r.key===key);
      if (prior) { check(prior.payload===payload,'unbalancedLedger'); continue; }
      if (e.kind==='stockLost') post(s,id,asset,-amount);
      else if (e.kind==='stockReserved') s.holds.push({id,asset,amount,voucher});
      else {
        const held=get(s.holds.find(h=>h.voucher===voucher && h.id===id && h.asset===asset && h.amount===amount),'unbalancedLedger');
        s.holds=s.holds.filter(h=>h!==held);
      }
      s.receipts.push({key,payload});
    }
    if (phase==='W5' && e.kind==='payrollVerified') {
      const sourceVoucherId=d.sourceVoucherId as string;
      check(d.assetId==='grain' || d.assetId==='gold','unbalancedLedger');
      if (!s.vouchers.some(v=>v.sourceVoucherId===sourceVoucherId)) s.vouchers.push({cityId,sourceVoucherId,weekIndex,
        assetId:d.assetId,tax:false,amount:integer(integer(d.authorized as number)-integer(d.paid as number)),taken:0});
    }
    if (phase==='W5' && (e.kind==='battleRound' || e.kind==='battleResolved')) {
      // Count received casualties only. Outgoing support contributions describe the same losses.
      const {losses}=battleFacts(d);
      check(losses.length===2 && losses[0]!.unitId!==losses[1]!.unitId,'unbalancedLedger');
      for (const {unitId,loss} of losses) s.losses.push({unitId,amount:integer(loss)});
    }
    if (phase==='W5' && e.kind==='unitExited') s.losses.push({unitId,amount:sum([d.dead,d.wounded,d.captured] as number[])});
  }
}

export function reservedGold(state:unknown,cityId:string) {
  return state ? locks(state as EconomyState,cityKey(cityId)) : 0;
}
function requireCity(s:EconomyState,ctx:Context,seat:Seat,id:string) {
  check(allowed(ctx.world,seat,id) && (ctx.phase==='W0' || s.grants.some(g=>g.cityId===id && g.seatId===seat.id)),'outOfScope');
}
// Keep the historical checks separate from legacy scripts' implicit ruler.
type WorksInputs=DomainInputs & {worksAccess?:(seatId:string,cityId:string,unitId?:string)=>boolean};
function worksSeat(w:Frame,seat:Seat) {
  return !!seat.characterId && seat.weeklyActionLimit>0 && seat.factionId!=='neutral' &&
    (seat.role==='ruler' || seat.role==='governor') && w.seats.some(a=>a.id===seat.id && a.role===seat.role &&
      a.characterId===seat.characterId && a.cityId===seat.cityId && a.factionId===seat.factionId && a.weeklyActionLimit>0);
}
function researchView(s:EconomyState,seat:Seat,w:Frame,inputs?:WorksInputs) {
  const tech=s.tech.filter(t=>t.factionId===seat.factionId);
  if (!s.works) return {tech:ruler(seat) ? tech : []};
  // project supplies the current authenticated Seat. The display slice need not
  // expose the global seat list; a richer input must still match its binding.
  const binding=Object.hasOwn(w,'seats') ? w : {...w,seats:[seat]};
  if (!tech.length || !worksSeat(binding,seat)) return {tech:[]};
  const sites=new Set(w.cities.filter(c=>worksCity(s,w,seat,inputs,c.id)).map(c=>c.id));
  if (!sites.size) return {tech:[]};
  const works=worksView(s.works,tech,id=>w.units.some(u=>u.id===id && u.ownerId===seat.factionId &&
    u.troopCount>0 && sites.has(u.cityId) && worksCity(s,w,seat,inputs,u.cityId,id)));
  return {tech:ruler(seat) ? structuredClone(tech) : [],works,navy:navyView(s,w,seat,dock(s,w,seat,inputs,true))};
}
function worksCity(s:EconomyState,w:Frame,seat:Seat,inputs:WorksInputs|undefined,cityId:string,unitId?:string,frozen=true) {
  return allowed(w,seat,cityId) && !inputs?.accessPending?.(cityId) &&
    (!frozen || s.grants.some(g=>g.seatId===seat.id && g.cityId===cityId)) &&
    (!inputs?.worksAccess || inputs.worksAccess(seat.id,cityId,unitId));
}
function garrison(s:EconomyState,ctx:Context,seat:Seat,unitId:string,cityId?:string) {
  const w=ctx.world;
  const u=get(w.units.find(u=>u.id===unitId && u.ownerId===seat.factionId),'outOfScope');
  check((cityId===undefined || cityId===u.cityId) && worksCity(s,w,seat,ctx.states,u.cityId,u.id,false),'outOfScope');
  check(!ctx.lockedIds.includes(u.id),'unitLocked');
  check(u.troopCount>0 && u.morale>0,'armyNotReady');
  const roster=get(w.rosters.find(r=>r.unitId===u.id),'armyNotReady');
  try { verifyRoster(u,roster); } catch { throw new Rejection('armyNotReady'); }
  return u;
}
function onRoute(works:EraWorks,w:Frame,cityId:string,gear:EraGear) {
  return !!w.roads && gear.cities.includes(cityId) && works.roads.some(({from,to,kind})=>kind===gear.terrain &&
    (from===cityId || to===cityId) && w.roads.some(r=>r.open &&
      ((r.from===from && r.to===to) || (r.from===to && r.to===from))));
}
function dock(s:EconomyState,w:Frame,seat:Seat,inputs:WorksInputs|undefined,frozen:boolean):Dock {
  return {
    access:(id,unit)=>worksCity(s,w,seat,inputs,id,unit,frozen),
    available:(id,asset)=>available(s,w,cityKey(id),asset),
    repairPrice:(id,base)=>rate(base,price(s,id).index),
    canBuild:(id,gear)=>canTrain(s,city(w,id),seat.factionId,1,gear.node) && onRoute(s.works!,w,id,gear),
  };
}
function posting(s:EconomyState,w:Frame):Posting {
  return {
    move:(from,to,asset,n)=>move(s,w,from,to,asset,n),
    open(id) {
      check(!s.book.some(a=>a.id===id) && !s.accounts.some(a=>a.id===id),'duplicateAccount');
      s.accounts.push(account(id));s.book.push(account(id));
    },
    close(id) {
      for (const rows of [s.accounts,s.book]) {
        const line=get(rows.find(a=>a.id===id),'unknownAccount');
        check(!line.gold && !line.grain,'unbalancedLedger');
        rows.splice(rows.indexOf(line),1);
      }
    },
  };
}
function arm(s:EconomyState,ctx:Context,seat:Seat,o:Action,events:Notice[]) {
  const works=get(s.works,'eraDisabled'),w=ctx.world;
  check(worksSeat(w,seat) && o.weekIndex===ctx.weekIndex,'outOfScope');
  const {unitId,cityId,gearId,targetUnitId}=o.args;
  check(typeof unitId==='string','outOfScope');
  const {factionId,id:seatId}=seat;
  if (o.action==='transferFleet') {
    check(typeof targetUnitId==='string' && unitId!==targetUnitId && Object.keys(o.args).length===2,'invalidTransfer');
    const from=garrison(s,ctx,seat,unitId);
    garrison(s,ctx,seat,targetUnitId,from.cityId);
    const fleet=get(eraEquipment(s,unitId).fleet,'missingFleet');
    const row=get(works.equipped.find(r=>r.unitId===unitId && r.gearId===fleet.id && r.factionId===factionId),'missingFleet');
    check(!eraEquipment(s,targetUnitId).fleet,'alreadyEquipped');
    row.unitId=targetUnitId;
    emit(events,'fleetTransferred',{seatId,intentId:o.intentId,unitId,targetUnitId,cityId:from.cityId,gearId:row.gearId,issueId:row.issueId});
    return 0;
  }
  check(typeof cityId==='string' && typeof gearId==='string' && Object.keys(o.args).length===3,'invalidEraGear');
  garrison(s,ctx,seat,unitId,cityId);
  const gear=get(works.gear.find(g=>g.id===gearId),'invalidEraGear');
  check(!eraEquipment(s,unitId)[gear.kind],'alreadyEquipped');
  check(!ctx.besiegedIds.includes(cityId) && canTrain(s,city(w,cityId),factionId,1,gear.node) &&
    onRoute(works,w,cityId,gear),'siteUnavailable');
  const issueId=canonical([seatId,o.intentId]);
  move(s,w,cityKey(cityId),null,'gold',gear.gold);
  works.equipped.push({unitId,gearId,factionId,issueId});
  emit(events,'gearEquipped',{seatId,intentId:o.intentId,issueId,cityId,unitId,gearId,paid:gear.gold});
  return -gear.gold;
}
function settleEquipment(works:EraWorks,w:Frame,events:Notice[]) {
  const issues=new Set<string>(),slots=new Set<string>();
  works.equipped=works.equipped.filter(row=>{
    const {issueId,unitId,gearId,factionId}=row;
    const gear=get(works.gear.find(g=>g.id===gearId),'invalidEraGear');
    const slot=canonical([unitId,gear.kind]);
    check(!issues.has(issueId) && !slots.has(slot),'invalidEraEquipment');
    issues.add(issueId); slots.add(slot);
    if (w.units.some(u=>u.id===unitId && u.ownerId===factionId && u.troopCount>0)) return true;
    emit(events,'gearLost',{issueId,unitId,gearId,factionId});
    return false;
  });
}
function act(s:EconomyState,ctx:Context,o:Action,events:Notice[],month:number):number {
  const {actor:seat,world:w}=ctx;
  check(seat && seat.id===o.seatId && o.domain==='economy' && Object.hasOwn(specs,o.action) &&
    specs[o.action as keyof typeof specs].phase===ctx.phase,'outOfScope');
  const {args:a,intentId}=o, {factionId}=seat;
  const cityId=a.cityId as string;
  if (cityId && a.wallet!=='privateGold') requireCity(s,ctx,seat,cityId);
  if (a.wallet==='privateGold') check(city(w,cityId).ownerId===factionId,'outOfScope');
  if (a.amount!==undefined) integer(a.amount as number,'invalidAmount',1);
  switch (o.action) {
    case 'policy': {
      check(cityId && isPolicy(a.policy) && Object.keys(a).every(k=>k==='cityId' || k==='policy'),'invalidPolicy');
      check(o.weekIndex===ctx.weekIndex && ctx.weekIndex%4===0,'orderNotEffective');
      check(!ctx.states.accessPending?.(cityId),'outOfScope');
      const plan=get(s.policies.find(p=>p.cityId===cityId),'invalidPolicy');
      check(integer(plan.efficiency,'INVALID_FACTOR',250,1000)>=400,'CITY_ISOLATED');
      const letters=integer(w.letters[cityId] as number,'quotaShort',1);
      w.letters[cityId]=letters-1;
      plan.policy=a.policy;
      emit(events,'policyOrdered',{cityId,monthIndex:month,policy:plan.policy,cityWorkOrder:1},'authority');
      break;
    }
    case 'quote': quote(s,ctx,seat,a,events); break;
    case 'cancel':
    case 'pay': {
      const q=get(s.charges.find(c=>c.chargeId===a.chargeId && c.seatId===seat.id && c.status==='reserved'),'missingCharge');
      if (o.action==='cancel') {
        q.status='cancelled';
        emit(events,'paymentReleased',{chargeId:q.chargeId,amount:q.amount});
        break;
      }
      if (q.walletId===cityKey(q.cityId)) requireCity(s,ctx,seat,q.cityId);
      if (q.purpose==='trade') {
        const dest=city(w,q.payee!.slice(5));
        check(dest.ownerId===factionId || tradeRight(ctx,factionId,dest.ownerId),'tradeForbidden');
      }
      const amount=integer((a.amount ?? q.amount) as number,'invalidAmount',1,q.amount);
      q.status='paid';
      q.paid=amount;
      move(s,w,q.walletId,q.payee,'gold',amount);
      emit(events,'paymentPosted',{...q,released:q.amount-amount,paymentId:intentId});
      return q.payee===null ? -amount : 0;
    }
    case 'fundBank': {
      check(ruler(seat),'outOfScope');
      const amount=a.amount as number;
      move(s,w,cityKey(cityId),bankKey(factionId),'gold',amount);
      emit(events,'bankFunded',{cityId,factionId,amount});
      break;
    }
    case 'borrow': {
      const loanId=a.loanId as string, amount=a.amount as number;
      check(!s.loans.some(l=>l.loanId===loanId),'duplicateLoan');
      check(['beforePayment','afterPayment'].includes(a.cutoff as string) &&
        ['interestFirst','principalFirst'].includes(a.priority as string),'missingLoanTerms');
      check(city(w,cityId).ownerId===factionId,'outOfScope');
      const walletId=a.wallet==='privateGold' ? privateKey(seat.id) : cityKey(cityId), bankId=bankKey(factionId);
      move(s,w,bankId,walletId,'gold',amount);
      s.loans.push({loanId,seatId:seat.id,walletId,bankId,principalGold:amount,accruedGold:0,cutoff:a.cutoff as string,
        priority:a.priority as string,paidGold:0,interestGold:0,lastMonth:month-1,recordUntil:month+12});
      emit(events,'loanIssued',{loanId,walletId,bankId,amount});
      break;
    }
    case 'repay': {
      const loan=get(s.loans.find(l=>l.loanId===a.loanId),'missingLoanTerms');
      if (loan.walletId.startsWith('city:')) requireCity(s,ctx,seat,loan.walletId.slice(5));
      else check(loan.seatId===seat.id,'outOfScope');
      repay(s,w,loan,a.amount as number,month,events,intentId);
      break;
    }
    case 'zone': {
      check(ruler(seat) && !s.zones.some(z=>z.cityId===cityId) && s.markets.length===1 &&
        s.markets[0]!.marketId==='global' && a.theaterId!=='global','ambiguousZone');
      s.zones.push({cityId,theaterId:a.theaterId as string});
      break;
    }
    case 'migrate': {
      const to=a.toCityId as string, persons=integer(a.persons as number,'negativePersons',1);
      check(cityId!==to,'unbalancedFlow');
      requireCity(s,ctx,seat,to);
      const flowId=canonical([seat.id,intentId]);
      population(s,w,cityId,-persons,flowId);
      population(s,w,to,persons,flowId);
      emit(events,'personsMoved',{flowId,fromCityId:cityId,toCityId:to,persons});
      break;
    }
    case 'divertTax':
    case 'divertPay': divert(s,ctx,o,seat,events); break;
    case 'falseReport': {
      const unit=get(w.units.find(u=>u.id===a.unitId && u.ownerId===factionId),'outOfScope');
      requireCity(s,ctx,seat,unit.cityId);
      let actual:number|string=unit.troopCount,reported:number|string;
      if (a.claim==='losses') {
        actual=sum(s.losses.filter(l=>l.unitId===unit.id).map(l=>l.amount));
        reported=rate(actual,1000-integer(a.ratePermille as number,'invalidClaim',300,700));
      } else if (a.claim==='quality') {
        const cohorts=w.rosters.find(r=>r.unitId===unit.id)?.cohorts.filter(c=>c.status==='active');
        check(cohorts?.length && cohorts.every(c=>c.training<40 && c.battleCount<2),'invalidClaim');
        actual='recruit'; reported='elite';
      } else reported=rate(actual,integer(a.ratePermille as number,'invalidClaim',1100,1400));
      check(!s.works || !talents(ctx)?.exposes(unit.cityId),'invalidClaim');
      emit(events,'falseReportFiled',{unitId:unit.id,claim:a.claim,seatId:seat.id,actual,reported,intentId},'information');
      break;
    }
    case 'returnLoot': {
      const c=get(s.claims.find(c=>c.caseId===a.caseId && c.assetId===a.assetId && c.seatId===seat.id),'outOfScope');
      check(!c.ruling && c.paid<rate(c.illicit,500),'duplicateClaim');
      recover(s,w,c,a.amount as number,events,intentId);
      break;
    }
    case 'naval': {
      check(s.works,'eraDisabled');
      check(worksSeat(w,seat) && o.weekIndex===ctx.weekIndex &&
        w.cities.some(c=>worksCity(s,w,seat,ctx.states,c.id,undefined,false)),'outOfScope');
      return navalOrder(s,ctx,o,dock(s,w,seat,ctx.states,false),posting(s,w),events,
        (id,city)=>garrison(s,ctx,seat,id,city),check);
    }
    case 'equip':
    case 'transferFleet': return arm(s,ctx,seat,o,events);
    case 'techNode':
    case 'study': {
      check(ruler(seat),'outOfScope');
      if (s.works) {
        check(o.action!=='techNode','eraTechLocked');
        check(worksSeat(w,seat) && w.cities.some(c=>worksCity(s,w,seat,ctx.states,c.id)),'outOfScope');
        check(o.weekIndex===ctx.weekIndex && ctx.weekIndex%4===0,'orderNotEffective');
      }
      if (o.action==='techNode') configure(s,ctx,factionId,a);
      else study(s,ctx,factionId,a);
      emit(events,o.action==='study' ? 'studyOrdered' : 'techConfigured',{factionId,nodeId:a.nodeId});
      break;
    }
  }
  return 0;
}
// Separate from both the M4 production plan and the kernel's gross service
// charge. Each supplement has one stock posting, book posting and net delta.
function settleTalents(s:EconomyState,ctx:Context,local:Talents,events:Notice[]) {
  let gold=0,food=0;
  function credit(cityId:string,amount:number,grain:number) {
    const c=editCity(ctx.world,cityId);
    c.gold=integer(c.gold+amount);c.grain=integer(c.grain+grain);
    post(s,cityKey(cityId),'gold',amount);post(s,cityKey(cityId),'grain',grain);
    gold=integer(gold+amount);food=integer(food+grain);
    return c;
  }
  if (ctx.phase==='W5') for (const e of ctx.events) {
    if (e.ledger!=='material' || e.kind!=='trained') continue;
    const {unitId,paid}=e.data as {unitId:string;paid:number};
    const refund=local.refund(unitId,paid);
    if (!refund) continue;
    const cityId=get(ctx.world.units.find(u=>u.id===unitId),'unbalancedLedger').cityId;
    credit(cityId,refund,0);
    emit(events,'trainingRebate',{cityId,unitId,refund});
  }
  if (ctx.phase==='C2') for (const {id:cityId} of ctx.world.cities) {
    const bonus=local.harvest(cityId);
    if (!bonus.gold && !bonus.grain && !bonus.security && !bonus.morale) continue;
    const c=credit(cityId,bonus.gold,bonus.grain);
    c.citySecurity=Math.min(100,c.citySecurity+bonus.security);
    c.cityMorale=Math.min(100,c.cityMorale+bonus.morale);
    emit(events,'localHarvest',{cityId,gold:bonus.gold,grain:bonus.grain,citySecurity:c.citySecurity,cityMorale:c.cityMorale});
  }
  return {gold,food};
}
function heartbeat(s:EconomyState,ctx:Context,month:number,events:Notice[],delta:NonNullable<Result<EconomyState>['delta']>) {
  const {phase,world:w,weekIndex}=ctx;
  if (s.lastTick[phase]===weekIndex) return 0;
  let people=0;
  observe(s,ctx);
  const local=s.works && (phase==='W5' || phase==='C2') ? talents(ctx) : undefined;
  if (local) Object.assign(delta,settleTalents(s,ctx,local,events));
  if (s.works && s.navy && ['W0','W1','W2','W5','C1'].includes(phase))
    tickNavy(s,ctx,posting(s,w),events,delta);
  switch (phase) {
    case 'M0':
      for (const m of s.markets) {
        m.index=m.next;
        m.supply=0;
        m.demand=0;
      }
      s.vouchers=[];
      s.losses=[];
      s.loans=s.loans.filter(l=>l.recordUntil>month || l.principalGold || l.accruedGold);
      break;
    case 'M4': {
      orderedTech(s);
      if (s.zones.length && s.markets[0]!.marketId==='global') {
        check(s.zones.length===w.cities.length,'ambiguousZone');
        const index=s.markets[0]!.index;
        s.markets=[...new Set(s.zones.map(z=>z.theaterId))].sort(compare).map(id=>market(id,index));
      }
      break;
    }
    case 'W0': {
      s.grants=grants(w);
      for (const e of ctx.events) if (e.ledger==='authority' && e.kind==='governed') {
        const {cityId,efficiency}=e.data as {cityId:string;efficiency:number};
        const plan=get(s.policies.find(p=>p.cityId===cityId),'unknownCity');
        plan.efficiency=integer(efficiency,'INVALID_FACTOR',250,1000);
      }
      for (const q of s.charges) if (q.status==='reserved' && q.walletId===cityKey(q.cityId) &&
        !s.grants.some(g=>g.cityId===q.cityId && g.seatId===q.seatId)) {
        q.status='cancelled';
        emit(events,'paymentReleased',{chargeId:q.chargeId,amount:q.amount});
      }
      break;
    }
    case 'W5':
      advanceTech(s,ctx,events,local);
      if (s.works) settleEquipment(s.works,w,events);
      break;
    case 'C1':
      for (const e of ctx.events) if (e.kind==='controlSettled' && e.ledger==='authority') {
        const {cityId,legalOwnerId}=e.data as {cityId:string;legalOwnerId:string};
        const c=city(w,cityId);
        check(c.ownerId===legalOwnerId,'unknownRegion');
        const facility=c.trainingSite;
        emit(events,'siteInherited',{cityId,legalOwnerId,stockRefs:[cityKey(cityId)],facilityStates:facility ?
          [{region:facility.region,damaged:facility.damaged,level:facility.level}] : []});
      }
      break;
    case 'C2':
      settleLoans(s,month,events);
      for (const c of s.claims) if (c.ruling && c.ruling.monthIndex<month && c.paid<c.ruling.total) {
        recover(s,w,c,c.ruling.total-c.paid,events,canonical(['fine',month,c.caseId,c.assetId]));
      }
      quoteMarkets(s,ctx,month,events);
      people=closeResidents(s,ctx,events);
      closeBooks(s,ctx,month,events);
      break;
    case 'C4': rulings(s,ctx,month); break;
  }
  s.lastTick[phase]=weekIndex;
  return people;
}
function apply(state:EconomyState,ctx:Context,order:Action|null):Result<EconomyState> {
  const events:Notice[]=[], month=Math.floor(ctx.weekIndex/4);
  const delta:NonNullable<Result<EconomyState>['delta']>={gold:0,people:0};
  try {
    if (order) {
      const key=canonical([order.seatId,order.intentId]),payload=canonical(order);
      const previous=state.receipts.find(r=>r.key===key);
      check(!previous || previous.payload===payload,'ID_CONFLICT');
      if (previous) return {state,events};
      check(state.lastTick[ctx.phase]!==ctx.weekIndex,'phaseClosed');
      delta.gold=act(state,ctx,order,events,month);
      state.receipts.push({key,payload});
    } else delta.people=heartbeat(state,ctx,month,events,delta);
    return {state,events,delta};
  } catch (err) {
    if (!(err instanceof Rejection)) throw err;
    return {state,events:[],reject:err.message};
  }
}
export const economy:Domain<EconomyState>={
  id:'economy',specs,phases:['M0','M4','W0','W1','W2','W5','C1','C2','C4'],init,apply,
  totals:s=>({gold:sum(s.accounts.map(a=>a.gold)),food:sum(s.accounts.map(a=>a.grain)),people:sum(s.pendingResidents.map(l=>l.persons))}),
  view(s,seat,w,inputs) {
    const own=privateKey(seat.id);
    const visible=(id:string)=>id===own || (id.startsWith('city:') && allowed(w,seat,id.slice(5)));
    return {
      privateGold:stock(s,w,own).gold,privateGrain:stock(s,w,own).grain,availableGold:available(s,w,own),
      policies:s.policies.filter(p=>allowed(w,seat,p.cityId) && s.grants.some(g=>g.cityId===p.cityId && g.seatId===seat.id))
        .map(p=>({cityId:p.cityId,policy:p.policy,defensePermille:defensePermille(p,inputs?.policy)})),
      markets:s.markets.map(({marketId,index,next})=>({marketId,index,next})),
      charges:s.charges.filter(q=>visible(q.walletId)),loans:s.loans.filter(l=>visible(l.walletId)),
      claims:s.claims.filter(c=>c.seatId===seat.id).map(({caseId,assetId,illicit,paid,ruling})=>
        ({caseId,assetId,illicit,paid,due:(ruling?.total ?? rate(illicit,500))-paid})),
      ...researchView(s,seat,w,inputs),
    };
  },
};


