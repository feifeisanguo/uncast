import type { TreatyEffect } from '../../protocol/effects.ts';
import type { Fact, Genesis, Intent, Phase, Seat } from '../../protocol/model.ts';
import { canonical, compare } from '../core/canonical.ts';

type CourtEvent = {kind:string; ledger:'information'|'authority'|'relationship'; data:unknown};
type Truce = Extract<Intent, {kind:'truce'}>;
type Incident = Extract<Fact, {kind:'incident'}>;
type Grant = {releasePhase:'W5'|'C4'; releaseMonthIndex:number};
type Proof = {
  holderId:string; characterId:string|null; establishedWeekIndex:number; responsibilityId:string;
  grant:Grant|null; appliedMonthIndex:number|null; reviewed:boolean; publicFactId:string|null;
  publicMeritId?:string;
};
type Case = Incident & {proof:Proof|null};
type Agreement = {monthIndex:number; a:string; b:string};
type Path = {seasonIndex:number; offerId:string; seatId:string; characterId:string; cardId:string};
export type CourtState = {
  negotiation:{phase:'M1'|'M2'|'M3'; orders:Truce[]}|null;
  agreements:Agreement[];
  cases:Case[];
  scores:{factionId:string; credibility:number; published:number}[];
  merits:{characterId:string; politicalMerit:number}[];
  paths:Path[];
};

// Current protocol profile: one original incident per ambush, one verified inquiry,
// and three fixed zero-randomness cards. These are trial values, not generic rates.
const initialCredibility = 90, inquiryMerit = 8;
export const ambushPenalty = 25, monthlyCap = 50;
const cards = ['a','b','c'], defaultCard = 'c';
const monthOf = (week:number) => Math.floor(week / 4);
const orderBySeat = (a:Intent,b:Intent) => compare(a.seatId,b.seatId) || a.sequence-b.sequence || compare(a.intentId,b.intentId);
export const tier = (score:number) => score >= 80 ? '卓著' : score >= 60 ? '可盟' : score >= 40 ? '观望' : score >= 20 ? '难信' : '共伐之';

export function initCourt(g:Genesis):CourtState {
  const factions = new Set([...g.seats.map(s=>s.factionId), ...g.cities.map(c=>c.ownerId), ...g.units.map(u=>u.ownerId)]);
  const scores = [...factions].sort(compare).map(factionId=>({factionId, credibility:initialCredibility, published:initialCredibility}));
  return {negotiation:null, agreements:[], cases:[], scores, merits:[], paths:[]};
}

export function atPeace(state:CourtState,a:string,b:string,weekIndex:number):boolean {
  return state.agreements.some(t=>t.monthIndex===monthOf(weekIndex) && ((t.a===a && t.b===b) || (t.a===b && t.b===a)));
}

// DIP-001/002: each stage can only narrow the exact orders from its predecessor.
function negotiate(state:CourtState,phase:'M1'|'M2'|'M3'|'M4',week:number,g:Genesis,intents:readonly Intent[],events:CourtEvent[]) {
  if (week%4!==0) return;
  const rulers = new Map(g.seats.filter(s=>s.role==='ruler').map(s=>[s.id,s.factionId]));
  const current = new Map<string,Truce>();
  for (const i of intents) {
    const from = rulers.get(i.seatId);
    if (i.kind==='truce' && from && i.weekIndex===week && from!==i.targetFactionId) current.set(canonical(i),{...i});
  }
  const prior = state.negotiation;
  if (prior?.phase===phase && prior.orders[0]?.weekIndex===week) return;
  const preceding = {M1:null,M2:'M1',M3:'M2',M4:'M3'}[phase];
  const orders = phase==='M1' ? [...current.values()].sort(orderBySeat) :
    prior && prior.phase===preceding ? prior.orders.filter(i=>current.has(canonical(i))) : [];
  state.negotiation = phase!=='M4' && orders.length ? {phase,orders} : null;
  if (phase==='M1') {
    for (const i of orders) events.push({kind:'treatyDrafted',ledger:'relationship',data:{orderId:i.intentId,
      partyIds:[rulers.get(i.seatId)!,i.targetFactionId].sort(compare),monthIndex:monthOf(week)}});
  }
  if (phase!=='M4') return;
  const agreements = [...state.agreements];
  for (const i of orders) {
    const from = rulers.get(i.seatId)!, to = i.targetFactionId;
    if (!orders.some(j=>rulers.get(j.seatId)===to && j.targetFactionId===from)) {
      events.push({kind:'agreementUnmatched',ledger:'relationship',data:{orderId:i.intentId,seatId:i.seatId}});
      continue;
    }
    if (compare(from,to)>0 || agreements.some(t=>t.monthIndex===monthOf(week) && t.a===from && t.b===to)) continue;
    const pair = {monthIndex:monthOf(week),a:from,b:to};
    agreements.push(pair);
    events.push({kind:'agreementMatched',ledger:'relationship',data:{...pair,validWeeks:[week,week+1,week+2,week+3]}});
  }
  state.agreements = agreements;
}

