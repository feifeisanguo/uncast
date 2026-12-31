import {advanceBy,createWorld,enqueue,project,projectEvents,type Session} from '../engine/core/kernel.ts';
import type {CompiledRuleset} from '../protocol/plugin.ts';
import type {Intent,Script} from '../protocol/model.ts';
import type {ReliefOrder,ReliefRecovery,ReliefRestart,ReliefView,WeekReport} from '../web/contract.ts';
import {digest} from './cli.ts';

const player='commander';
const teachingRole='ruler' as const;
const kernel={advanceBy,projectEvents};
export type ReliefEngine=typeof kernel;

export class ReliefFailure extends Error {
  constructor(readonly code:'INVALID_AMOUNT'|'ID_CONFLICT'|'WINDOW_CLOSED'|'ORDER_FROZEN'|'INTERNAL_ERROR'){
    super(code);
  }
  get status(){return this.code==='INVALID_AMOUNT'?400:this.code==='INTERNAL_ERROR'?500:409;}
}

// Parse the original fixture once at the host. Never mutate its seats or replay its orders.
function openWorld(source:Script,rules:CompiledRuleset):Session {
  const script=structuredClone(source);
  script.genesis.worldId=`relief-${crypto.randomUUID()}`;
  script.intents=[];
  const commander=script.genesis.seats.find(seat=>seat.id===player);
  if(!commander)throw Error('MISSING_COMMANDER');
  commander.role=teachingRole;
  return createWorld(script,rules,digest);
}

function record(value:unknown):value is Record<string,unknown> {
  return value!==null&&typeof value==='object'&&!Array.isArray(value);
}
function count(value:unknown):value is number {
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
}

// Only the issuer's receipt carries an intent reference. Transport rows are independent
// facts for this week and route, never matched to a request by quantity or due date.
function weekReport(week:number,intentId:string|null,events:unknown[],after:number):WeekReport {
  let order:WeekReport['order']|undefined=intentId===null?'maintain':undefined;
  let ration:Pick<WeekReport,'need'|'paid'>|undefined;
  let remaining:number|null=null;
  const dispatched:number[]=[],delivered:number[]=[];
  for(const [index,row] of events.entries()){
    if(!record(row)||row.seq!==after+index+1||row.seatId!==player||row.phase!=='W6'||row.weekIndex!==week-1||!record(row.data))
      throw Error('UNEXPECTED_PROJECTION');
    const d=row.data;
    switch(row.kind){
      case 'accepted':case 'rejected':
        if(order!==undefined||d.id!==intentId)throw Error('UNEXPECTED_RECEIPT');
        order=row.kind==='accepted'?'sent':'rejected';
        if(order==='sent'&&count(d.remaining))remaining=d.remaining;
        break;
      case 'dispatched':case 'delivered':
        if(d.fromCityId!=='A'||d.toCityId!=='C')break;
        if(!count(d.amount)||d.amount===0)throw Error('INVALID_QUANTITY');
        (row.kind==='dispatched'?dispatched:delivered).push(d.amount);
        break;
      case 'fed':
        if(d.cityId!=='C')break;
        if(ration||!count(d.need)||!count(d.paid)||d.paid>d.need)throw Error('INVALID_RATION');
        ration={need:d.need,paid:d.paid};
        break;
    }
  }
  if(!ration||!order||(order==='sent'&&!dispatched.length))throw Error('INCOMPLETE_WEEK');
  return {week,order,dispatched,delivered,...ration,remaining};
}

function snapshot(world:Session,reports:WeekReport[],closed=false):ReliefView {
  const {cities,units,weekIndex}=project(world,player);
  const unit=units.find(u=>u.id==='garrison'&&u.cityId==='C');
  const visible=cities.filter(c=>['A','B','C','D'].includes(c.id)).map(({id,grain})=>({id,grain}));
  const source=visible.find(c=>c.id==='A');
  if(weekIndex!==reports.length||!unit||!source||!visible.some(c=>c.id==='C'))throw Error('INCOMPLETE_VIEW');
  // The fourth W6 has no next order window, even before C6 succeeds.
  const frozen=weekIndex===4&&!closed;
  const maxAmount=closed||frozen?0:source.grain;
  return {
    identity:{role:teachingRole},
    duty:{kind:'supply',from:'A',to:'C',actions:closed||frozen?[]:maxAmount>0?['sendGrain','maintain']:['maintain']},
    windowId:crypto.randomUUID(),week:Math.min(4,weekIndex+1),closed,frozen,cities:visible,
    garrison:{troopCount:unit.troopCount,morale:unit.morale,deserted:unit.deserted},
    maxAmount,reports,
  };
}

