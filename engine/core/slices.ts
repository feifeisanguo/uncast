import type {Action,Frame,Notice} from '../../protocol/domain.ts';
import type {Phase} from '../../protocol/model.ts';

// Trusted reducers only. These lists are the host's grant, not a package's self-declaration.
// Never spread a Snapshot here: it also contains the seed, private domains and seat inboxes.
const reads={
  economy:['cities','seats','controls','roads','units','rosters','letters','randomProfile'],
  intel:['cities','seats','controls','roads','units','letters','randomProfile','worldId'],
  life:['cities','seats','controls','roads','units','rosters','remaining','randomProfile'],
  politics:['cities','seats','controls','roads','units','letters','remaining'],
  registry:['cities','units','rosters','controls','roads'],
  tactics:['cities','units','rosters','seats','controls','roads','borders'],
  treaties:['cities','units','seats','controls','roads','worldId'],
  war:['cities','units','rosters','seats','controls','roads','borders','randomProfile'],
} satisfies Record<string,(keyof Frame)[]>;
const subscriptions:Record<keyof typeof reads,readonly string[]>={
  economy:['careerPaid','populationFlowVerified','recoveryOrdered','techMaterial','spyResolved','marketRolled','governed','controlSettled',
    'mustered','privateRecruited','serviceMoved','deliveryAccepted','custodyExchanged','rejoined','trained','rested','dispatched',
    'delivered','produced','fed','stockLost','stockReserved','stockReleased','payrollVerified','battleResolved','battleRound','unitExited'],
  intel:['incidentOpened','evidenceFrozen','falseReportFiled','diversionPosted','paymentPosted','payrollVerified','governed'],
  life:['strategyRoll','pathDeadline','successionEligible','battleRound','battleResolved','lifeSuspensionChanged','meritPosted','seasonFactConfirmed','cityContested',
    'fed','delivered','mustered','controlSettled','trained','mentorshipStarted','mentorshipCompleted','mentorshipInterrupted',
    'generalAppointed','ministerAppointed','ministerDismissed','unitExited','forceAdmitted','careerPaid','lifeArchived','successionResolved','gearEquipped','fleetTransferred','cityTaken'],
  politics:['meritConfirmed','meritPosted','chargeConfirmed','outcomeConfirmed','governed'],
  tactics:['battleResolved','battleRound','battleEnded','unitExited'],
  treaties:['battleResolved','battleRound','forceAdmitted','roadChanged'],
  war:['fed'],registry:[]
};
export function domainNotices(id:string,events:readonly Notice[]){
  const kinds=subscriptions[id as keyof typeof reads];
  return events.filter(e=>kinds.includes(e.kind));
}
const grants={
  apply:reads,
  init:{economy:['cities','seats','controls','roads'],intel:['seats'],life:['cities','seats'],politics:['cities','seats','controls'],
    registry:[],tactics:[],treaties:[],war:[]},
  view:{economy:['cities','controls','units','seats','roads'],intel:['cities','seats','controls'],life:['seats'],politics:['cities','controls','letters','remaining'],
    registry:['cities','units','controls'],tactics:['cities','units','controls'],treaties:[],war:['cities','units','controls']}
} satisfies Record<string,Record<keyof typeof reads,(keyof Frame)[]>>;
export function domainFrame(source:Frame,id:string,mode:keyof typeof grants='apply'):Frame {
  const fields=grants[mode][id as keyof typeof reads];
  if(!fields||!Object.hasOwn(reads,id))throw Error('UNKNOWN_DOMAIN:'+id);
  const slice:Partial<Frame>={};
  for(const key of fields)if(Object.hasOwn(source,key))Object.assign(slice,{[key]:source[key]});
  // A missing grant must not silently behave like an empty world.
  return Object.freeze(slice) as Frame;
}

// Each attempt owns a sparse write set. Array membership and row updates are
// separate: split/merge replace rows, founding appends, reinforcement edits cohorts.
export function openDraft(base:Frame,phase:Phase){
  const patch:Partial<Frame>={};
  const world:Frame={worldId:base.worldId,worldSeed:base.worldSeed,randomProfile:base.randomProfile,weekIndex:base.weekIndex,
    cities:base.cities,units:base.units,roads:base.roads,seats:base.seats,rosters:base.rosters,controls:base.controls,
    letters:base.letters,remaining:base.remaining,...(base.borders?{borders:base.borders}:{})};
  function own<K extends keyof Frame>(key:K,copy:(value:Frame[K])=>Frame[K]){
    if(!Object.hasOwn(patch,key))patch[key]=world[key]=copy(base[key]);
  }
  const letters=()=>own('letters',v=>({...v}));
  // Only C1 ownership changes can edit multiple existing city rows in place.
  const cities=()=>own('cities',v=>phase==='C1'?v.map(row=>({...row})):v.slice());
  const controls=()=>own('controls',v=>v.map(row=>({...row})));
  const seats=()=>own('seats',v=>v.map(row=>({...row})));
  const wallets=()=>own('remaining',v=>v.map(row=>({...row})));
  function prepare(id:string,order:Action|null){
    const action=order?.action;
    switch(id){
      case 'economy':
        if(action==='policy')letters();
        if(phase==='C2'||action==='naval'||action==='pay'||action==='fundBank'||action==='borrow'||action==='equip')cities();
        break;
      case 'intel':if(action==='inquire'&&order?.args.method==='open')letters();break;
      case 'registry':
        if(!order)break;
        own('units',v=>v.slice());own('rosters',v=>v.slice());
        if(action==='retire')cities();
        break;
      case 'politics':
        if(phase==='M0')letters();
        if(phase==='W0')seats();
        break;
      case 'life':
        if(action==='recruit')cities();
        if(order)break;
        if(phase==='M0'||phase==='W0'||phase==='W1'||phase==='C1')seats();
        if(phase==='W0'||phase==='C1')wallets();
        if(phase==='C1'){
          cities();controls();own('units',v=>v.slice());own('rosters',v=>v.slice());
        }
        break;
      case 'treaties':
        if(action==='deliver'||phase==='C1')cities();
        if(phase==='C1')controls();
        break;
      case 'war':
        if(!order&&(phase==='W1'||phase==='W3'))own('units',v=>v.slice());
        if(!order&&phase==='W3')own('rosters',v=>v.slice());
        break;
    }
    return domainFrame(world,id);
  }
  function charge(seatId:string,cost:number){
    if(cost&&!patch.remaining)own('remaining',v=>v.map(row=>row.seatId===seatId?{...row}:row));
    const wallet=world.remaining.find(row=>row.seatId===seatId);
    if(wallet&&cost)wallet.points-=cost;
    return wallet?.points??0;
  }
  return {world,prepare,charge,commit(){Object.assign(base,patch);}};
}
