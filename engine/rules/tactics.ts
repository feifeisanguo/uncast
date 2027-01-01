import type {Action,Context,Domain,Frame,Notice,TacticalLock as Lock,TacticalProfile} from '../../protocol/domain.ts';
export type {TacticalProfile,Technique} from '../../protocol/domain.ts';
import {specs} from '../../protocol/domains/tactics.ts';
import type {Seat,Unit} from '../../protocol/model.ts';
import {compare} from '../core/canonical.ts';
import {militaryOrder} from './muster.ts';
import {components,spiritDelta,type TacticalSide} from './formation.ts';
import type {BattleFight,BattleOutcome} from './battle.ts';
import {pursueExit} from './pursuit.ts';
import {borderOf} from '../domain/border.ts';
import {artRule} from './era-arts.ts';

import {moveAlong,type Part} from '../domain/movement.ts';
export {moveAlong,movementBudget,canDeployEngine,type Tile} from '../domain/movement.ts';

export function spiritChange(morale:number,parts:readonly Part[],facts:{pressure?:boolean;hungry?:boolean;flanked?:boolean;r3?:boolean;victory?:boolean;commanderLost?:'own'|'ally'}){
  const deltas=[facts.hungry?-6:facts.pressure?-5:0,facts.r3?-6:0,facts.flanked?-8:0,
    facts.commanderLost==='own'?-25:facts.commanderLost==='ally'?-10:0,facts.victory?12:0];
  for(const delta of deltas)if(delta&&morale)morale=Math.min(100,Math.max(0,morale+spiritDelta(parts,delta)));
  return morale;
}
export function retreat(morale:number,baggage:number,parts:readonly Part[]){
  if(!Number.isSafeInteger(baggage)||baggage<0||!Number.isInteger(morale)||morale<1||morale>100)throw Error('INVALID_RETREAT');
  const after=Math.max(0,morale+spiritDelta(parts,-15)),baggageLost=Number((BigInt(baggage)*3n+5n)/10n);
  return {morale:after,baggage:baggage-baggageLost,baggageLost,routing:after===0};
}
// Called only for a living, routing commander; a nonzero profile needs a registered roll.
export function commanderCapture(leadership:number,pursuerIds:readonly string[],receiver:boolean,profile:Frame['randomProfile'],roll?:number){
  if(!Number.isInteger(leadership)||leadership<0||leadership>100)throw Error('INVALID_LEADERSHIP');
  const capturePermille=Math.min(1000,600-3*leadership+100*new Set(pursuerIds).size);
  if(!receiver)return {capturePermille,captured:false};
  if(profile!=='zero'&&(roll===undefined||!Number.isInteger(roll)||roll<0||roll>999))throw Error('REGISTERED_ROLL_REQUIRED');
  return {capturePermille,captured:profile==='zero'?capturePermille>=500:roll!<capturePermille};
}

type Policy={seatId:string;mode:'manual'|'auto'};
type Instruction={seatId:string;unitId:string;operation:'attack'|'hold'|'technique'|'withdraw';advance:number;techniqueId:string|null};
type Reservation=Instruction & {battleId:string;weekIndex:number};
type Panel=NonNullable<BattleFight['tactical']>;
type Plan=Lock & {weekIndex:number;withdraw?:string;alsoWithdraw?:string;tactical:Panel};
export function wavePlan(state:unknown,battleId:string){
  return (state as State|undefined)?.plans.find(p=>p.battleId===battleId);
}
type Report=Lock & {weekIndex:number;round:number;distance:1|2;result:string;attackerLoss:number;defenderLoss:number};
interface State {
  policies:Policy[];templates:Instruction[];orders:Reservation[];plans:Plan[];reports:Report[];
  commands:{unitId:string;command:number}[];
}

// Never spread a domain object over a fight: the host owns the units, rates and rosters.
export function tacticalPlan(state:unknown,attackerUnitId:string,targetUnitId:string,weekIndex:number):{withdraw?:string;field?:Partial<BattleFight>}{
  const plan=(state as State|undefined)?.plans?.find(p=>p.weekIndex===weekIndex&&p.attackerUnitId===attackerUnitId&&p.targetUnitId===targetUnitId);
  if(plan?.withdraw)return {withdraw:plan.withdraw};
  if(!plan?.tactical)return {};
  const tactical=structuredClone(plan.tactical);
  return {field:{distance:tactical.distance,tactical}};
}