export function canInvestigate(state:CourtState,seat:Seat,incidentId:string,weekIndex:number):boolean {
  if (seat.role!=='ruler' && seat.role!=='minister') return false;
  const file = state.cases.find(c=>c.incidentId===incidentId);
  return !!file && file.victimId===seat.factionId && !file.proof && weekIndex>=file.weekIndex && weekIndex-file.weekIndex<24;
}

// INF-005/006/009: W0 has already charged the approved receipts. They cannot
// target an incident first opened during this W5.
function freezeEvidence(state:CourtState,week:number,g:Genesis,intents:readonly Intent[],facts:readonly Fact[],events:CourtEvent[]) {
  const cases = new Map(state.cases.map(c=>[c.incidentId,c]));
  const seats = new Map(g.seats.map(s=>[s.id,s]));
  for (const i of intents.filter(i=>i.kind==='investigate').sort(orderBySeat)) {
    const seat = seats.get(i.seatId), file = cases.get(i.incidentId);
    if (!seat || !file || file.proof || i.weekIndex!==week || !canInvestigate(state,seat,i.incidentId,week)) continue;
    const {incidentId,actorId} = file;
    const responsibilityId = canonical([actorId,incidentId]);
    const grant:Grant|null = file.release==='W5' ? {releasePhase:'W5',releaseMonthIndex:monthOf(week)} : null;
    const proof:Proof = {holderId:seat.id,characterId:seat.characterId??null,establishedWeekIndex:week,responsibilityId,
      grant,appliedMonthIndex:null,reviewed:false,publicFactId:null};
    cases.set(incidentId,{...file,proof});
    events.push({kind:'evidenceFrozen',ledger:'information',data:{incidentId,holderId:seat.id,actorId,establishedWeekIndex:week}},
      {kind:'responsibilityEstablished',ledger:'information',data:{responsibilityId,liableFactionId:actorId,
        occurredWeekIndex:file.weekIndex,establishedWeekIndex:week,establishedPhase:'W5',proofRef:incidentId,publicationEligible:!!grant}});
  }
  const incidents = facts.filter(f=>f.kind==='incident').sort((a,b)=>compare(a.incidentId,b.incidentId));
  for (const f of incidents) {
    if (f.weekIndex!==week) continue;
    const old = cases.get(f.incidentId);
    if (old) {
      const {proof,...original} = old;
      if (canonical(original)!==canonical(f)) throw Error('INCIDENT_CONFLICT');
      continue;
    }
    cases.set(f.incidentId,{...f,proof:null});
    events.push({kind:'incidentOpened',ledger:'information',data:{incidentId:f.incidentId,occurredWeekIndex:week}},
      {kind:'lossObserved',ledger:'information',data:{loss:f.loss}});
  }
  state.cases = [...cases.values()];
}

// DIP-007. `published` is the preceding C4 balance. Treaty assessments and
// ambush evidence draw from one monthly allowance; neither can spend it twice.
function debitFor(score:CourtState['scores'][number],assessed:number){
  const available=monthlyCap-(score.published-score.credibility);
  return Math.min(score.credibility,Math.max(0,available),assessed);
}

export function applyTreatyDebits(previous:CourtState,consumed:readonly string[],effects:readonly TreatyEffect[]){
  const seen=new Set(consumed);
  const events:{kind:'treatyDebit';ledger:'information';data:{factionId:string;amount:number;responsibilityId:string}}[]=[];
  const scores=previous.scores.map(score=>({...score}));
  const claims=new Map<string,TreatyEffect>();
  for(const effect of effects){
    const {businessKey,owner,cost}=effect;
    const prior=claims.get(businessKey);
    if(prior&&prior.owner.factionId!==owner.factionId)throw Error('CONFLICTING_LIABILITY');
    // Replacing a quote preserves the producer's occurrence-week and ID order.
    if(!prior||cost.assessed>prior.cost.assessed)claims.set(businessKey,effect);
  }
  for(const [responsibilityId,claim] of claims){
    const {factionId}=claim.owner;
    const accounts=scores.filter(x=>x.factionId===factionId);
    if(accounts.length!==1)throw Error('INVALID_TREATY_PENALTY');
    // Court evidence, including private or deferred proof, has its own writer.
    if(seen.has(responsibilityId)||previous.cases.some(c=>c.proof?.responsibilityId===responsibilityId))continue;
    const score=accounts[0]!;
    const amount=debitFor(score,claim.cost.assessed);
    score.credibility-=amount;
    seen.add(responsibilityId);
    events.push({kind:'treatyDebit',ledger:'information',data:{factionId,amount,responsibilityId}});
  }
  return {state:{...previous,scores},consumed:[...seen],events};
}

