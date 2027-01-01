import type {Intent,Unit} from '../../protocol/model.ts';
import type {CompiledRuleset,Digest} from '../../protocol/plugin.ts';
import type {Action} from '../../protocol/domain.ts';
import {canonical,compare} from './canonical.ts';
import {emit,invariant,plugin,fieldMembers,type AcceptedAttack,type Candidate,type Snapshot,type Assault} from './transaction.ts';
import {runModules,type Window} from './modules.ts';
import {permitted} from './front.ts';
import {domainFrame} from './slices.ts';
import {domainInputs} from './queries.ts';
import {fieldOrder,fieldOrders,type AttackSlot} from '../ai/field-orders.ts';
import {borderOf} from '../domain/border.ts';
import {atPeace} from '../rules/court.ts';
import {siegeRound} from '../rules/conquest.ts';
import {sideWave,tactics,wavePlan,withdraw} from '../rules/tactics.ts';
import {openRound,creditRound,finishEncounter,startEncounter} from '../rules/battle.ts';
import {settleArts} from '../rules/era-arts.ts';
import {components,panel} from '../rules/formation.ts';
import {creditBatches,formationDamage,zeroCarry} from '../rules/roster.ts';
import {pursueExit} from '../rules/pursuit.ts';
import {previewHunger} from '../rules/hunger.ts';
import {eraEquipment} from '../rules/economy.ts';
import {eraSide,eraStrength} from '../rules/era-combat.ts';

// Match the room's slot owner before testing controller: an idle human is
// not an invitation for a second, equally authorized AI to take over.
function aiWave(c:Candidate,w:Omit<Window,'phase'>,wave:1|2,active:AcceptedAttack[]):Action[]{
  const s=c.state,rule=c.tacticalAI;
  if(!rule)return [];
  const world=domainFrame(s,'tactics'),states=domainInputs('tactics',s.domains,w.states,[]);
  const state=s.domains.tactics as ReturnType<typeof tactics.init>;
  const slots=new Map<string,AttackSlot[]>();
  for(const lock of active)for(const unitId of [lock.attackerUnitId,lock.targetUnitId]){
    if(sideWave(lock,unitId)!==wave)continue;
    const unit=s.units.find(u=>u.id===unitId)!;
    const eligible=s.seats.filter(seat=>permitted(s,seat,unit,'attack'));
    const issuer=JSON.parse(lock.battleId)[0];
    const actor=eligible.find(seat=>seat.id===issuer)??eligible[0];
    if(actor?.controller!=='ai'||!unit.troopCount||!unit.morale)continue;
    // A forged order from another seat must neither consume nor suppress this slot.
    if(w.orders.some(i=>manualTactic(i)&&i.args.unitId===unitId&&eligible.some(a=>a.id===i.seatId)))continue;
    const targetUnitId=unitId===lock.attackerUnitId?lock.targetUnitId:lock.attackerUnitId;
    const seatId=actor.id,weekIndex=w.weekIndex,list=slots.get(seatId)??[];
    // Probe only the existing domain validator, never the wallet or the resolver.
    const check=(args:AttackSlot)=>tactics.apply(structuredClone(state),{phase:'W4',weekIndex,world,actor,states,
      lockedIds:w.lockedIds,orders:[],events:[],besiegedIds:[],hungryIds:[]},fieldOrder(seatId,weekIndex,wave,list.length,args)).reject;
    let slot:AttackSlot={unitId,targetUnitId,operation:'attack'};
    let reason=check(slot);
    if(reason==='OUT_OF_RANGE'){slot={...slot,advance:1};reason=check(slot);}
    if(!reason){list.push(slot);slots.set(seatId,list);}
  }
  return [...slots.keys()].sort(compare).flatMap(id=>{
    const points=s.remaining.find(r=>r.seatId===id)?.points??0;
    return fieldOrders(rule,points,slots.get(id)!).map((args,n)=>fieldOrder(id,w.weekIndex,wave,n,args));
  });
}