function allowed(world:Frame,seat:Seat,unit:Unit){
  const city=world.cities.find(c=>c.id===unit.cityId);
  return !!city&&militaryOrder(seat,unit,city,world.controls.find(c=>c.cityId===unit.cityId)?.militaryControlId);
}
const modeOf=(s:State,id:string)=>s.policies.find(p=>p.seatId===id)?.mode??'manual';
const limit=(seat:Seat)=>Math.ceil(seat.weeklyActionLimit/2);
function locks(ctx:Context):Lock[]{
  return (ctx.states.battleLocks??[]).toSorted((a,b)=>compare(a.battleId,b.battleId));
}
// An equal initiative opens one shared window. Never infer the first actor from ownership.
export function sideWave(lock:Lock,unitId:string){
  return lock.order==='simultaneous'||(lock.order==='defender'?lock.targetUnitId:lock.attackerUnitId)===unitId?1:2;
}
export function tacticalOrder(attacks:readonly Lock[],a:Action,b:Action){
  const wave=(i:Action)=>{
    const lock=attacks.find(x=>x.attackerUnitId===i.args.unitId||x.targetUnitId===i.args.unitId);
    return lock?sideWave(lock,String(i.args.unitId)):3;
  };
  return wave(a)-wave(b)||compare(a.seatId,b.seatId)||a.sequence-b.sequence||compare(a.intentId,b.intentId);
}

// Only a trusted content binding can supply this table. No invented power,
// command reserve or technique for legacy worlds with no such binding.
function profile(s:State,ctx:Context,id:string){
  const p=ctx.states.tacticalProfile?.(id);
  return p?{...p,command:s.commands.find(c=>c.unitId===id)?.command??p.command}:undefined;
}
export function recoverCommand(p:Pick<TacticalProfile,'command'|'leadership'|'home'|'formation'>){
  const {command,leadership}=p;
  if(!Number.isInteger(command)||command<0||command>100||leadership!==undefined&&(!Number.isInteger(leadership)||leadership<0||leadership>100))throw Error('INVALID_COMMAND');
  return Math.min(100,command+(p.formation?10:0)+(p.home?2:0)+(leadership===undefined?0:Math.floor((leadership+5)/10)+2));
}
export function resolveTechnique(p:TacticalProfile,id:string,parts:readonly Part[],distance:1|2,wave:1|2=1){
  const t=p.techniques.find(x=>x.id===id);
  if(!t)return 'UNKNOWN_TECHNIQUE';
  if(t.atom!=='damage'||![20,40,60].includes(t.commandCost)||!Number.isSafeInteger(t.powerPermille)||t.powerPermille<0)return 'UNKNOWN_ATOM';
  if(t.effect!==undefined){
    if(!['assault','volley','guard','rally'].includes(t.effect))return 'UNKNOWN_ATOM';
    if(t.effect==='volley'&&t.troopType!=='crossbow')return 'INVALID_APTITUDE';
    if(t.distance!==(t.effect==='volley'?2:1))return 'OUT_OF_RANGE';
  }
  const available={S:3,A:2,B:1,C:0}[p.aptitude[t.troopType]??'B'];
  if(![1,2,3].includes(t.slot)||t.slot>available||!parts.some(x=>x.id===t.troopType&&x.n>0))return 'INVALID_APTITUDE';
  const closeVolley=distance===1&&t.effect==='volley'&&!!t.name&&
    parts.some(x=>x.id==='crossbow'&&x.n>0&&(x.grade==='veteran'||x.grade==='elite'));
  if((distance!==t.distance&&!closeVolley)||distance===2&&t.troopType!=='crossbow')return 'OUT_OF_RANGE';
  if(p.command<t.commandCost)return 'INSUFFICIENT_COMMAND';
  if(closeVolley&&wave!==1||t.phases&&!t.phases.includes(wave))return 'OPENING_REQUIRED';
  const support=t.effect==='guard'||t.effect==='rally';
  return {command:p.command-t.commandCost,commandCost:t.commandCost,powerPermille:support?0:t.powerPermille,
    ...(t.effect?{effect:t.effect}:{})};
}

