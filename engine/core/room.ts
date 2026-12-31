import type {Intent,Seat} from '../../protocol/model.ts';
import type {CompiledRuleset,Digest} from '../../protocol/plugin.ts';
import {signature} from '../../protocol/actions.ts';
import {parseIntent,parseScript} from '../../protocol/validate.ts';
import {canonical,compare,deepFreeze} from './canonical.ts';
import {advanceBy,createWorld,enqueue,enqueueC5,project,restore,save,type Session} from './kernel.ts';
import {permitted} from './front.ts';
import {briefing} from './briefing.ts';
import {battleWindow} from './waves.ts';
import {sideWave as waveOf} from '../rules/tactics.ts';
import {resolveTactics} from '../ai/strategy.ts';
import {defaultReply,type LifeState} from '../rules/life.ts';

// The host supplies authenticated IDs and monotonic millisecond observations. Neither
// the transport credentials nor the authority clock are part of a player's request.
type Phase='M2'|'M3'|'W0'|'W4'|'C5';
type Operation='hold'|'withdraw'|'attack';
type Message={id:string;windowId:string} & (
  | {op:'commit';hash:string}
  | {op:'reveal';nonce:string;orders:Intent[]}
  | {op:'submit';orders:Intent[]}
  | {op:'claim';targetId:string;operation:Operation}
  | {op:'disconnect'|'return'}
  | {op:'answer';offerId:string;order:Intent});
export type RoomRequest=Message|{op:'view';after:number};
export type Receipt={id:string;windowId:string;status:'locked'|'ignored'|'invalidChoice'|'recorded'};
export interface Mandate {seatId:string;targetId:string;councilRank:number;seatRank:number}
export interface RoomOptions {durationMs?:number;mandates?:Mandate[];allowScenarioBindings?:boolean}
type Slot={seatId:string;unitId:string;targetUnitId:string;remaining:number};
type Offer={offerId:string;seatId:string;characterId:string;cardIds:string[];
  options?:{id:string;options:string[];requires:string[];cost:number}[]};
type Draft=NonNullable<Session['candidate']>;
type OriginalGroup=ReturnType<typeof originalGroups>[number];
// Keep the private draw and preset in the recovery journal, never in a room view.
function originalGroups(state:Session['state'],events:Draft['events']){
  const life=state.domains.life as LifeState|undefined;
  return events.filter(e=>e.kind==='pathsOffered'&&e.phase==='C5').map(e=>{
    const {offerId,seatId,characterId,cardIds,options}=e.data as Offer;
    const offer:Offer={offerId,seatId,characterId,cardIds,...(options?{options}:{})};
    if(!life)return {offer};
    const group=life.lives.find(l=>l.id===characterId)?.offers.find(o=>o.offerId===offerId&&o.seatId===seatId);
    check(group&&options,'MISSING_ORIGINAL_GROUP');
    const {cards,preset,deckIndex,rolls}=group;
    const records=events.filter(r=>r.kind==='strategyRoll'&&(r.data as {targetId:string}).targetId===offerId);
    return {offer,cards,preset,deckIndex,rolls,records};
  }).sort((a,b)=>compare(a.offer.seatId,b.offer.seatId));
}
type Claim={seatId:string;targetId:string;operation:Operation};
type Window={phase:Phase;windowId:string;sideWave:number;slots:Slot[];offers:Offer[];claims:Claim[];
  participants:{seatId:string;deadline:number;grace:boolean;locked:boolean}[]};
type Entry={seatId:string;fingerprint:string;receipt:Receipt};
type Fact={windowId:string;seatId:string;at:number;kind:string;data:unknown};
type Delta={seq:number;view:ReturnType<typeof project>;publicEventHash:string};
const sameBinding=(a:Seat,b:Seat)=>a.characterId===b.characterId&&a.factionId===b.factionId;
type Journal={now:number;durationMs:number;mandates:Mandate[];offline:string[];window:Window;
  commitments:{seatId:string;hash:string}[];pending:Intent[];entries:Entry[];facts:Fact[];history:Delta[];
  paused:boolean;closing:'week'|'month'|null};