// CLOCK-001: one call to the shared arbiter per live wave, never one per battle.
// Templates and mode bind at W0. Manual receipts are issued only in their live W4 wave.
const manualTactic=(i:Intent):i is Action=>i.kind==='act'&&i.domain==='tactics'&&i.action==='order';
function bindWave(c:Candidate,digest:Digest,wave:1|2,active:AcceptedAttack[]){
  const s=c.state,weekIndex=s.weekIndex,orders:Action[]=[];
  const batches=new Map<string,Action[]>();
  for(const i of c.orders.filter(manualTactic)){
    const key=canonical([i.seatId,i.batchId??null,i.batchId?null:i.intentId]);
    const batch=batches.get(key)??[];batch.push(i);batches.set(key,batch);
  }
  for(const batch of batches.values()){
    const waves=batch.map(i=>{
      const lock=c.attacks.find(x=>x.attackerUnitId===i.args.unitId&&x.targetUnitId===i.args.targetUnitId||
        x.targetUnitId===i.args.unitId&&x.attackerUnitId===i.args.targetUnitId);
      return lock?sideWave(lock,String(i.args.unitId)):0;
    });
    const mixed=waves.some(n=>n!==waves[0]);
    if((mixed||!waves[0]?1:waves[0])!==wave)continue;
    const reason=mixed?'CROSS_WAVE_BATCH':!waves[0]?'BATTLE_NOT_LOCKED':batch.some(i=>!active.some(a=>
      a.attackerUnitId===i.args.unitId||a.targetUnitId===i.args.unitId))?'BATTLE_ENDED':null;
    if(reason){
      for(const i of batch)emit(c,'W4','authority','rejected',{id:i.intentId,seatId:i.seatId,reason});
    }else orders.push(...batch);
  }
  if(!active.length||!s.domains.tactics)return;
  const window={weekIndex,digest,orders,events:c.events,states:{attacks:active,sideWave:wave,catalog:c.gameplay?.tactics,rosters:s.rosters,rests:c.rests},
    lockedIds:active.flatMap(fieldMembers),besiegedIds:[],hungryIds:[]};
  const selected=aiWave(c,window,wave,active);
  if(selected.length){
    orders.push(...selected);
    c.orders=[...c.orders,...selected];
  }
  const signals=runModules(s,{...window,phase:'W4'},c.expected,'all',id=>id==='tactics');
  for(const e of signals)emit(c,'W4',e.ledger,e.kind,e.data,e.source);
}
function liveBattle(s:Snapshot,a:AcceptedAttack){
  return [a.attackerUnitId,a.targetUnitId].every(id=>s.units.some(u=>u.id===id&&u.troopCount&&u.morale));
}
// Classify an already-authorized duel only. Road labels never grant passage;
// a coordinated force cannot share its lead's equipment across automatic slots.
function duelStrength(c:Candidate,a:Unit,d:Unit){
  const road=c.eraRoads?.find(([x,y])=>x===a.cityId&&y===d.cityId||x===d.cityId&&y===a.cityId)?.[2];
  if(!road)return;
  const strength=(u:Unit)=>eraStrength(road,eraEquipment(c.state.domains.economy,u.id));
  const attacker=strength(a),defender=strength(d);
  if(attacker!==defender)return {attacker,defender};
}
function openingWave(c:Candidate,digest:Digest,evaluation:'forward'|'reverse'){
  const s=c.state,k=c.coefficients;
  bindWave(c,digest,1,c.attacks.filter(a=>liveBattle(s,a)));
  const openings=(evaluation==='reverse'?[...c.attacks].reverse():c.attacks).map(attack=>{
    const {battleId,attackerUnitId,targetUnitId,order}=attack;
    const ai=s.units.findIndex(u=>u.id===attackerUnitId),di=s.units.findIndex(u=>u.id===targetUnitId);
    const ar=s.rosters.findIndex(r=>r.unitId===attackerUnitId),dr=s.rosters.findIndex(r=>r.unitId===targetUnitId);
    invariant(ai>=0&&di>=0&&ar>=0&&dr>=0,'BATTLE_ROSTER');
    const border=borderOf(s,s.units[ai]!.cityId,s.units[di]!.cityId)!;
    const plan=wavePlan(s.domains.tactics,battleId),previous=s.encounters.find(e=>e.battleId===battleId);
    const support=attack.formationIds?.slice(1).map(id=>({unit:s.units.find(u=>u.id===id)!,roster:s.rosters.find(r=>r.unitId===id)!}));
    const attacker=s.units[ai]!,defender=s.units[di]!,distance=plan?.tactical.distance??border.distance??1;
    const strength=c.eraRoads&&!support?.length?duelStrength(c,attacker,defender):undefined;
    const tactical=strength?{distance,
      attacker:eraSide(plan?.tactical.attacker??{},strength.attacker,strength.defender),
      defender:eraSide(plan?.tactical.defender??{},strength.defender,strength.attacker),
    }:plan?.tactical;
    const fight={...(support?{support}:{}),...(order?{order}:{}),terrain:border.terrain??'plain',distance,
      ...(tactical?{tactical}:{}),battleId,attacker,attackerRoster:s.rosters[ar]!,defender,defenderRoster:s.rosters[dr]!,
      coefficients:{baseDamagePermille:k.baseDamagePermille!,deadPermille:k.deadPermille!,woundedPermille:k.woundedPermille!}};
    const skip=plan?.withdraw&&(order!=='simultaneous'||plan.alsoWithdraw);
    const opening=skip?null:openRound(fight,previous??startEncounter(battleId,attackerUnitId,targetUnitId));
    return {attack,ai,di,ar,dr,previous,fight,opening,strength};
  });
  // Expose only completed opening positions to the second reservation pass.
  for(const {opening,ai,di,ar,dr} of openings)if(opening?.reply){
    s.units[ai]=opening.attacker;s.units[di]=opening.defender;
    s.rosters[ar]=opening.attackerRoster;s.rosters[dr]=opening.defenderRoster;
  }
  return openings;
}
// A disposable W3 branch for NET-001. No tentative world or continuation is persisted.
export function battleWindow(candidate:Candidate,wave:number,digest:Digest){
  // Match W4 eligibility before either wave, without debiting the W3 snapshot.
  const hunger=previewHunger(candidate);
  const morale=new Map(hunger.filter(r=>r.applied).map(r=>[r.unitId,r.morale]));
  const units=candidate.state.units.map(u=>morale.has(u.id)?{...u,morale:morale.get(u.id)!}:u);
  const state={...candidate.state,units,rosters:[...candidate.state.rosters]};
  const draft={...candidate,state,hunger,events:[...candidate.events],expected:{...candidate.expected}};
  const attacks=wave===1?draft.attacks.filter(a=>liveBattle(state,a)):
    openingWave(draft,digest,'forward').filter(x=>x.opening?.reply).map(x=>x.attack);
  return {state,attacks};
}