function reserve(s:State,ctx:Context,i:Action):string|undefined{
  const {actor,world,weekIndex}=ctx;
  if(!actor||actor.id!==i.seatId||i.weekIndex!==weekIndex||ctx.phase!==(i.action==='order'?'W4':'W0')||i.domain!=='tactics')return 'NOT_AUTHORIZED';
  const {unitId,targetUnitId,operation,advance,techniqueId,mode}=i.args;
  if(i.action==='mode'){
    if(mode!=='manual'&&mode!=='auto')return 'INVALID_MODE';
    if(s.orders.some(o=>o.seatId===actor.id&&o.weekIndex===weekIndex))return 'MODE_LOCKED';
    s.policies=s.policies.filter(p=>p.seatId!==actor.id);s.policies.push({seatId:actor.id,mode});return;
  }
  const unit=world.units.find(u=>u.id===unitId);
  if(!unit||!allowed(world,actor,unit))return 'NOT_AUTHORIZED';
  const template=s.templates.find(t=>t.unitId===unitId&&t.seatId===actor.id);
  if(i.action==='template'&&operation==='disable'){
    if(!template||advance!==undefined||techniqueId!==undefined)return 'INVALID_TEMPLATE';
    s.templates=s.templates.filter(t=>t!==template);return;
  }
  if(!unit.morale||!unit.troopCount||!world.rosters.some(r=>r.unitId===unit.id))return 'ARMY_NOT_READY';
  if(operation!=='hold'&&operation!=='withdraw'&&operation!=='attack'&&operation!=='technique')return 'INVALID_OPERATION';
  if(advance!==undefined&&(typeof advance!=='number'||!Number.isSafeInteger(advance)||advance<1||operation==='withdraw'))return 'INVALID_MOVEMENT';
  if(operation==='technique'){
    if(typeof techniqueId!=='string'||!profile(s,ctx,unit.id)?.techniques.some(t=>t.id===techniqueId))return 'UNKNOWN_TECHNIQUE';
  }else if(techniqueId!==undefined)return 'INVALID_OPERATION';
  const instruction:Instruction={seatId:actor.id,unitId:unit.id,operation,advance:advance??0,techniqueId:typeof techniqueId==='string'?techniqueId:null};
  if(i.action==='template'){
    if(operation==='withdraw')return 'INVALID_TEMPLATE';
    if(!template&&s.templates.filter(t=>t.seatId===actor.id).length>=limit(actor))return 'TEMPLATE_LIMIT';
    s.templates=s.templates.filter(t=>t!==template);s.templates.push(instruction);return;
  }
  if(i.action!=='order'||modeOf(s,actor.id)!=='manual')return 'MANUAL_DISABLED';
  const lock=locks(ctx).find(x=>x.attackerUnitId===unitId&&x.targetUnitId===targetUnitId||x.targetUnitId===unitId&&x.attackerUnitId===targetUnitId);
  if(!lock)return 'BATTLE_NOT_LOCKED';
  if(s.orders.some(o=>o.unitId===unitId&&o.weekIndex===weekIndex))return 'UNIT_BUSY';
  const enemy=world.units.find(u=>u.id===targetUnitId);
  if(!enemy?.troopCount||!enemy.morale||enemy.ownerId===actor.factionId)return 'INVALID_TARGET';
  const side=resolveSide(s,ctx,lock,unit,instruction);
  if(typeof side==='string')return side;
  s.orders.push({...instruction,battleId:lock.battleId,weekIndex});
}

