import { observe, logisticsRoute } from './front.ts';
import { project, projectEvents, type Session } from './kernel.ts';
import { rest } from '../rules/recovery.ts';
import { train } from '../rules/service.ts';
import { reserveMusters } from '../rules/muster.ts';
import { compare } from './canonical.ts';
import { officerArts } from '../rules/mentorship.ts';
import type { LifeState } from '../rules/life.ts';

// A host-side read model, not a network response. Use the same W6/C6 head and
// border contact grant as the AI. In particular, do not expose enemy unit rows,
// map-wide military transfers, command queues or tactical previews.
export function briefing(session:Session, seatId:string) {
  const s=session.state, seat=s.seats.find(x=>x.id===seatId);
  const career=(s.domains.life as LifeState|undefined)?.career?.seatId===seatId;
  if(!seat || seat.controller!=='human' || seat.role!=='ruler'&&!career)throw Error('NOT_AUTHORIZED');
  const view=project(session,seatId);
  const personal=career&&seat.role!=='ruler';
  if(personal){
    // Before the first M0 a genesis binding can still name the posting's
    // owner. Do not forward any faction-derived read models to this seat.
    view.domains={life:view.domains.life,war:{transits:[],fronts:[],sieges:[],campaigns:[]},
      tactics:{commands:[],reports:[],templates:[],templateLimit:0},economy:{policies:[]}};
    view.court={agreements:[]};
  }
  const own=new Set(view.units.map(u=>u.id));
  const sites=new Set(view.cities.map(c=>c.id));
  const observed=observe(s,seat,[]);
  const contacts=observed.contacts.filter(t=>!s.pendingAccess.includes(t.cityId));
  const borders=observed.borders.filter(b=>sites.has(b.fromCityId)||sites.has(b.toCityId));
  const controls=s.controls.map(c=>{
    const nearby=contacts.some(t=>t.cityId===c.cityId);
    const involved=!personal&&[c.militaryControlId,c.legalOwnerId].includes(seat.factionId);
    return {cityId:c.cityId,owner:c.legalOwnerId,administration:c.administrationId,
      military:involved||nearby?c.militaryControlId:''};
  });
  const units=view.units.map(u=>{
    const roster=s.rosters.find(r=>r.unitId===u.id)!;
    const city=view.cities.find(c=>c.id===u.cityId);
    const siege=s.assaults.find(a=>a.attackerUnitId===u.id);
    const target=siege?s.units.find(x=>x.id===siege.targetUnitId)?.cityId:undefined;
    const active=s.encounters.some(e=>e.attackerUnitId===u.id||e.targetUnitId===u.id);
    const locked=observed.lockedUnitIds.includes(u.id);
    const connected=city&&!locked&&logisticsRoute(s,seat.factionId,city.capitalId,city.id);
    const canTrain=connected?train(u,roster,city!,city!.gold):null;
    const canRest=connected?rest(u,city!.gold):null;
    const wounded=roster.cohorts.filter(c=>c.status==='wounded').reduce((sum,c)=>sum+c.troopCount,0);
    const life=s.domains.life as LifeState|undefined;
    const posting=life?.era?.commanders.find(p=>p.unitId===u.id)?.personId;
    const arts=posting&&life?.mentorship?officerArts(life.mentorship,posting,roster.troopType):undefined;
    return {unit:u,type:roster.troopType,dead:roster.dead,wounded,active,locked,...(arts?{arts}:{}),
      assault:target?{cityId:target,round:siege!.round}:null,
      care:!!connected&&observed.recoverableUnitIds.includes(u.id),
      train:canTrain?.paid,rest:canRest?.paid};
  });
  // A display quote, not a reservation. M4 repeats the full check after the
  // new policy, available letters, competing expenses and locks become known.
  const muster=(unitId:string)=>{
    const unit=view.units.find(u=>u.id===unitId);
    const city=view.cities.find(c=>c.id===unit?.cityId);
    if(!unit||!city||!own.has(unit.id)||!unit.troopCount||observed.lockedUnitIds.includes(unitId))return 0;
    let lo=0,hi=city.populationPersons??0;
    while(lo<hi){
      const amount=Math.ceil((lo+hi)/2);
      const ok=reserveMusters(s,s.rosters,[{kind:'recruit',seatId,intentId:'quote',weekIndex:s.weekIndex,sequence:0,unitId,amount}],
        {[city.id]:1},[],session.rules.gameplay?.policy).locks.length;
      if(ok)lo=amount;else hi=amount-1;
    }
    return lo;
  };
  const route=(from:string,to:string)=>sites.has(from)&&sites.has(to)?logisticsRoute(s,seat.factionId,from,to):null;
  // ROUTE-001 / VIEW-001: verify the winner, never reroute around a redacted hop.
  // For a fresh domestic march, war uses the same open roads, passage check,
  // findRoute tie-break and domestic preference as logistics. No partial edge.
  function quote(from:string,to:string){
    if(from===to)return;
    const chosen=route(from,to);
    if(!chosen)return;
    const {path,cost}=chosen;
    // Preserve an existing order handle without disclosing even a partial path or cost.
    if(!path.every(id=>sites.has(id)))return {};
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i];
      if(!observed.roads.some(r=>r.open&&(r.from===a&&r.to===b||r.from===b&&r.to===a)))return {};
    }
    return {itinerary:{cities:path,weeks:cost}};
  }
  const inbox=s.visibility.inboxes.find(x=>x.seatId===seatId);
  const events=projectEvents(session,seatId,Math.max(0,(inbox?.length??0)-400));
  return {view,units,controls,contacts,borders,muster,events,limit:seat.weeklyActionLimit,
    peace:[...observed.peaceFactionIds].sort(compare),
    quote,route:(from:string,to:string)=>route(from,to)?.cost};
}
export type Briefing=ReturnType<typeof briefing>;