// DIP-007: consume all eligible keys, including the portion above the cap.
function closeCredibility(state:CourtState,monthIndex:number,events:CourtEvent[],treatyDebitFactions?:ReadonlySet<string>) {
  const totals = new Map<string,number>();
  const due = state.cases.filter((c):c is Case & {proof:Proof}=>{
    const grant = c.proof?.grant;
    return !!grant && c.proof?.appliedMonthIndex===null && grant.releaseMonthIndex+(grant.releasePhase==='C4'?1:0)===monthIndex;
  }).sort((a,b)=>a.weekIndex-b.weekIndex || compare(a.proof.responsibilityId,b.proof.responsibilityId));
  for (const c of due) {
    totals.set(c.actorId,(totals.get(c.actorId)??0)+ambushPenalty);
    events.push({kind:'responsibilityApplied',ledger:'information',data:{responsibilityId:c.proof.responsibilityId,
      liableFactionId:c.actorId,assessed:ambushPenalty}});
  }
  const applied = new Set(due.map(c=>c.incidentId));
  state.cases = state.cases.map(c=>c.proof && applied.has(c.incidentId) ? {...c,proof:{...c.proof,appliedMonthIndex:monthIndex}} : c);
  state.scores = state.scores.map(score=>{
    const total = totals.get(score.factionId)??0;
    // Treaty receipts have already posted. Their faction set also covers a
    // positive assessment against an empty account, invisible in the balance.
    if (!total && score.published===score.credibility && !treatyDebitFactions?.has(score.factionId)) return score;
    const next = score.credibility-debitFor(score,total), deduction = score.published-next;
    events.push({kind:'credibilityClosed',ledger:'information',data:{monthIndex,factionId:score.factionId,deduction,next,tier:tier(next)}});
    return {...score,credibility:next};
  });
}

function publicFacts(c:Case) {
  return {liableFactionId:c.actorId,actionType:'ambush',assessed:ambushPenalty};
}

// This profile has one verified award per inquiry. Only the public conclusion
// can release it; neither the source nor the holder's running total is public.
function publicMerit(proof:Proof) {
  const {publicMeritId,characterId}=proof;
  if (!proof.grant || !proof.publicFactId || !publicMeritId || !characterId) return;
  return {publicFactId:publicMeritId,characterId,meritKind:'spyDetected',delta:inquiryMerit};
}

// INF-010 / ROLE-007: review, credit, then number only the authorized notices.
function review(state:CourtState,monthIndex:number,events:CourtEvent[]) {
  const merits = new Map(state.merits.map(m=>[m.characterId,m.politicalMerit]));
  const fresh: (Case & {proof:Proof})[] = [];
  state.cases = state.cases.map(c=>{
    if (!c.proof || c.proof.reviewed) return c;
    const proof = {...c.proof,reviewed:true};
    if (c.release==='C4' && !proof.grant) {
      proof.grant = {releasePhase:'C4',releaseMonthIndex:monthIndex};
      events.push({kind:'responsibilityDeferred',ledger:'information',data:{responsibilityId:proof.responsibilityId,
        liableFactionId:c.actorId,...proof.grant}});
    }
    const file = {...c,proof};
    fresh.push(file);
    return file;
  });
  for (const c of fresh) {
    const {characterId} = c.proof;
    if (!characterId) continue;
    const politicalMerit = (merits.get(characterId)??0)+inquiryMerit;
    merits.set(characterId,politicalMerit);
    events.push({kind:'meritPosted',ledger:'authority',data:{sourceEventId:c.incidentId,characterId,
      meritKind:'spyDetected',delta:inquiryMerit,politicalMerit}});
  }
  state.merits = [...merits].sort(([a],[b])=>compare(a,b)).map(([characterId,politicalMerit])=>({characterId,politicalMerit}));
  let count = state.cases.filter(c=>c.proof?.publicFactId).length;
  // For otherwise identical ambush notices, number this batch's bases first.
  // The remaining aliases will be cited at the next close.
  const notices = fresh.filter(c=>c.proof.grant).sort((a,b)=>compare(a.actorId,b.actorId) ||
    Number(b.proof.appliedMonthIndex===monthIndex)-Number(a.proof.appliedMonthIndex===monthIndex));
  for (const c of notices) {
    const publicFactId = `court.${++count}`;
    c.proof.publicFactId = publicFactId;
    events.push({kind:'casePublished',ledger:'information',data:{publicFactId,publicFacts:publicFacts(c)}});
  }
  // Number the public awards independently of the case order, including when
  // private credits were interleaved. The proof retains the audit mapping.
  let awardCount = state.cases.filter(c=>c.proof?.publicMeritId).length;
  const awards = notices.filter(c=>c.proof.characterId).sort((a,b)=>compare(a.proof.characterId!,b.proof.characterId!));
  for (const {proof} of awards) {
    proof.publicMeritId = `merit.${++awardCount}`;
    events.push({kind:'meritPublished',ledger:'authority',data:publicMerit(proof)!});
  }
  // Repeat only prior C4 bases, in public order rather than incident order.
  const bases = state.cases.flatMap(c=>{
    const proof = c.proof;
    if (proof?.appliedMonthIndex!==monthIndex) return [];
    if (!proof.grant || !proof.publicFactId) throw Error('MISSING_PUBLIC_BASIS');
    return proof.grant.releasePhase==='C4' ? [{publicFactId:proof.publicFactId,publicFacts:publicFacts(c)}] : [];
  });
  for (const data of bases.sort((a,b)=>compare(a.publicFactId,b.publicFactId))) {
    events.push({kind:'credibilityBasis',ledger:'information',data});
  }
  state.scores = state.scores.map(s=>({...s,published:s.credibility}));
}