export type RoomArchive={version:'room.2';world:ReturnType<typeof save>;journal:Journal;checksum:string};
type Writer=(kind:'week'|'month')=>void;

function check(ok:unknown,reason='INVALID_REQUEST'):asserts ok {if(!ok)throw Error(reason);}
function natural(n:unknown,max=Number.MAX_SAFE_INTEGER):n is number {
  return typeof n==='number'&&Number.isSafeInteger(n)&&!Object.is(n,-0)&&n>=0&&n<=max;
}
function id(value:unknown):value is string {
  return typeof value==='string'&&/^[a-zA-Z0-9_.-]{1,64}$/.test(value)&&!['__proto__','constructor','prototype'].includes(value);
}
function readOrders(raw:unknown):Intent[]{
  check(Array.isArray(raw)&&raw.length<=32&&Reflect.ownKeys(raw).length===raw.length+1);
  return Array.from(raw,i=>parseIntent(i));
}
export function parseRoomRequest(raw:unknown):RoomRequest {
  check(raw&&typeof raw==='object'&&!Array.isArray(raw)&&[Object.prototype,null].includes(Object.getPrototypeOf(raw)));
  const r=raw as Record<string,unknown>;
  const keys=Reflect.ownKeys(r);
  for(const k of keys){const d=Object.getOwnPropertyDescriptor(r,k)!;check(typeof k==='string'&&d.enumerable&&'value' in d);}
  function only(...names:string[]){check(keys.length===names.length&&names.every(k=>Object.hasOwn(r,k)));}
  const {op,windowId}=r;
  if(op==='view'){only('op','after');check(natural(r.after,5000));return {op,after:r.after};}
  check(id(r.id)&&typeof windowId==='string'&&/^(?:(?:M2|M3|W0|C5)\.[0-9]{1,4}|W4\.[0-9]{1,4}\.[12])$/.test(windowId));
  const base={id:r.id,windowId};
  const fields=(...names:string[])=>only('op','id','windowId',...names);
  switch(op){
    case 'commit':fields('hash');check(typeof r.hash==='string'&&/^[0-9a-f]{64}$/.test(r.hash));return {...base,op,hash:r.hash};
    case 'reveal':fields('nonce','orders');check(typeof r.nonce==='string'&&/^[a-zA-Z0-9_-]{22,128}$/.test(r.nonce));
      return {...base,op,nonce:r.nonce,orders:readOrders(r.orders)};
    case 'submit':fields('orders');return {...base,op,orders:readOrders(r.orders)};
    case 'claim':fields('targetId','operation');check(id(r.targetId)&&(r.operation==='hold'||r.operation==='withdraw'||r.operation==='attack'));
      return {...base,op,targetId:r.targetId,operation:r.operation};
    case 'disconnect':case 'return':fields();return {...base,op};
    case 'answer':{
      fields('offerId','order');const order=parseIntent(r.order);
      check((order.kind==='choose'||order.kind==='act'&&order.domain==='life'&&order.action==='choose'&&!order.batchId)&&
        order.intentId===base.id&&typeof r.offerId==='string'&&/^path\.[0-9]{1,4}\.[a-zA-Z0-9_.-]{1,64}$/.test(r.offerId));
      return {...base,op,offerId:r.offerId,order};
    }
    default:throw Error('INVALID_REQUEST');
  }
}
const byOrder=(a:Intent,b:Intent)=>compare(a.seatId,b.seatId)||a.sequence-b.sequence||compare(a.intentId,b.intentId);
export function monthCommitment(worldId:string,weekIndex:number,seatId:string,nonce:string,orders:readonly Intent[],digest:Digest){
  return digest(canonical({worldId,weekIndex,seatId,nonce,orders:[...orders].sort(byOrder)}));
}
function stage(i:Intent):Phase {
  if(i.kind==='choose'||i.kind==='act'&&i.domain==='life'&&i.action==='choose')return 'C5';
  if(i.kind==='act'){
    // Scenario switches, profile registration and experimental facts are not player commands.
    check(!['enableTrial','trialDeath','techNode','profile','preference','rumor','bindCampaign','origin'].includes(i.action));
    if(i.domain==='tactics'&&i.action==='order')return 'W4';
    const phase=signature(i).phase;
    check(phase!=='C5'&&phase!=='M0');
    return phase.startsWith('M')?'M3':'W0';
  }
  return i.kind==='truce'||i.kind==='recruit'?'M3':'W0';
}

