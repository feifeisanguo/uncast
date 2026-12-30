import {Database} from 'bun:sqlite';
import {createHash} from 'node:crypto';
import {canonical,deepFreeze} from '../engine/core/canonical.ts';
import {advance,createWorld,enqueue,project,projectEvents,schedule,version,type Commit,type Session} from '../engine/core/kernel.ts';
import {check} from '../engine/plugin-host/validation.ts';
import {migrate,participants,recompile,verifyApprovals,type Approval,type Migration,type SitePack} from '../engine/plugin-host/era.ts';
import type {PluginState} from '../engine/plugin-host/counters.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import type {Fact,Intent,Phase,Script} from '../protocol/model.ts';
import {signature} from '../protocol/actions.ts';
import {parsePluginJson} from './loader.ts';

const digest=(text:string)=>createHash('sha256').update(text,'utf8').digest('hex');
const hash=(data:unknown)=>digest(canonical(data));
type State=Session['state'];
interface GenesisRecord {
  kind:'genesis';format:1;kernel:string;genesisHash:string;script:Script;peers:string[];
  rules:CompiledRuleset;bundleHash:string;state:State;
}
interface Change {
  kind:'eraSeal'|'hotSwap';eraId:number;rules:CompiledRuleset;bundleHash:string;
  snapshot:{steps:number;commitHash:string;state:State};migration:Migration;
  legacy:PluginState;state:State;proposalHash:string;approvals:Approval[];
}
interface Settlement {
  kind:'settlement';eraId:number;bundleHash:string;commit:Commit;steps:number;
  queued:Intent[];inputs:{intents:Intent[];facts:Fact[]};rollRecords:Commit['events'];delta:Partial<State>;
}
type Entry=GenesisRecord|Change|Settlement;
interface Frame {parent:string|null;head:string;entry:Entry}
export interface Fault {phase:Phase|'transition';pluginId:string|null;reason:string;lastGoodCommit:string}
interface Pending {parent:string;bundleHash:string;queued:Intent[];phase:Phase;process:Commit['events'];fault:Fault|null}
interface Journal {frames:Frame[];pending:Pending|null}
// CAS compares the pending write as well as the committed head. One store per world.
export interface ArchiveStore {
  read():Journal;
  write(parent:string|null,expected:Pending|null,pending:Pending|null,frame:Frame|null):void;
}