// LIFE-002/003: one C5 invocation is the closed window, not an arrival callback.
function choosePaths(state:CourtState,week:number,g:Genesis,intents:readonly Intent[],events:CourtEvent[]) {
  const seasonIndex = Math.floor(week/12);
  const choices = intents.filter(i=>i.kind==='choose').filter(i=>monthOf(i.weekIndex)===monthOf(week)).sort(orderBySeat);
  const paths:Path[] = [];
  for (const seat of [...g.seats].sort((a,b)=>compare(a.id,b.id))) {
    const {characterId,id:seatId} = seat;
    if (!characterId || state.paths.some(p=>p.seasonIndex===seasonIndex && p.characterId===characterId)) continue;
    const offerId = `path.${seasonIndex}.${characterId}`;
    events.push({kind:'pathsOffered',ledger:'relationship',data:{offerId,seatId,characterId,cardIds:[...cards]}});
    const choice = choices.find(i=>i.seatId===seatId && cards.includes(i.cardId));
    paths.push({seasonIndex,offerId,seatId,characterId,cardId:choice?.cardId??defaultCard});
  }
  for (const path of paths) events.push({kind:'pathChosen',ledger:'relationship',data:{...path}});
  state.paths = [...state.paths,...paths];
}

export function courtStep(previous:CourtState,phase:Phase,weekIndex:number,genesis:Genesis,
  intents:readonly Intent[],facts:readonly Fact[],treatyDebitFactions?:ReadonlySet<string>):{state:CourtState;events:CourtEvent[]} {
  const state = {...previous}, events:CourtEvent[] = [];
  switch (phase) {
    case 'M1': case 'M2': case 'M3': case 'M4': negotiate(state,phase,weekIndex,genesis,intents,events); break;
    case 'W5': freezeEvidence(state,weekIndex,genesis,intents,facts,events); break;
    case 'C3': closeCredibility(state,monthOf(weekIndex),events,treatyDebitFactions); break;
    case 'C4': review(state,monthOf(weekIndex),events); break;
    case 'C5': if (weekIndex%12===11) choosePaths(state,weekIndex,genesis,intents,events); break;
  }
  return {state,events};
}

// VIEW-001: no raw incidents, proof references, pending grants or foreign paths.
export function courtView(state:CourtState,seat:Seat) {
  const losses = state.cases.map(c=>({loss:c.loss})).sort((a,b)=>a.loss-b.loss);
  const evidence = state.cases.flatMap(c=>c.proof?.holderId===seat.id && c.victimId===seat.factionId &&
    c.proof.characterId===(seat.characterId??null) ?
    [{incidentId:c.incidentId,actorId:c.actorId,establishedWeekIndex:c.proof.establishedWeekIndex}] : []);
  const notices = state.cases.flatMap(c=>c.proof?.publicFactId ?
    [{publicFactId:c.proof.publicFactId,...publicFacts(c)}] : []).sort((a,b)=>compare(a.publicFactId,b.publicFactId));
  const credibility = state.scores.map(s=>({factionId:s.factionId,credibility:s.published,tier:tier(s.published)}));
  const agreements = state.agreements.filter(t=>t.a===seat.factionId || t.b===seat.factionId).map(t=>({...t}));
  const paths = state.paths.filter(p=>p.seatId===seat.id && p.characterId===seat.characterId).map(p=>({...p}));
  const merits = state.merits.filter(m=>m.characterId===seat.characterId).map(m=>({...m}));
  const publicMerits = state.cases.flatMap(c=>c.proof ? publicMerit(c.proof)??[] : [])
    .sort((a,b)=>compare(a.publicFactId,b.publicFactId));
  return {losses,evidence,notices,credibility,agreements,paths,merits,publicMerits};
}