// The only live W4 writer. Windows use a disposable projection of the opening above.
export function resolveWaves(c:Candidate,rules:CompiledRuleset,digest:Digest,evaluation:'forward'|'reverse'){
  const s=c.state,w=s.weekIndex,k=c.coefficients,phase='W4';
  // Only a previous week's uncontested clearance can begin gate work.
  const remaining:Assault[]=[];c.siegeAtStart=s.assaults;
  for(const task of s.assaults){
    const a=s.units.find(x=>x.id===task.attackerUnitId)!,b=s.units.find(x=>x.id===task.targetUnitId)!;
    const index=s.controls.findIndex(x=>x.cityId===b.cityId),control=s.controls[index]!;
    const city=s.cities.find(x=>x.id===b.cityId)!;
    const defenders=s.units.some(u=>u.cityId===city.id&&u.ownerId!==a.ownerId&&u.troopCount>0);
    if(defenders||!a.troopCount||!a.morale||atPeace(s.court,a.ownerId,b.ownerId,w)){emit(c,phase,'authority','assaultStopped',task);continue;}
    const formation=s.rosters.find(x=>x.unitId===a.id)!;
    // Ordinary gate: neutral target panel 100, no counter, one final rounding for all components.
    const power=components(formation).reduce((total,p)=>total+BigInt(p.n)*BigInt(panel({...formation,cohorts:p.cohorts},true,a.morale>=(p.grade==='elite'?75:80)?1150:1000).attackScore),0n);
    const gateDamage=Number((power*BigInt(k.baseDamagePermille!)+50000n)/100000n);
    const step=siegeRound(control,city,a,b,gateDamage);
    const round=task.round+1;
    emit(c,phase,'material','assaultRound',{battleId:task.battleId,cityId:city.id,stage:step.stage,round,gate:step.control.gateDurability,resistance:step.control.resistanceLeft});
    if(step.taken)c.taken.push(step.control);
    else {
      s.controls=s.controls.map((v,j)=>j===index?step.control:v);
      if(round<30&&step.stage!=='blocked')remaining.push({...task,round});
      else emit(c,phase,'authority','assaultStopped',{...task,round});
    }
  }
  s.assaults=remaining;
  const openings=openingWave(c,digest,evaluation);
  if(!openings.length)return;
  bindWave(c,digest,2,openings.filter(x=>x.opening?.reply).map(x=>x.attack));
  const source=plugin(rules,'W4.battle');
  const continuing:Snapshot['encounters']=[];
  // G20: finish disjoint pure battle proposals in either order, then merge by battle ID.
  const results=openings.map(row=>{
    const plan=wavePlan(s.domains.tactics,row.attack.battleId);
    const second=row.attack.order==='defender'?'attacker':'defender';
    // finish replaces the reply slot. Adapt the newly bound raw order, never the opening copy.
    const side=plan?.tactical[second],strength=row.strength;
    const result=row.opening?.finish(side&&strength?eraSide(side,strength[second],
      strength[second==='attacker'?'defender':'attacker']):side);
    return {...row,plan,result};
  });
  for(const proposal of results.sort((a,b)=>compare(a.attack.battleId,b.attack.battleId))){
    const {attack,ai,di,ar,dr,previous,fight,plan,result}=proposal;
    const next=attack.sustain?result:null;
    const outcome=result&&settleArts(next?result.outcome:creditRound(result),plan?.tactical);
    if(outcome){
      s.units[ai]=outcome.attackerUnit;s.units[di]=outcome.defenderUnit;
      s.rosters[ar]=outcome.attacker;s.rosters[dr]=outcome.defender;
      for(const support of outcome.supportRosters??[])s.rosters[s.rosters.findIndex(r=>r.unitId===support.unitId)]=support;
      emit(c,phase,'material',next?'battleRound':'battleResolved',{...outcome,round:next?.encounter.round??1},source);
    }
    if(plan?.withdraw){
      for(const id of [plan.withdraw,plan.alsoWithdraw])if(id){
        const [ui,ri]=id===attack.attackerUnitId?[ai,ar] as const:[di,dr] as const;
        const u=s.units[ui]!;
        if(!u.troopCount||!u.morale)continue;
        const exit=withdraw(attack,u,s.rosters[ri]!);
        s.units[ui]=exit.unit;s.rosters[ri]=exit.roster;
        emit(c,phase,'material','unitExited',exit.data,'tactics');
      }
      const ended=next?.encounter??previous;
      if(ended)s.rosters=finishEncounter(ended,s.rosters);
      emit(c,phase,'material','battleEnded',{battleId:attack.battleId,result:'withdrawal',unitId:plan.withdraw,
        round:result?.encounter.round??previous?.round??0},source);continue;
    }
    if(!outcome)throw Error('MISSING_BATTLE_RESULT');
    if(next)continuing.push({...next.encounter,assault:attack.assault,pursue:attack.pursue});
    // An explicit pursue order may consume the still-unused attacking slot only when
    // contact morale has already forced the target out. Never add an extra attack.
    for(const [target,ri,other,oi] of [[di,dr,ai,ar],[ai,ar,di,dr]] as const){
      const unit=s.units[target]!,actor=s.units[other]!;
      if(unit.morale!==0||!unit.troopCount)continue;
      const allowed=attack.pursue&&target===di&&actor.morale>0&&actor.troopCount>0&&fight.distance===1&&
        outcome.defenderLoss===0&&!(plan?.tactical.attacker.move&&outcome.attackerCommandSpent);
      const hit=allowed?formationDamage(components(s.rosters[oi]!),components(s.rosters[ri]!),actor.morale,0,k.baseDamagePermille!,previous?.attackCarry??zeroCarry(),fight,true):null;
      const exit=pursueExit(unit,s.rosters[ri]!,hit?.loss??0,attack.battleId,actor.id,hit?.weights);
      s.units[target]=exit.unit;s.rosters[ri]=exit.roster;
      if(hit?.loss){
        const ids=new Set([...exit.affected,...hit.contributors]);
        s.rosters[ri]=creditBatches(s.rosters[ri]!,ids);s.rosters[oi]=creditBatches(s.rosters[oi]!,ids);
        if(next){const e=continuing.at(-1)!;e.pendingBatchIds=e.pendingBatchIds.filter(id=>!ids.has(id));}
      }
      if(exit.captured){
        const cohortIds=exit.roster.cohorts.filter(b=>b.status==='captured'&&exit.affected.includes(b.id)).map(b=>b.id);
        const episodeId=(JSON.parse(attack.battleId) as [string,string])[1];
        s.custody=[...s.custody,{battleId:attack.battleId,episodeId,captorUnitId:actor.id,unitId:unit.id,count:exit.captured,cohortIds}];
      }
      emit(c,phase,'material','unitExited',{battleId:attack.battleId,unitId:unit.id,pursuit:allowed,dead:exit.dead,wounded:exit.wounded,captured:exit.captured,routed:exit.routed});
    }
  }
  s.encounters=continuing;
}
