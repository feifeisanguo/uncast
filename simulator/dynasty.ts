import { randomBytes } from 'node:crypto';
import { Room, monthCommitment } from '../engine/core/room.ts';
import { saveVersion } from '../web/campaign.ts';
import { canonical, compare } from '../engine/core/canonical.ts';
import type { Intent } from '../protocol/model.ts';
import type { Front, PickOrder } from '../web/campaign.ts';
import { registerOf } from '../engine/plugin-host/register.ts';
import { loadRuleset } from './loader.ts';
import { digest } from './cli.ts';
import { chronicle } from './chronicle.ts';
import { careerRoster } from './dynasty/career.ts';
import { navyReport } from './dynasty/navy.ts';
import { desk, type Catalog } from './dynasty/orders.ts';
import { currentNames, historyReport } from './dynasty/history.ts';
import { mentorReport } from './dynasty/mentorship.ts';
import { worksReport } from './dynasty/works.ts';
import { finished, report } from './dynasty/report.ts';

const prompts={M2:'月初 · 调方针、募兵或提议停战。锁令后再下首周军令。',M3:'月令已封，等待揭示。',W0:'周令 · 选择军队出征，或整军调粮。留出行动点可手动指挥。',W4:'战术 · 手令优先，无手令沿用有效方针，否则维持。',C5:'季末 · 选择本人的命途，封账后生效。'};
const phases={M2:'month',M3:'waiting',W0:'week',W4:'battle',C5:'choice'} as const;

