import type {Action,Frame,Notice} from '../../protocol/domain.ts';
import {canonical} from '../core/canonical.ts';
import {relocateVeterans} from '../rules/registry.ts';
import type {PoliticsState} from '../rules/politics.ts';

// Only receipts produced by earlier leaves of this isolated batch are eligible.
export function rewardPayment(receipts:readonly (Notice & {source?:string})[]|undefined,seatId:string,cityId:string,chargeId:string){
  for(const e of receipts??[]){
    if(e.source!=='economy'||e.ledger!=='material'||e.kind!=='paymentPosted')continue;
    const q=e.data as Record<string,unknown>;
    if(q.seatId===seatId&&q.cityId===cityId&&q.chargeId===chargeId&&q.purpose==='reward'&&q.status==='paid'&&
      q.paid===q.amount&&typeof q.paid==='number'&&Number.isSafeInteger(q.paid)&&q.paid>0&&typeof q.paymentId==='string')
      return {paymentId:q.paymentId};
  }
}

function receipt(events:readonly Notice[],ledger:Notice['ledger'],kind:string){
  const rows=events.filter(e=>e.kind===kind);
  if(rows.length!==1||rows[0]!.ledger!==ledger)throw Error('INVALID_DOMAIN_RECEIPT');
  return rows[0]!.data as Record<string,unknown>;
}

// The domain authorizes an action and quotes its fees. The host posts shared
// costs and linked transfers only on the transaction draft, never on rejection.
export function postLinkedReceipts(world:Frame,states:Record<string,unknown>,order:Action,events:readonly Notice[],writable:(id:string)=>unknown){
  const {domain,action,seatId,intentId,args}=order;
  if(domain==='intel'&&action==='inquire'){
    const fee=receipt(events,'information','inquiryAccepted');
    const cityId=String(args.cityId),letters=args.method==='open'?Number(args.letters):0,quota=args.method==='covert'?1:0;
    if(fee.inquiryId!==intentId||fee.applicantId!==seatId||fee.method!==args.method||fee.cityWorkOrder!==letters||
      fee.factionQuota!==quota||!Number.isSafeInteger(letters)||letters<0||letters>3)throw Error('INVALID_DOMAIN_RECEIPT');
    if(letters){
      if(!(world.letters[cityId]!>=letters))return 'insufficientBudget';
      world.letters[cityId]=world.letters[cityId]!-letters;
    }
    // With no shared faction pool, intel tracks its own seasonal allowance.
    if(quota&&states.politics){
      const faction=world.seats.find(a=>a.id===seatId)?.factionId;
      const pool=(writable('politics') as PoliticsState).pools.find(p=>p.factionId===faction);
      if(!pool||pool.factionQuota<quota)return 'insufficientBudget';
      pool.factionQuota-=quota;
    }
  }
  if(domain==='economy'&&action==='migrate'){
    const flow=receipt(events,'material','personsMoved'),flowId=canonical([seatId,intentId]);
    const from=String(args.cityId),to=String(args.toCityId),left=world.cities.find(c=>c.id===from)?.populationPersons;
    if(flow.flowId!==flowId||flow.fromCityId!==from||flow.toCityId!==to||flow.persons!==args.persons||left===undefined)
      throw Error('INVALID_DOMAIN_RECEIPT');
    if(states.registry)states.registry=relocateVeterans(states.registry,from,to,left,flowId);
  }
}