function resolveSide(s:State,ctx:Context,lock:Lock,u:Unit,i:Instruction):TacticalSide|string{
  const {world}=ctx,enemy=world.units.find(v=>v.id===(u.id===lock.attackerUnitId?lock.targetUnitId:lock.attackerUnitId))!;
  const border=borderOf(world,u.cityId,enemy.cityId);
  const distance=s.plans.find(p=>p.battleId===lock.battleId)?.tactical?.distance??
    s.reports.find(r=>r.battleId===lock.battleId)?.distance??border?.distance??1;
  const roster=world.rosters.find(r=>r.unitId===u.id)!;
  const parts=components(roster);
  const side:TacticalSide={};
  if(distance===2&&i.advance){
    if(!moveAlong(parts,[{terrain:border?.terrain??'plain'}]).steps.length)return 'INVALID_MOVEMENT';
    side.advance=true;
  }
  if(i.operation==='hold'||i.operation==='withdraw')side.hold=true;
  if(distance===2&&!side.advance&&i.operation==='attack'&&!parts.some(p=>p.id==='crossbow'))return 'OUT_OF_RANGE';
  if(i.operation==='technique'){
    const p=profile(s,ctx,u.id);
    if(!p)return 'UNKNOWN_TECHNIQUE';
    const wave=sideWave(lock,u.id),range=side.advance?1:distance;
    const hit=resolveTechnique({...p,command:recoverCommand(p)},i.techniqueId!,parts,range,wave);
    if(typeof hit==='string')return hit;
    const art=p.techniques.find(t=>t.id===i.techniqueId);
    if(hit.effect&&art?.name){
      const target=world.rosters.find(r=>r.unitId===enemy.id)!;
      if(hit.effect==='volley'&&side.advance)return 'INVALID_MOVEMENT';
      const injured=(r:typeof roster)=>r.cohorts.some(c=>c.status==='wounded'&&c.troopCount>0);
      side.move=artRule(art.name).move({own:parts,enemy:components(target),morale:u.morale,spirit:enemy.morale,
        wounded:injured(roster),hurt:injured(target),attacking:u.id===lock.attackerUnitId,
        opening:wave===1,tie:lock.order==='simultaneous',continuing:s.reports.some(r=>r.battleId===lock.battleId&&r.result==='continues'),
        terrain:border?.terrain??'plain',distance:range});
      if(hit.effect==='volley'&&range===1)side.arrowLine=true;
    }
    if(hit.effect)side.effect=hit.effect;
    side.commandCost=hit.commandCost;side.powerPermille=hit.powerPermille;
  }
  return side;
}

function instruction(s:State,ctx:Context,lock:Lock,u:Unit){
  const valid=(i:Instruction)=>i.unitId===u.id&&ctx.world.seats.some(a=>a.id===i.seatId&&allowed(ctx.world,a,u));
  const manual=s.orders.find(i=>i.battleId===lock.battleId&&i.weekIndex===ctx.weekIndex&&valid(i));
  if(manual)return manual;
  return s.templates.filter(valid).sort((a,b)=>compare(a.seatId,b.seatId)).find(i=>{
    const seat=ctx.world.seats.find(a=>a.id===i.seatId)!;
    return s.templates.filter(t=>t.seatId===seat.id).sort((a,b)=>compare(a.unitId,b.unitId)).slice(0,limit(seat)).includes(i)&&
      typeof resolveSide(s,ctx,lock,u,i)!=='string';
  });
}

// Read survivors at the actual exit position. Never mutate a unit referenced by a strike receipt.
export function withdraw(lock:Lock,u:Unit,r:Frame['rosters'][number]){
  const cost=retreat(u.morale,0,components(r)),leaving={...u,morale:cost.morale};
  const enemy=u.id===lock.attackerUnitId?lock.targetUnitId:lock.attackerUnitId;
  const {unit,roster}=cost.routing?pursueExit(leaving,r,0,lock.battleId,enemy):{unit:leaving,roster:r};
  return {unit,roster,data:{battleId:lock.battleId,unitId:u.id,pursuit:false,
    dead:0,wounded:0,captured:0,routed:cost.routing?u.troopCount:0,reason:cost.routing?'routing':'withdrawal'}};
}

function preparePlans(s:State,ctx:Context,events:Notice[]){
  const {world,weekIndex}=ctx,wave=ctx.states.sideWave;
  if(wave!==1&&wave!==2)return;
  for(const lock of locks(ctx)){
    const {attackerUnitId:a,targetUnitId:d,battleId}=lock;
    const attacker=world.units.find(u=>u.id===a)!,defender=world.units.find(u=>u.id===d)!;
    const border=borderOf(world,attacker.cityId,defender.cityId);
    let plan=s.plans.find(p=>p.battleId===battleId);
    if(!plan){
      const distance=s.reports.find(r=>r.battleId===battleId)?.distance??border?.distance??1;
      plan={...lock,weekIndex,tactical:{attacker:{hold:true},defender:{hold:true},distance}};
      s.plans.push(plan);
    }
    const panel=plan.tactical;
    for(const [u,side] of [[attacker,panel.attacker],[defender,panel.defender]] as const){
      const p=profile(s,ctx,u.id);
      if(p){side.aptitude={...p.aptitude};side.home=!!p.home;}
      if(sideWave(lock,u.id)!==wave||!u.troopCount||!u.morale)continue;
      const i=instruction(s,ctx,lock,u);
      const action=i&&resolveSide(s,ctx,lock,u,i);
      if(!action||typeof action==='string'){
        const seat=world.seats.find(a=>allowed(world,a,u));
        if(seat)events.push({kind:'basicOrderFilled',ledger:'authority',data:{seatId:seat.id,battleId,unitId:u.id,
          sideWave:wave,kind:'maintain',weeklyCost:0}});
        continue;
      }
      delete side.hold;Object.assign(side,action);
      if(wave===1&&action.advance&&components(world.rosters.find(r=>r.unitId===u.id)!).some(p=>p.id==='cavalry')){
        (u===attacker?panel.defender:panel.attacker).charged=true;
      }
      if(i?.operation==='withdraw'){
        if(plan.withdraw)plan.alsoWithdraw=u.id;
        else plan.withdraw=u.id;
      }
    }
    if(panel.attacker.advance||panel.defender.advance)panel.distance=1;
  }
}