// Network-independent host. The web UI can submit only the handles offered by
// the current authorized desk. The collector owns all deadlines and side waves.
export async function loadDynasty(root:string,preset='yellow'){
  const rules=await loadRuleset(root,preset,digest);
  const {atlas,units,script:scenario}=chronicle(rules,[]);
  const catalog:Catalog={atlas,...(rules.era?{deadline:rules.era.months}:{}),names:new Map(units.map(x=>[x.id,x.name])),gameplay:rules.gameplay!};
  const people=registerOf(rules);
  type Turn={window:string;orders:PickOrder[]};
  function start(seats:string[],multiplayer:boolean,now:number){
    const players=[...seats].sort(compare);
    const {script}=chronicle(rules,players);
    const room=Room.create(script,rules,digest,multiplayer?now:0);
    return host(room,players,multiplayer,[]);
  }
  function host(room:Room,players:string[],multiplayer:boolean,turns:Turn[]){
    const sealed=new Map<string,{nonce:string;orders:Intent[]}>();
    const locked=new Map<string,string>(turns.map(t=>[canonical([players[0],t.window]),canonical(t.orders)]));
    let ended=false;
    // Single player has no wall-clock deadline. Multiplayer clock facts enter
    // only through the room, and deadline wins over an equal-time operation.
    function sync(at:number){
      if(ended)return;
      room.tick(at);
      // The host escrows month orders, not just their hashes. Only reveal after
      // ALL participating commitments lock or time out, never from the client.
      for(const id of players){
        const draft=sealed.get(id);
        if(!draft)continue;
        const w=room.current(id).window;
        if(w?.phase==='M2')continue;
        if(w?.phase==='M3'&&!w.locked)room.receive(id,{op:'reveal',id:`reveal.${w.windowId}`,windowId:w.windowId,...draft},at);
        sealed.delete(id);
      }
    }
    function read(seat:string,time:number){
      const at=multiplayer?time:0;
      sync(at);
      const {window:w,status,seq}=room.current(seat),b=room.briefing(seat);
      ended=finished(b);
      const paused=status==='paused';
      const local=rules.era?{...catalog,names:currentNames(b,people,catalog.names)}:catalog;
      const active=!ended&&!paused&&w&&!w.locked&&w.phase!=='M3'?desk(b,local,w):null;
      const phase=ended?'end':paused?'paused':!w||w.locked?'waiting':phases[w.phase];
      const prompt=ended?'战局已封。':paused?'权威结算暂停，保留上一提交。':phase==='waiting'?'等待其他席位，不必重复锁令。':
        `${prompts[w!.phase]}${w?.phase==='W4'?` 第 ${w.sideWave} 方次 · 可用 ${w.slots?.[0]?.remaining??0} 点`:''}`;
      const history=historyReport(b,people),mentoring=mentorReport(b);
      const {career,household,bonds}=b.view.domains.life as Pick<Front,'career'|'household'|'bonds'>;
      const front:Front={...report(b,local,history.history,mentoring.mentorship),
        ...(career?{career}:{}),...(household?{household}:{}),...(bonds?{bonds}:{}),...navyReport(b),...history,...worksReport(b),...mentoring,...(phase==='battle'?{battles:active!.battles}:{}),phase,prompt,week:b.view.weekIndex-Number(w?.phase==='C5'),seq,
        window:w?.windowId??`wait.${seq}`,locked:!active,limit:active?.limit??0,choices:active?.choices??[],
        seconds:w&&multiplayer&&!ended&&!paused?Math.max(0,Math.ceil((w.deadline-at)/1000)):0};
      if(career&&!career.ruling){
        front.objective=`${career.name} · ${career.role} · 个人生涯，不授予所在城公库与势力军权。`;
        if(phase==='month')front.prompt='月初 · 核对本月事务，确认后进入个人周令。';
        if(phase==='week')front.prompt='周令 · 在「人生」选择这周的去向。';
      }
      return {front,active,w,at};
    }
    function view(seat:string,time:number){return read(seat,time).front;}
    function lock(seat:string,window:string,picks:PickOrder[],time:number){
      const {front,active,w,at}=read(seat,time);
      const key=canonical([seat,window]),fingerprint=canonical(picks);
      if(locked.has(key)){
        if(locked.get(key)!==fingerprint)throw Error('ID_CONFLICT');
        return front;
      }
      if(!active||!w||w.windowId!==window)throw Error('WINDOW_CLOSED');
      const orders=active.compile(picks);
      const base={id:`lock.${window}`,windowId:window};
      if(w.phase==='M2'){
        // Solo reveals immediately to itself. Reproduce its receipts without
        // exporting escrow secrets. Multiplayer commitments always stay random.
        const nonce=multiplayer?randomBytes(24).toString('hex'):digest(canonical([saveVersion,seat,window]));
        const hash=monthCommitment(scenario.genesis.worldId,front.week,seat,nonce,orders,digest);
        room.receive(seat,{...base,op:'commit',hash},at);
        sealed.set(seat,{nonce,orders});
      }else if(w.phase==='C5'){
        const order=orders[0]!;
        const result=room.receive(seat,{...base,op:'answer',id:order.intentId,offerId:w.offer!.offerId,order},at);
        if(result.status!=='locked')throw Error('INVALID_CHOICE');
      }else room.receive(seat,{...base,op:'submit',orders},at);
      locked.set(key,fingerprint);
      const next=view(seat,time);
      if(!multiplayer)turns.push({window,orders:structuredClone(picks)});
      return next;
    }
    function save(name='玩家'){
      if(multiplayer||players.length!==1||sealed.size||room.paused)throw Error('NOT_SOLO');
      const seat=players[0]!,w=room.current(seat).window;
      if(!w||w.locked||w.phase==='M3')throw Error('UNCONFIRMED');
      const body={version:saveVersion,historical:!!rules.era,seat,name,archive:room.checkpoint(),turns:structuredClone(turns)};
      return {...body,checksum:digest(canonical(body))};
    }
    return {view,lock,save};
  }
  function restore(raw:unknown){
    const {checksum,...body}=raw as ReturnType<ReturnType<typeof start>['save']>;
    const {version,historical,seat,name,archive,turns}=body;
    if(version!==saveVersion||historical!==!!rules.era||archive.version!=='room.2'||
      archive.world.manifestHash!==rules.manifestHash||canonical(archive.world.lock)!==canonical(rules.lock))
      throw Error('RULESET_MISMATCH');
    if(!Array.isArray(turns)||archive.journal.paused||digest(canonical(body))!==checksum)throw Error('INVALID_SAVE');
    // Room.restore replays the world, but trusts parts of the host journal.
    // Rebuild that journal from authorized picks, never from uploaded windows,
    // pending intents, permissions or views. Compare the entire file, including keys.
    const replay=start([seat],false,0);
    let front=replay.view(seat,0);
    for(const {window,orders} of turns){
      if(front.window!==window||!Array.isArray(orders)||orders.length>32)throw Error('INVALID_SAVE');
      const picks=orders.map(({id,amount})=>amount===undefined?{id}:{id,amount});
      front=replay.lock(seat,window,picks,0);
    }
    if(replay.save(name).checksum!==checksum)throw Error('INVALID_SAVE');
    const room=Room.restore(archive,rules,digest);
    return host(room,[seat],false,structuredClone(turns));
  }
  return {atlas,people:rules.era?[]:people,...(rules.era?{careers:careerRoster(rules)}:{}),start,restore};
}
