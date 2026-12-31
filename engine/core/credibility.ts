import type {Notice,Scalar} from '../../protocol/domain.ts';
import {ambushPenalty,monthlyCap,tier,type CourtState} from '../rules/court.ts';
import {treatyPublicFacts,type TreatyState} from '../rules/treaties.ts';

type PublicRow={kind:string;data:Record<string,Scalar>};
type Fields=Record<string,unknown>;
type Grant={releaseMonthIndex:number;releasePhase:'W5'|'C4'};
function check(ok:unknown):asserts ok {
  if(!ok)throw Error('MISSING_PUBLIC_BASIS');
}
function fields(value:unknown):Fields {
  check(value!==null&&typeof value==='object'&&!Array.isArray(value));
  return value as Fields;
}

// C6: consume each receipt and each public alias exactly once. A C4 grant for
// next month cannot stand in for an older assessment against the same faction.
export function credibilityRows(month:number,events:readonly Notice[],court:CourtState|undefined,
  treaties:TreatyState|undefined,opening:CourtState|undefined):PublicRow[]{
  const rows:PublicRow[]=[], receipts=new Map<string,Fields>();
  for(const e of events){
    if(e.ledger!=='information')continue;
    const {kind}=e;
    const publication=kind==='casePublished'||kind==='credibilityBasis';
    if(!publication&&kind!=='responsibilityApplied'&&kind!=='treatyPenalty'&&kind!=='treatyDebit'&&kind!=='credibilityClosed')continue;
    const d=fields(e.data);
    // The intel domain also publishes audits; those are not credibility facts.
    if(kind==='casePublished'&&'source' in e&&e.source==='intel')continue;
    const id=publication?d.publicFactId:kind==='credibilityClosed'?d.factionId:d.responsibilityId;
    check(typeof id==='string'&&id.length>0);
    const source=kind==='treatyPenalty'||(publication&&id.startsWith('diplomacy.'))?'treaties':'core';
    check('source' in e&&e.source===source&&'phase' in e&&e.phase===(publication?'C4':'C3'));
    const key=kind+':'+id;
    check(!receipts.has(key));receipts.set(key,d);
  }
  function take(kind:string,id:string){
    const key=kind+':'+id,d=receipts.get(key);
    check(d);receipts.delete(key);return d;
  }
  const totals=new Map<string,number>();
  const treatyDebits=new Map<string,{assessed:number;paid:number}>();
  function basis(grant:Grant,id:string|null,liableFactionId:string,actionType:string,assessed:number,foreign:boolean){
    const fresh=grant.releaseMonthIndex===month;
    const due=grant.releaseMonthIndex+Number(grant.releasePhase==='C4')===month&&assessed>0;
    if(fresh||due){
      check(id&&(foreign?/^diplomacy\.[1-9]\d*$/:/^court\.[1-9]\d*$/).test(id));
      const kind=fresh?'casePublished':'credibilityBasis',facts=fields(take(kind,id).publicFacts);
      check(facts.liableFactionId===liableFactionId&&facts.actionType===actionType&&facts.assessed===assessed&&
        (!foreign||facts.publicFactId===id));
      rows.push({kind,data:{publicFactId:id,liableFactionId,actionType,assessed}});
    }
    if(due)totals.set(liableFactionId,(totals.get(liableFactionId)??0)+assessed);
    return due;
  }
  for(const {proof,actorId} of court?.cases??[]){
    if(!proof?.grant)continue;
    const due=basis(proof.grant,proof.publicFactId,actorId,'ambush',ambushPenalty,false);
    check(due===(proof.appliedMonthIndex===month));
    if(due){
      const applied=take('responsibilityApplied',proof.responsibilityId);
      check(applied.liableFactionId===actorId&&applied.assessed===ambushPenalty);
    }
  }
  for(const r of treaties?.cases??[]){
    if(!r.grant)continue;
    const {actionType}=treatyPublicFacts(r);
    if(!basis(r.grant,r.noticeId,r.actor,actionType,r.assessed,true))continue;
    const quote=take('treatyPenalty',r.responsibilityId),debit=take('treatyDebit',r.responsibilityId);
    check(r.applied&&quote.factionId===r.actor&&quote.amount===r.assessed&&debit.factionId===r.actor&&
      typeof debit.amount==='number'&&Number.isSafeInteger(debit.amount)&&debit.amount>=0&&debit.amount<=r.assessed);
    const prior=treatyDebits.get(r.actor)??{assessed:0,paid:0};
    treatyDebits.set(r.actor,{assessed:prior.assessed+r.assessed,paid:prior.paid+debit.amount});
  }
  // Verify the published difference against the last W6, not just against C4's
  // already updated copy. This is a read-only check, never a second posting.
  const previous=new Map(opening?.scores.map(s=>[s.factionId,s.published]));
  for(const {factionId,credibility:next,published} of court?.scores??[]){
    const total=totals.get(factionId),start=previous.get(factionId);
    check(next===published);
    if(total===undefined){check(!opening||start===next);continue;}
    totals.delete(factionId);
    const close=take('credibilityClosed',factionId),deduction=close.deduction;
    check(close.monthIndex===month&&close.next===next&&close.tier===tier(next)&&
      typeof deduction==='number'&&Number.isSafeInteger(deduction)&&deduction>=0&&
      (!opening||start===next+deduction)&&deduction===Math.min(next+deduction,monthlyCap,total));
    const treaty=treatyDebits.get(factionId);
    if(treaty)check(treaty.paid===Math.min(treaty.assessed,deduction));
    rows.push({kind:'credibilityClosed',data:{factionId,deduction,next,tier:tier(next)}});
  }
  check(!totals.size&&!receipts.size);
  return rows;
}