// Read the authoritative W4 receipts, not a replay of the damage model.
// W6 extensions precede the host's end check; W5 exits already appear in world.
function projectResults(s:State,ctx:Context){
  const reports:Report[]=[];
  for(const plan of s.plans){
    const {battleId,attackerUnitId,targetUnitId,weekIndex}=plan;
    if(weekIndex!==ctx.weekIndex)continue;
    const event=ctx.events.find(e=>e.ledger==='material'&&['battleResolved','battleRound','battleEnded'].includes(e.kind)&&
      (e.data as {battleId:string}).battleId===battleId);
    if(!event)continue;
    const data=event.data as BattleOutcome & {round:number};
    for(const id of [attackerUnitId,targetUnitId]){
      const p=profile(s,ctx,id);
      if(!p||event.kind==='battleEnded')continue;
      const spent=(id===attackerUnitId?data.attackerCommandSpent:data.defenderCommandSpent)??0;
      s.commands=s.commands.filter(c=>c.unitId!==id);
      s.commands.push({unitId:id,command:recoverCommand(p)-spent});
    }
    const alive=(id:string)=>ctx.world.units.some(u=>u.id===id&&u.troopCount>0&&u.morale>0);
    const a=alive(attackerUnitId),d=alive(targetUnitId);
    const result=plan.withdraw?'withdrawal':!a&&!d?'mutualExit':!d?'attacker':!a?'defender':
      data.round>=30?'stalemate':event.kind==='battleResolved'?'resolved':'continues';
    const loss=(id:string)=>ctx.events.reduce((sum,e)=>{
      if(e.kind!=='unitExited'||e.ledger!=='material')return sum;
      const x=e.data as {battleId:string;unitId:string;dead:number;wounded:number;captured:number};
      return x.battleId===battleId&&x.unitId===id?sum+x.dead+x.wounded+x.captured:sum;
    },0);
    reports.push({battleId,attackerUnitId,targetUnitId,weekIndex,round:data.round,result,
      distance:plan.tactical?.defender.advance&&d?1:plan.tactical?.distance??1,
      attackerLoss:(data.attackerLoss??0)+loss(attackerUnitId),defenderLoss:(data.defenderLoss??0)+loss(targetUnitId)});
  }
  s.reports=reports;s.orders=[];s.plans=[];
}

export const tactics:Domain<State>={
  id:'tactics',specs,phases:['W4','W6'],
  init:()=>({policies:[],templates:[],orders:[],plans:[],reports:[],commands:[]}),
  apply(state,ctx,order){
    const events:Notice[]=[];
    if(order){
      const reject=reserve(state,ctx,order);
      return reject?{state,events,reject}:{state,events};
    }
    if(ctx.phase==='W4')preparePlans(state,ctx,events);
    if(ctx.phase==='W6')projectResults(state,ctx);
    return {state,events};
  },
  view(state,seat,world){
    const visible=(id:string)=>world.units.some(u=>u.id===id&&allowed(world,seat,u));
    return {mode:modeOf(state,seat.id),templateLimit:limit(seat),
      commands:state.commands.filter(c=>visible(c.unitId)),
      templates:state.templates.filter(t=>t.seatId===seat.id&&visible(t.unitId)),
      reports:state.reports.filter(r=>visible(r.attackerUnitId)||visible(r.targetUnitId)).map(({battleId,...facts})=>facts)};
  },
};
