import type {Action,Frame,Notice} from '../../protocol/domain.ts';
import type {OrderEffect} from '../../protocol/effects.ts';
import type {Phase} from '../../protocol/model.ts';
import {proposeLinkedEffect,proposeTreatyEffects} from './proposals.ts';
import {applyTreatyDebits,type CourtState} from '../rules/court.ts';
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

type States=Record<string,unknown>;
type Writable=(id:string)=>unknown;
type Rejection='insufficientBudget';

// Missing/empty accounts are business rejections. Corruption of an existing
// balance or of the detached copy must abort the transaction instead.
function spend(balance:number|undefined,amount:number,write:(next:number)=>void):Rejection|undefined {
  if(balance===undefined)return 'insufficientBudget';
  if(!Number.isSafeInteger(balance)||balance<0)throw Error('INVALID_LINKED_BALANCE');
  if(balance<amount)return 'insufficientBudget';
  write(balance-amount);
}
function factionPool(state:unknown,factionId:string){
  const rows=(state as PoliticsState).pools.filter(p=>p.factionId===factionId);
  if(rows.length>1)throw Error('DUPLICATE_FACTION_POOL');
  return rows[0];
}

// Private by design: no domain can submit its own unverified write set.
function post(effect:OrderEffect,world:Frame,states:States,writable:Writable):Rejection|undefined {
  switch(effect.kind){
    case 'spendCityWorkOrder':{
      const {cityId}=effect.owner;
      return spend(world.letters[cityId],effect.cost.cityWorkOrder,next=>{world.letters[cityId]=next;});
    }
    case 'spendFactionQuota':{
      const {account,factionId}=effect.owner;
      if(!states[account])return; // Standalone intel owns its own allowance.
      const balance=factionPool(states[account],factionId)?.factionQuota;
      return spend(balance,effect.cost.factionQuota,next=>{
        const pool=factionPool(writable(account),factionId);
        if(!pool||pool.factionQuota!==balance)throw Error('INVALID_LINKED_DRAFT');
        pool.factionQuota=next;
      });
    }
    case 'relocateVeterans':{
      const {account,fromCityId,toCityId}=effect.owner,registry=states[account];
      if(!registry)return;
      const next=relocateVeterans(registry,fromCityId,toCityId,effect.remainingPersons,effect.source.flowId);
      if(next!==registry)states[account]=next;
      return;
    }
    default:effect satisfies never;throw Error('UNKNOWN_LINKED_EFFECT');
  }
}

// consumed belongs to one isolated attempt, just like states and writable.
export function postLinkedReceipts(world:Frame,states:States,order:Action,events:readonly Notice[],writable:Writable,
  consumed?:Set<string>):Rejection|undefined {
  const effect=proposeLinkedEffect(world,order,events);
  if(!effect)return;
  if(consumed?.has(effect.businessKey))throw Error('DUPLICATE_LINKED_EFFECT');
  const reason=post(effect,world,states,writable);
  if(!reason)consumed?.add(effect.businessKey);
  return reason;
}

// Automatic C3 effects use the world's historical responsibility keys, not
// the per-order attempt set. Validate the whole window before proposing writes.
export function settleTreatyReceipts(previous:CourtState,consumed:readonly string[],
  signals:readonly (Notice & {source:string})[],phase:Phase,weekIndex:number){
  const effects=proposeTreatyEffects(signals,phase,weekIndex);
  return applyTreatyDebits(previous,consumed,effects);
}