// A single synchronous owner per room. Only the host can checkpoint, pause/resume
// or advance time. A returned view is never a reference to the mutable collector.
export class Room {
  #session:Session;
  #log:Journal;
  #digest:Digest;
  #write:Writer;
  #closed=false;
  private constructor(session:Session,journal:Journal,digest:Digest,write:Writer){
    this.#session=session;this.#log=journal;this.#digest=digest;this.#write=write;
  }
  static create(raw:unknown,rules:CompiledRuleset,digest:Digest,now:number,options:RoomOptions={},write:Writer=()=>{}){
    const session=createWorld(raw,rules,digest),humans=session.state.seats.filter(s=>s.controller!=='ai');
    check(natural(now,Number.MAX_SAFE_INTEGER-420000)&&humans.length>0&&session.script.intents.every(i=>
      options.allowScenarioBindings&&i.kind==='act'&&(i.domain==='war'&&i.action==='bindCampaign'||i.domain==='life'&&i.action==='trialDeath')),'INVALID_ROOM');
    const durationMs=options.durationMs??180000,mandates=structuredClone(options.mandates??[]);
    check(natural(durationMs,360000)&&durationMs>0,'INVALID_TIMER');
    const pairs=new Set<string>();
    for(const m of mandates){
      const actor=humans.find(s=>s.id===m.seatId),target=humans.find(s=>s.id===m.targetId),key=canonical([m.seatId,m.targetId]);
      check(actor&&target&&actor!==target&&actor.factionId===target.factionId&&!pairs.has(key)&&natural(m.councilRank)&&natural(m.seatRank),'INVALID_MANDATE');
      pairs.add(key);
    }
    mandates.sort((a,b)=>a.councilRank-b.councilRank||a.seatRank-b.seatRank||compare(a.seatId,b.seatId));
    const window:Window={phase:'M2',windowId:'M2.0',sideWave:0,slots:[],offers:[],claims:[],participants:[]};
    const room=new Room(session,{now,durationMs,mandates,offline:[],window,commitments:[],pending:[],entries:[],facts:[],history:[],paused:false,closing:null},digest,write);
    room.#open('M2');return room;
  }
  get seatIds(){return this.#session.state.seats.filter(s=>s.controller!=='ai').map(s=>s.id);}
  get paused(){return this.#log.paused;}
  // Trusted host only. No mutation or full Session handle escapes the collector.
  briefing(seatId:string){return briefing(this.#session,this.#seat(seatId).id);}
  current(seatId:string){
    this.#seat(seatId);
    const {window,status,seq}=this.#view(seatId,this.#session.commits.length);
    return {window,status,seq};
  }
  get deadline(){
    const active=this.#log.window.participants.filter(p=>!p.locked);
    return this.paused||this.#closed||!active.length?null:Math.min(...active.map(p=>p.deadline));
  }
  #seat(seatId:string):Seat {
    const seat=this.#session.state.seats.find(s=>s.id===seatId&&s.controller!=='ai');check(seat,'NOT_AUTHORIZED');return seat;
  }
  #record(kind:string,seatId:string,data:unknown=null,at=this.#log.now){
    const {windowId}=this.#log.window;this.#log.facts.push({kind,windowId,seatId,at,data});
  }
  #open(phase:Phase,sideWave=0,slots:Slot[]=[],groups:ReturnType<typeof originalGroups>=[]){
    const log=this.#log,week=this.#session.state.weekIndex-(phase==='C5'?1:0),offers=groups.map(g=>g.offer);
    const windowId=`${phase}.${week}`+(sideWave?`.${sideWave}`:'');
    const participants=this.seatIds.filter(id=>phase==='W4'?slots.some(s=>s.seatId===id):phase==='C5'?offers.some(o=>o.seatId===id):
      phase!=='M3'||log.commitments.some(c=>c.seatId===id)).map(seatId=>({seatId,deadline:log.now+log.durationMs,locked:false,grace:false}));
    log.window={phase,windowId,sideWave,slots,offers,claims:[],participants};
    for(const group of groups)this.#record('offered',group.offer.seatId,{...group,deadline:log.now+log.durationMs});
    for(const id of log.offline)this.#grace(id);
  }
  #grace(seatId:string){
    const w=this.#log.window,p=w.participants.find(p=>p.seatId===seatId);
    if(w.phase==='W4'&&p&&!p.locked&&!p.grace){p.grace=true;p.deadline+=60000;this.#record('grace',seatId,p.deadline);}
  }
  #view(seatId:string,after:number){
    const log=this.#log,w=log.window,p=w.participants.find(p=>p.seatId===seatId),seq=this.#session.commits.length;
    check(after<=seq);
    const history=log.history.filter(d=>d.view.seatId===seatId&&d.seq>after).slice(0,32);
    const view=project(this.#session,seatId);
    const status=log.paused?'paused':'open';
    const window=p&&!log.paused?{windowId:w.windowId,phase:w.phase,deadline:p.deadline,locked:p.locked,
      ...(w.phase==='W4'?{sideWave:w.sideWave,slots:w.slots.filter(s=>s.seatId===seatId)}:{}),
      ...(w.phase==='C5'&&!p.locked?{offer:w.offers.find(o=>o.seatId===seatId)!}:{})}:null;
    const commitments=w.phase==='M2'||w.phase==='M3'?[...log.commitments].sort((a,b)=>compare(a.seatId,b.seatId)):[];
    const receipts=log.entries.filter(e=>e.seatId===seatId&&e.receipt.windowId===w.windowId).map(e=>e.receipt);
    const facts=log.facts.filter(f=>f.seatId===seatId&&f.windowId===w.windowId&&f.kind!=='offered');
    return structuredClone({status,view,seq,history,window,commitments,receipts,facts});
  }
  #validate(seatId:string,orders:Intent[]){
    const log=this.#log,s=this.#session,w=log.window,ids=new Set<string>(),units=new Set<string>();
    for(const i of orders){
      check(i.seatId===seatId&&i.weekIndex===s.state.weekIndex&&stage(i)===w.phase&&!i.intentId.startsWith('room.'));
      check(!ids.has(i.intentId)&&![...s.script.intents,...log.pending].some(o=>o.seatId===seatId&&o.intentId===i.intentId),'ID_CONFLICT');
      ids.add(i.intentId);
      if(w.phase==='W4'){
        check(i.kind==='act'&&!i.batchId&&typeof i.args.unitId==='string'&&!units.has(i.args.unitId)&&
          w.slots.some(t=>t.seatId===seatId&&t.unitId===i.args.unitId&&t.targetUnitId===i.args.targetUnitId));
        units.add(i.args.unitId);
      }
    }
    // Validate references and batch windows before a bad packet can poison a closed week.
    parseScript({...s.script,intents:[...s.script.intents,...log.pending,...orders]});
  }
  #apply(seatId:string,m:Message):Receipt['status'] {
    const log=this.#log,w=log.window,p=w.participants.find(x=>x.seatId===seatId),s=this.#session;
    if(m.op==='answer'&&(w.phase!=='C5'||m.windowId!==w.windowId||!p||p.locked||log.offline.includes(seatId)))return 'invalidChoice';
    check(m.windowId===w.windowId);
    if(m.op==='disconnect'||m.op==='return'){
      const offline=log.offline.includes(seatId);
      check(offline===(m.op==='return'));
      if(offline)log.offline=log.offline.filter(id=>id!==seatId);
      else {log.offline.push(seatId);this.#grace(seatId);}
      this.#record(m.op,seatId);return 'recorded';
    }
    check(!log.offline.includes(seatId));
    if(m.op==='claim'){
      check(w.phase==='W4'&&log.offline.includes(m.targetId)&&w.participants.some(t=>t.seatId===m.targetId&&!t.locked)&&
        log.mandates.some(t=>t.seatId===seatId&&t.targetId===m.targetId)&&!w.claims.some(c=>c.targetId===m.targetId&&c.seatId===seatId));
      w.claims.push({seatId,targetId:m.targetId,operation:m.operation});return 'recorded';
    }
    check(p&&!p.locked);
    switch(m.op){
      case 'commit':check(w.phase==='M2');log.commitments.push({seatId,hash:m.hash});break;
      case 'reveal':{
        check(w.phase==='M3');
        const hash=monthCommitment(s.state.worldId,s.state.weekIndex,seatId,m.nonce,m.orders,this.#digest);
        if(hash!==log.commitments.find(c=>c.seatId===seatId)?.hash){p.locked=true;return 'ignored';}
        this.#validate(seatId,m.orders);log.pending.push(...m.orders);break;
      }
      case 'submit':check(w.phase==='W0'||w.phase==='W4');this.#validate(seatId,m.orders);log.pending.push(...m.orders);break;
      case 'answer':{
        const o=m.order,offer=w.offers.find(t=>t.seatId===seatId);
        if(o.seatId!==seatId||o.weekIndex!==s.state.weekIndex-1||offer?.offerId!==m.offerId||m.id.startsWith('room.'))return 'invalidChoice';
        const cardId=o.kind==='choose'?o.cardId:o.kind==='act'?o.args.cardId:null;
        if(typeof cardId!=='string'||!offer.cardIds.includes(cardId))return 'invalidChoice';
        const options=offer.options?.find(c=>c.id===cardId)?.options;
        const optionId=o.kind==='act'?o.args.optionId??options?.[0]:options?.[0];
        if(o.kind==='act'&&(!options||o.args.offerId!==undefined&&o.args.offerId!==m.offerId||
          typeof optionId!=='string'||!options.includes(optionId)))return 'invalidChoice';
        // Validate against the W6 head without publishing the pending script.
        enqueueC5(s,[...log.pending,o],this.#digest);log.pending.push(o);
        this.#record('answerLocked',seatId,{offerId:m.offerId,intentId:m.id,cardId,...(optionId?{optionId}:{})});break;
      }
    }
    p.locked=true;return 'locked';
  }
  receive(seatId:string,raw:unknown,now:number){
    this.#seat(seatId);const m=parseRoomRequest(raw);
    this.tick(now); // deadline wins even when the timer callback has not run yet
    if(m.op==='view')return this.#view(seatId,m.after);
    const log=this.#log, fingerprint=this.#digest(canonical(m));
    const old=log.entries.find(e=>e.seatId===seatId&&e.receipt.id===m.id);
    if(old){check(old.fingerprint===fingerprint,'ID_CONFLICT');return {...old.receipt};}
    check(!log.paused,'PAUSED');
    check(log.entries.filter(e=>e.seatId===seatId&&e.receipt.windowId===log.window.windowId).length<128);
    const status=this.#apply(seatId,m),receipt={id:m.id,windowId:m.windowId,status};
    log.entries.push({seatId,fingerprint,receipt});
    this.#drain();return {...receipt};
  }
  tick(now:number){
    check(!this.#closed,'CLOSED');const log=this.#log;
    check(natural(now,Number.MAX_SAFE_INTEGER-420000)&&now>=log.now,'CLOCK_ORDER');
    if(log.paused)return;
    log.now=now;
    for(const p of log.window.participants.filter(x=>!x.locked&&x.deadline<=now).sort((a,b)=>a.deadline-b.deadline||compare(a.seatId,b.seatId))){
      let fallback=null;
      if(log.window.phase==='C5'){
        const original=log.facts.find(f=>f.windowId===log.window.windowId&&f.seatId===p.seatId&&f.kind==='offered')?.data as OriginalGroup|undefined;
        if(!original){log.paused=true;return;}
        if(original.cards){
          const reply=defaultReply({cards:original.cards,preset:original.preset,deadline:p.deadline});
          fallback={offerId:original.offer.offerId,cardId:reply?.cardId??null,optionId:reply?.optionId??null};
        }
      }
      this.#record('deadline',p.seatId,fallback,p.deadline);p.locked=true;
      if(log.window.phase==='W4')this.#takeover(p.seatId,p.deadline);
    }
    this.#drain();
  }
  #takeover(seatId:string,at:number){
    const log=this.#log,w=log.window;
    const claim=log.mandates.filter(m=>m.targetId===seatId&&!log.offline.includes(m.seatId)&&
      this.#seat(m.seatId).factionId===this.#seat(seatId).factionId)
      .map(m=>w.claims.find(c=>c.targetId===seatId&&c.seatId===m.seatId)).find(Boolean);
    this.#record('controllerChanged',seatId,{controllerId:claim?.seatId??null,source:claim?'claim':'auto'},at);
    // Proxy preferences name no targets. Bind them to the controlled seat's own
    // slots and wallet. No manual order means the kernel's free automatic path.
    const slots=w.slots.filter(x=>x.seatId===seatId);
    if(!claim||!slots[0]?.remaining){
      // W3 supplies no separate action-point grant for a defensive manoeuvre.
      // A maintain leaves the existing battle plan alone, never a paid hold.
      const trigger=log.offline.includes(seatId)?'disconnected':'timeout';
      const decisions=resolveTactics({seatId,weekIndex:this.#session.state.weekIndex,mode:'auto',trigger,
        weeklyActionsLeft:slots[0]?.remaining??0,slots:slots.map(({unitId},formationSlot)=>({unitId,seatId,formationSlot,
          sideWave:w.sideWave,active:true,actionPoints:0,options:[]}))});
      for(const decision of decisions){
        this.#record('automatic',seatId,{unitId:decision.unitId},at);
        this.#record('basicOrderFilled',seatId,{...decision,reason:trigger},at);
      }
      return;
    }
    for(const [n,slot] of slots.entries()){
      const order=parseIntent({kind:'act',domain:'tactics',action:'order',seatId,weekIndex:this.#session.state.weekIndex,
        intentId:`room.${w.windowId}.${n}`,sequence:n,args:{unitId:slot.unitId,targetUnitId:slot.targetUnitId,operation:claim.operation}});
      log.pending.push(order);
    }
  }
  #nextWave(sideWave:number){
    const s=this.#session;
    if(!s.script.domains?.includes('tactics'))return false;
    // Preview up to W3 on a disposable branch; never publish or retain a draft.
    const preview=advanceBy(enqueue(s,[...this.#log.pending].sort(byOrder),this.#digest),s.state.weekIndex%4===0?9:4,this.#digest);
    const {attacks,state}=battleWindow(preview.candidate!,sideWave,this.#digest),slots:Slot[]=[];
    for(const attack of attacks)for(const unitId of [attack.attackerUnitId,attack.targetUnitId]){
      if(waveOf(attack,unitId)!==sideWave)continue;
      const targetUnitId=unitId===attack.attackerUnitId?attack.targetUnitId:attack.attackerUnitId;
      const unit=state.units.find(u=>u.id===unitId)!;
      if(!unit.troopCount||!unit.morale)continue;
      const eligible=state.seats.filter(seat=>permitted(state,seat,unit,'attack'));
      const issuer=JSON.parse(attack.battleId)[0];
      const owner=eligible.find(seat=>seat.id===issuer)??eligible[0];
      if(owner&&owner.controller!=='ai')slots.push({seatId:owner.id,unitId,targetUnitId,
        remaining:state.remaining.find(r=>r.seatId===owner.id)?.points??0});
    }
    if(!slots.length)return false;
    slots.sort((a,b)=>compare(a.unitId,b.unitId));this.#open('W4',sideWave,slots);return true;
  }
  #preselect(){
    const s=this.#session;
    if(s.state.weekIndex%12!==0)return false;
    // W6 has been written. Keep only the original C5a groups from this private
    // C1..C5 branch, never its trial defaults or the candidate state.
    const trial=advanceBy(s,5,this.#digest).candidate!;
    const groups=originalGroups(trial.state,trial.events).filter(g=>this.seatIds.includes(g.offer.seatId));
    if(!groups.length)return false;
    this.#open('C5',0,[],groups);return true;
  }
  #verifyChoices(next:Session){
    const log=this.#log,w=log.window,events=next.commits.at(-1)!.events;
    const groups=originalGroups(next.state,events).filter(g=>this.seatIds.includes(g.offer.seatId));
    if(w.phase!=='C5'){check(!groups.length,'MISSING_ORIGINAL_GROUP');return;}
    const facts=log.facts.filter(f=>f.windowId===w.windowId);
    const originals=facts.filter(f=>f.kind==='offered').map(f=>f.data);
    check(canonical(originals)===canonical(groups.map(g=>({...g,deadline:w.participants.find(p=>p.seatId===g.offer.seatId)!.deadline}))),
      'ORIGINAL_GROUP_MISMATCH');
    for(const {offer:{offerId,seatId}} of groups){
      const locks=facts.filter(f=>f.seatId===seatId&&(f.kind==='answerLocked'||f.kind==='deadline'));
      const lock=locks[0];
      check(lock&&locks.length===1,'MISSING_LOCK');
      if(next.state.domains.life){
        const receipts=events.filter(e=>e.kind==='pathLocked'&&(e.data as Offer).offerId===offerId);
        check(receipts.length===1&&(receipts[0]!.data as {timeout:boolean}).timeout===(lock.kind==='deadline'),'LOCK_MISMATCH');
      }
      const chosen=events.filter(e=>e.kind==='pathChosen'&&(e.data as Offer).offerId===offerId);
      const answer=lock.data as {cardId:string|null;optionId?:string|null}|null;
      const path=chosen[0]?.data as {cardId:string;optionId?:string}|undefined;
      if(answer?.cardId===null)check(!chosen.length,'CHOICE_MISMATCH');
      else check(chosen.length===1&&(!answer||path?.cardId===answer.cardId&&(!answer.optionId||path.optionId===answer.optionId)),'CHOICE_MISMATCH');
    }
  }
  #publish(kind:'week'|'month'){
    const s=this.#session,digest=this.#digest;
    const orders=[...this.#log.pending].sort(byOrder);
    const base=kind==='week'?enqueue(s,orders,digest):this.#log.window.phase==='C5'?enqueueC5(s,orders,digest):s;
    const next=advanceBy(base,kind==='month'?6:s.state.weekIndex%4===0?12:7,digest);
    check(next.commits.length===s.commits.length+1&&next.commits.at(-1)?.kind===kind&&next.steps<=39000,'COMMIT_BOUNDARY');
    if(kind==='month')this.#verifyChoices(next);
    const changed=new Set(this.seatIds.filter(id=>!sameBinding(this.#seat(id),next.state.seats.find(x=>x.id===id)!)));
    const history=this.seatIds.map(id=>{
      const view=project(next,id);return {seq:next.commits.length,view,publicEventHash:digest(canonical(view))};
    });
    this.#write(kind); // injectable in-memory write barrier, before swapping the published head
    const log=this.#log;
    if(changed.size){
      log.history=log.history.filter(d=>!changed.has(d.view.seatId));
      log.entries=log.entries.filter(e=>!changed.has(e.seatId));
      log.mandates=log.mandates.filter(m=>!changed.has(m.seatId)&&!changed.has(m.targetId));
    }
    this.#session=next;log.history.push(...history);
  }
  #drain(){
    const log=this.#log;
    try{
      while(!log.paused&&log.window.participants.every(p=>p.locked)){
        const w=log.window;
        if(!log.closing){
          if(w.phase==='M2'){this.#open('M3');continue;}
          if(w.phase==='M3'){this.#open('W0');continue;}
          if(w.phase==='W0'||w.phase==='W4'){
            let opened=false;
            for(let n=w.sideWave+1;n<=2;n++)if(this.#nextWave(n)){opened=true;break;}
            if(opened)continue;
          }
          log.closing='week';
        }
        if(log.closing==='week'){
          this.#publish('week');log.pending=[];log.commitments=[];
          log.closing=this.#session.state.weekIndex%4===0?'month':null;
        }
        if(log.closing==='month'){
          // Stay on the month boundary while collecting or retrying C5 locks.
          if(log.window.phase!=='C5'&&this.#preselect())continue;
          this.#publish('month');log.pending=[];log.closing=null;
        }
        this.#open(this.#session.state.weekIndex%4===0?'M2':'W0');
      }
    }catch{log.paused=true;}
  }
  checkpoint():RoomArchive {
    const body={version:'room.2' as const,world:save(this.#session,this.#digest),journal:structuredClone(this.#log)};
    return deepFreeze({...body,checksum:this.#digest(canonical(body))});
  }
  close(){this.#closed=true;return this.checkpoint();}
  static restore(archive:RoomArchive,rules:CompiledRuleset,digest:Digest,write:Writer=()=>{}){
    const {checksum,...body}=archive;
    check(body.version==='room.2'&&digest(canonical(body))===checksum,'ROOM_ARCHIVE_MISMATCH');
    const s=restore(body.world,rules,digest),log=structuredClone(body.journal);
    check(!s.candidate,'ROOM_ARCHIVE_MISMATCH');
    for(const seat of s.state.seats.filter(x=>x.controller!=='ai')){
      const rows=log.history.filter(d=>d.view.seatId===seat.id);
      const start=s.commits.length-rows.length;
      check(start>=0&&(!s.commits.length||rows.length)&&rows.every((d,n)=>d.seq===start+n+1&&digest(canonical(d.view))===d.publicEventHash),
        'ROOM_ARCHIVE_MISMATCH');
    }
    // The journal, not a fresh timer, owns C5b. A durable lock always wins
    // over a stale participant flag; an incomplete original cannot be reopened.
    if(log.window.phase==='C5'){
      const {windowId,participants,offers}=log.window,week=s.state.weekIndex-1;
      const facts=log.facts.filter(f=>f.windowId===windowId);
      check(log.closing==='month'&&windowId===`C5.${week}`&&participants.length>0&&participants.length===offers.length&&
        new Set(participants.map(p=>p.seatId)).size===offers.length&&facts.filter(f=>f.kind==='offered').length===offers.length&&
        !s.script.intents.some(i=>i.weekIndex===week&&(i.kind==='choose'||i.kind==='act'&&i.domain==='life'&&i.action==='choose')),
        'ROOM_ARCHIVE_MISMATCH');
      enqueueC5(s,log.pending,digest);
      let answers=0;
      for(const p of participants){
        const own=facts.filter(f=>f.seatId===p.seatId);
        const original=own.find(f=>f.kind==='offered')?.data as (OriginalGroup & {deadline:number})|undefined;
        const offer=offers.find(o=>o.seatId===p.seatId);
        check(original&&offer&&canonical(original.offer)===canonical(offer)&&original.deadline===p.deadline&&
          (!s.state.domains.life||original.cards&&original.records&&original.rolls&&original.preset&&natural(original.deckIndex)),
          'ROOM_ARCHIVE_MISMATCH');
        const locks=own.filter(f=>f.kind==='answerLocked'||f.kind==='deadline'),lock=locks[0];
        check(locks.length<=1&&(lock?lock.at<=log.now:!p.locked&&log.now<p.deadline),'ROOM_ARCHIVE_MISMATCH');
        if(lock?.kind==='answerLocked'){
          const order=log.pending.find(i=>i.seatId===p.seatId);
          const answer=lock.data as {offerId:string;intentId:string;cardId:string};
          const cardId=order?.kind==='choose'?order.cardId:order?.kind==='act'?order.args.cardId:null;
          check(order&&lock.at<p.deadline&&answer.offerId===offer.offerId&&order.intentId===answer.intentId&&cardId===answer.cardId&&
            log.entries.some(e=>e.seatId===p.seatId&&e.receipt.windowId===windowId&&e.receipt.id===order.intentId&&
              e.receipt.status==='locked'&&e.fingerprint===digest(canonical({op:'answer',id:order.intentId,windowId,offerId:offer.offerId,order}))),
            'ROOM_ARCHIVE_MISMATCH');
          answers++;
        }else if(lock)check(lock.at===p.deadline,'ROOM_ARCHIVE_MISMATCH');
        p.locked=!!lock;
      }
      check(answers===log.pending.length,'ROOM_ARCHIVE_MISMATCH');
    }
    const room=new Room(s,log,digest,write);
    if(log.paused||log.window.phase==='C5'){log.paused=false;room.#drain();}
    return room;
  }
}