function decode<T>(text:string):T {return parsePluginJson(text) as T;}
export class SQLiteStore implements ArchiveStore {
  readonly #db:Database;
  constructor(path:string,readonly readOnly=false) {
    this.#db=new Database(path,readOnly?{readonly:true}:{create:true});
    if(!readOnly)this.#db.exec(`PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS frames(seq INTEGER PRIMARY KEY, head TEXT UNIQUE NOT NULL, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tip(id INTEGER PRIMARY KEY CHECK(id=1),head TEXT,pending TEXT);
      INSERT OR IGNORE INTO tip(id) VALUES(1);`);
  }
  close(){this.#db.close();}
  // Do not retain transaction wrapper statements beyond close (notably on Windows).
  #atomic<T>(begin:'BEGIN'|'BEGIN IMMEDIATE',work:()=>T):T {
    this.#db.exec(begin);
    try {
      const result=work();
      this.#db.exec('COMMIT');
      return result;
    }catch(error){
      if(this.#db.inTransaction)this.#db.exec('ROLLBACK');
      throw error;
    }
  }
  #tip(){
    const row=this.#db.query<{head:string|null;pending:string|null},[]>('SELECT head,pending FROM tip WHERE id=1').get();
    check(row,'ARCHIVE_TIP_MISSING');return row;
  }
  read():Journal {
    return this.#atomic('BEGIN',()=>{
      const {head,pending}=this.#tip();
      const rows=this.#db.query<{head:string;payload:string},[]>('SELECT head,payload FROM frames ORDER BY seq').all();
      const frames=rows.map(row=>{
        const frame=decode<Frame>(row.payload);
        check(row.head===frame.head,'FRAME_MISMATCH');return frame;
      });
      check((frames.at(-1)?.head??null)===head,'ARCHIVE_TIP_MISMATCH');
      return {frames,pending:pending===null?null:decode<Pending>(pending)};
    });
  }
  write(parent:string|null,expected:Pending|null,pending:Pending|null,frame:Frame|null) {
    check(!this.readOnly,'READ_ONLY');
    this.#atomic('BEGIN IMMEDIATE',()=>{
      const tip=this.#tip();
      check(tip.head===parent && tip.pending===(expected?canonical(expected):null),'HEAD_CONFLICT');
      if(frame){
        check(frame.parent===parent && !pending,'ARCHIVE_PARENT');
        this.#db.run('INSERT INTO frames(head,payload) VALUES(?,?)',[frame.head,canonical(frame)]);
      }
      this.#db.run('UPDATE tip SET head=?,pending=? WHERE id=1',[frame?.head??parent,pending?canonical(pending):null]);
    });
  }
}

function wrap(parent:string|null,entry:Entry):Frame {
  return deepFreeze({parent,entry,head:hash({parent,entry})});
}
function checked(store:ArchiveStore):Journal {
  const journal=store.read();
  let parent:string|null=null;
  for(const {head,entry,parent:previous} of journal.frames){
    check(previous===parent && hash({parent,entry})===head,'ARCHIVE_MISMATCH');
    parent=head;
  }
  check(parent && journal.frames[0]?.entry.kind==='genesis','NO_GENESIS');
  check(!journal.pending || journal.pending.parent===parent,'PENDING_MISMATCH');
  return deepFreeze(journal);
}

// Inspection needs the data format, not any historical executable. Never a resumable Session.
export function review(store:ArchiveStore,index?:number) {
  const {frames}=checked(store);
  const end=index??frames.length-1;
  check(Number.isSafeInteger(end) && end>=0 && end<frames.length,'UNKNOWN_FRAME');
  let state=(frames[0]!.entry as GenesisRecord).state;
  for(const {entry} of frames.slice(1,end+1)) {
    if(entry.kind==='settlement') {
      state={...state,...entry.delta};
      check(hash(state)===entry.commit.stateHash,'DELTA_MISMATCH');
    }else state=entry.state;
  }
  return deepFreeze({...frames[end]!,state});
}

interface Active {
  session:Session;peers:string[];eraId:number;bundleHash:string;training:SitePack|null;lastSwitch:number;
}
function bundle(rules:CompiledRuleset,training:SitePack|null){return hash({kernel:version,rules,training});}
function genesis(script:unknown,source:CompiledRuleset,peers:readonly string[]) {
  const rules=recompile(source,digest),session=createWorld(script,rules,digest);
  const active:Active={session,peers:participants(peers),eraId:0,bundleHash:bundle(rules,null),training:null,lastSwitch:0};
  const entry:GenesisRecord={kind:'genesis',format:1,kernel:version,genesisHash:session.genesisHash,
    script:session.script,peers:active.peers,rules,bundleHash:active.bundleHash,state:session.state};
  return {active,entry};
}
function proposal(active:Active,parent:string,source:CompiledRuleset,plan:Migration) {
  const {session:s,peers}=active,last=s.commits.at(-1);
  check(!s.candidate && last?.kind==='month' && schedule[s.steps%schedule.length]==='M0','NOT_ERA_BOUNDARY');
  check(s.state.weekIndex-active.lastSwitch>=48,'ERA_COOLDOWN');
  check(hash(s.state)===last.stateHash,'SNAPSHOT_MISMATCH');
  const rules=recompile(source,digest);
  createWorld(s.script,rules,digest); // validate original profile, required hooks and coefficients; discard initial state
  for(const hook of ['W4.battle','W5.care'] as const) {
    if(s.rules.hooks[hook])check(rules.hooks[hook],'UNSUPPORTED_HOOK_REMOVAL');
  }
  const {kind,cities,pluginState,legacy,migration}=migrate(s.rules,rules,s.state,plan);
  const training=migration.training??active.training,bundleHash=bundle(rules,training);
  check(bundleHash!==active.bundleHash,'NO_CHANGE');
  const snapshot={steps:s.steps,commitHash:last.hash,state:s.state};
  const state={...s.state,cities,pluginState};
  const eraId=active.eraId+Number(kind==='eraSeal');
  const proposalHash=hash({parent,peers,kind,eraId,bundleHash,snapshot,migration,state,legacy});
  return {kind,eraId,rules,bundleHash,snapshot,migration,legacy,state,proposalHash,training};
}
function change(active:Active,parent:string,rules:CompiledRuleset,plan:Migration,votes:readonly Approval[]) {
  const {training,...candidate}=proposal(active,parent,rules,plan);
  const approvals=verifyApprovals(active.peers,votes,candidate.proposalHash,candidate.bundleHash);
  const entry:Change={...candidate,approvals};
  const session=deepFreeze({...active.session,state:entry.state,rules:entry.rules});
  return {active:{...active,session,eraId:entry.eraId,bundleHash:entry.bundleHash,training,lastSwitch:session.state.weekIndex},entry};
}

// enqueue validates against the current manifest's genesis. Across a switch only
// take back the normalized script; never replace the world's original genesis or state.
function lockOrders(s:Session,orders:readonly Intent[]) {
  if(!orders.length)return {draft:s,queued:[]};
  const {genesisHash}=createWorld(s.script,s.rules,digest);
  const {script}=enqueue({...s,genesisHash},orders,digest);
  const existing=new Set(s.script.intents.map(i=>canonical([i.seatId,i.intentId])));
  const queued=script.intents.filter(i=>!existing.has(canonical([i.seatId,i.intentId])));
  return {draft:deepFreeze({...s,script}),queued};
}
function settlement(active:Active,draft:Session,queued:Intent[]) {
  const session=advance(draft,digest),commit=session.commits.at(-1)!;
  const {state,script,steps}=session,month=commit.kind==='month';
  const intents=month?script.intents.filter(i=>(i.kind==='choose' || i.kind==='act' && signature(i).phase.startsWith('C')) &&
    i.weekIndex===state.weekIndex-1):draft.candidate!.orders;
  const facts=month?[]:script.facts.filter(f=>f.weekIndex===commit.period);
  check(hash(month?intents:{intents,facts})===commit.inputHash,'INPUT_MISMATCH');
  const delta=Object.fromEntries(Object.entries(state).filter(([k,v])=>{
    const before=active.session.state[k as keyof State];
    return before!==v && (before===undefined || canonical(before)!==canonical(v));
  }));
  check(hash({...active.session.state,...delta})===commit.stateHash,'DELTA_MISMATCH');
  const rollRecords=commit.events.filter(e=>['weatherObserved','strategyRoll','marketRolled'].includes(e.kind));
  const entry:Settlement={kind:'settlement',eraId:active.eraId,bundleHash:active.bundleHash,commit,steps,queued,inputs:{intents,facts},rollRecords,delta};
  return {active:{...active,session},entry};
}
const phaseOf=(s:Session)=>schedule[s.steps%schedule.length]!;
function closing(s:Session){return phaseOf(s)==='W6' || phaseOf(s)==='C6';}

function replay(journal:Journal):Active {
  const root=journal.frames[0]!.entry as GenesisRecord;
  check(root.kernel===version && root.format===1,'HISTORICAL_IMPLEMENTATION_MISSING');
  const first=genesis(root.script,root.rules,root.peers);
  check(canonical(first.entry)===canonical(root),'GENESIS_MISMATCH');
  let active=first.active;
  for(const {entry,parent} of journal.frames.slice(1)) {
    check(entry.kind!=='genesis','DUPLICATE_GENESIS');
    let result;
    if(entry.kind==='settlement') {
      let {draft,queued}=lockOrders(active.session,entry.queued);
      while(!closing(draft))draft=advance(draft,digest);
      result=settlement(active,draft,queued);
    }else result=change(active,parent!,entry.rules,entry.migration,entry.approvals);
    check(canonical(entry)===canonical(result.entry),'REPLAY_MISMATCH');
    active=result.active;
  }
  return active;
}

export interface Receipt {head:string;commitHash:string;eraId:number;kind:Commit['kind'];period:number}
function receipt(frame:Frame):Receipt {
  const {head,entry}=frame;
  check(entry.kind==='settlement','NOT_SETTLEMENT');
  return {head,commitHash:entry.commit.hash,eraId:entry.eraId,kind:entry.commit.kind,period:entry.commit.period};
}
function lastCommit(s:Session){return s.commits.at(-1)?.hash??s.genesisHash;}
function fault(s:Session,phase:Fault['phase'],error:unknown):Fault {
  const reason=error instanceof Error?error.message:String(error);
  const pluginId=/^DOMAIN_STEP:([^:]+):/.exec(reason)?.[1]??null;
  return deepFreeze({phase,reason,pluginId,lastGoodCommit:lastCommit(s)});
}

// One command advances to exactly one boundary. No external Session, mutable script,
// replacement reducer, or caller-supplied candidate ever enters a retry.
export class Archive {
  #active:Active;
  #head:string;
  #pending:Pending|null;
  #fault:Fault|null;
  #queued:Intent[]=[];
  #attemptedHead:string|null=null;
  // Not published until storage acknowledges this exact head, including a lost ACK retry.
  #attemptedHistory:Pick<Session,'history'|'pathArchive'>|null=null;
  readonly #store:ArchiveStore;
  private constructor(store:ArchiveStore,active:Active,head:string,pending:Pending|null){
    this.#store=store;this.#active=active;this.#head=head;this.#pending=pending;
    this.#queued=pending?.queued??[];
    this.#fault=pending?pending.fault??fault(active.session,pending.phase,'INTERRUPTED'):null;
  }
  static create(store:ArchiveStore,script:unknown,rules:CompiledRuleset,peers:readonly string[]) {
    const {entry,active}=genesis(script,rules,peers),frame=wrap(null,entry);
    store.write(null,null,null,frame);
    return new Archive(store,active,frame.head,null);
  }
  static recover(store:ArchiveStore) {
    const journal=checked(store),active=replay(journal);
    check(!journal.pending || journal.pending.bundleHash===active.bundleHash,'PENDING_VERSION_MISMATCH');
    return new Archive(store,active,journal.frames.at(-1)!.head,journal.pending);
  }
  get head(){return this.#head;}
  get failure(){return this.#fault;}
  get eraId(){return this.#active.eraId;}
  get bundleHash(){return this.#active.bundleHash;}
  get committed(){return this.#active.session.state;}
  get commits(){return this.#active.session.commits;}
  project(seatId:string){return project(this.#active.session,seatId);}
  projectEvents(seatId:string,after=0){return projectEvents(this.#active.session,seatId,after);}
  #ready(parent:string){
    check(parent===this.#head,'HEAD_CONFLICT');
    check(!this.#fault,'FROZEN');
  }
  propose(parent:string,rules:CompiledRuleset,plan:Migration){
    this.#ready(parent);
    const {kind,proposalHash,bundleHash}=proposal(this.#active,parent,rules,plan);
    return {kind,proposalHash,bundleHash};
  }
  transition(parent:string,rules:CompiledRuleset,plan:Migration,votes:readonly Approval[]) {
    this.#ready(parent);
    const {active,entry}=change(this.#active,parent,rules,plan,votes),frame=wrap(parent,entry);
    try{this.#store.write(parent,null,null,frame);}
    catch(error){this.#fault=fault(this.#active.session,'transition',error);throw error;}
    this.#head=frame.head;this.#active=active;
    return {kind:entry.kind,head:this.#head,eraId:entry.eraId,bundleHash:entry.bundleHash};
  }
  // Recover an already durable receipt without running even one phase again.
  resend(parent:string):Receipt {
    const frame=checked(this.#store).frames.find(x=>x.parent===parent);
    check(frame,'NO_RECEIPT');return receipt(frame);
  }
  commit(parent:string,orders:readonly Intent[]=[]):Receipt {
    this.#ready(parent);
    const {draft,queued}=lockOrders(this.#active.session,orders);
    this.#queued=queued;
    return this.#settle(draft);
  }
  retry(parent:string):Receipt {
    check(this.#fault && this.#head===parent && this.#fault.phase!=='transition','NOT_RETRYABLE');
    const journal=checked(this.#store),last=journal.frames.at(-1)!;
    const {draft,queued}=lockOrders(this.#active.session,this.#queued);
    check(canonical(queued)===canonical(this.#queued),'INPUT_MISMATCH');
    if(last.head!==parent) {
      check(last.head===this.#attemptedHead && last.parent===parent && last.entry.kind==='settlement','HEAD_CONFLICT');
      // An adapter may have thrown after COMMIT. Do not execute a second settlement.
      const durable=last.entry,s=draft,state={...s.state,...durable.delta};
      check(durable.commit.prevHash===lastCommit(s) && durable.bundleHash===this.bundleHash &&
        hash(state)===durable.commit.stateHash,'RECEIPT_MISMATCH');
      const history=this.#attemptedHistory;
      check(history!==null,'RECEIPT_MISMATCH');
      const session=deepFreeze({...s,state,...history,steps:durable.steps,commits:[...s.commits,durable.commit]});
      this.#attemptedHistory=null;
      this.#active={...this.#active,session};this.#head=last.head;this.#pending=null;this.#fault=null;
      return receipt(last);
    }
    check(canonical(journal.pending)===canonical(this.#pending),'HEAD_CONFLICT');
    return this.#settle(draft);
  }
  #checkpoint(next:Pending) {
    this.#store.write(this.#head,this.#pending,deepFreeze(next),null);
    this.#pending=next;
  }
  #settle(draft:Session):Receipt {
    const parent=this.#head,bundleHash=this.bundleHash,queued=this.#queued;
    this.#attemptedHead=null;this.#attemptedHistory=null;
    try {
      if(!this.#pending)this.#checkpoint({parent,bundleHash,queued,phase:phaseOf(draft),process:[],fault:null});
      while(!closing(draft))draft=advance(draft,digest);
      // The window is locked. Preserve C5 offers/replies and W5 roll records
      // before trying to seal; a deterministic retry must reproduce these exact facts.
      const process=draft.candidate!.events,phase=phaseOf(draft);
      const prior=this.#pending!.process;
      check(canonical(process.slice(0,prior.length))===canonical(prior),'PROCESS_MISMATCH');
      this.#checkpoint({parent,bundleHash,queued,phase,process,fault:null});
      const {active,entry}=settlement(this.#active,draft,queued),frame=wrap(parent,entry);
      this.#attemptedHead=frame.head;
      this.#attemptedHistory={history:active.session.history,pathArchive:active.session.pathArchive};
      this.#store.write(parent,this.#pending,null,frame);
      this.#attemptedHistory=null;
      this.#active=active;this.#head=frame.head;this.#pending=null;this.#fault=null;
      return receipt(frame);
    }catch(error){
      const phase=phaseOf(draft);
      this.#fault=fault(this.#active.session,phase,error);
      const process=draft.candidate?.events??[],prior=this.#pending?.process??[];
      // A failed log write cannot make the candidate visible or replace a known prefix.
      try{this.#checkpoint({parent,bundleHash,queued,phase,process:prior.length?prior:process,fault:this.#fault});}
      catch{/* durable marker (if any) stays authoritative; CAS again on recovery */}
      throw error;
    }
  }
}