interface OrderEntry {request:ReliefOrder;receipt:WeekReport|null}

// No asynchronous work between validating the window and recording its outcome.
export class ReliefSession {
  private world:Session;
  private published:ReliefView;
  private cursor=0;
  private readonly requests=new Map<string,OrderEntry>();
  private restartedFrom:string|null=null;
  private frozen:ReliefOrder|null=null;

  constructor(private readonly rules:CompiledRuleset,private readonly source:Script,
    private readonly engine:ReliefEngine=kernel){
    this.world=openWorld(source,rules);
    this.published=snapshot(this.world,[]);
  }

  view():ReliefView {return this.published;}

  private match({id,windowId,amount}:ReliefOrder){
    const prior=this.requests.get(id);
    if(prior&&(prior.request.windowId!==windowId||prior.request.amount!==amount))throw new ReliefFailure('ID_CONFLICT');
    return prior;
  }

  receipt(request:ReliefOrder|ReliefRestart):ReliefRecovery {
    const view=this.view();
    if('id' in request)return {view,receipt:this.match(request)?.receipt??null,restarted:false};
    return {view,receipt:null,restarted:this.restartedFrom===request.windowId};
  }

  order(request:ReliefOrder):ReliefView {
    const {id,windowId,amount}=request;
    if(this.match(request)){
      if(this.frozen?.id===id)throw new ReliefFailure('INTERNAL_ERROR');
      return this.view();
    }
    if(this.frozen)throw new ReliefFailure('ORDER_FROZEN');
    const {week,closed,duty,maxAmount,reports}=this.published;
    if(closed||windowId!==this.published.windowId)throw new ReliefFailure('WINDOW_CLOSED');
    if(amount===null){
      if(!duty.actions.includes('maintain'))throw new ReliefFailure('WINDOW_CLOSED');
    }else if(!duty.actions.includes('sendGrain')||!count(amount)||amount<1||amount>maxAmount){
      throw new ReliefFailure('INVALID_AMOUNT');
    }

    const orders:Intent[]=amount===null?[]:[{
      intentId:`order-${week}`,kind:'sendGrain',fromCityId:'A',toCityId:'C',amount,
      seatId:player,sequence:0,weekIndex:week-1,
    }];
    // Keep the original command locked even if enqueue, settlement or projection fails.
    this.frozen={...request};
    const entry:OrderEntry={request:this.frozen,receipt:null};
    this.requests.set(id,entry);
    try{
      const queued=enqueue(this.world,orders,digest);
      this.world=this.engine.advanceBy(queued,week===1?12:7,digest);
      const events=this.engine.projectEvents(this.world,player,this.cursor);
      // Contiguous seq alone cannot detect a truncated suffix. Only this seat's
      // published inbox is authoritative, including facts not shown in a report.
      const end=this.world.state.visibility.inboxes.find(box=>box.seatId===player)?.length;
      if(!count(end)||end!==this.cursor+events.length)throw Error('INCOMPLETE_PROJECTION');
      const report=weekReport(week,orders[0]?.intentId??null,events,this.cursor);
      this.published=snapshot(this.world,[...reports,report]);
      this.cursor=end;
      entry.receipt=report;
      if(week===4){
        // W6 is already committed. A failed C6 leaves that view and all four reports
        // readable, but does not open either another W0 or the restart window.
        this.world=this.engine.advanceBy(this.world,6,digest);
        this.published=snapshot(this.world,this.published.reports,true);
      }
      this.frozen=null;
      return this.view();
    }catch{
      this.published={...this.published,frozen:true,maxAmount:0,duty:{...this.published.duty,actions:[]}};
      throw new ReliefFailure('INTERNAL_ERROR');
    }
  }

  restart(windowId:string):ReliefView {
    if(this.frozen)throw new ReliefFailure('ORDER_FROZEN');
    if(!this.published.closed||this.published.windowId!==windowId)throw new ReliefFailure('WINDOW_CLOSED');
    const next=openWorld(this.source,this.rules);
    const view=snapshot(next,[]);
    this.world=next;
    this.published=view;
    this.cursor=0;
    this.requests.clear();
    this.restartedFrom=windowId;
    return view;
  }
}
