import type {Cohort,Roster,Unit} from '../../protocol/model.ts';
import {canonical,compare} from '../core/canonical.ts';
import {allocateBattleHits,verifyRoster} from './roster.ts';

// Largest remainder, with ties in caller order (pool priority or original batch ID).
// For batch rows total <= sum(weights), so even a rounded-up share fits its weight.
function apportion(total:number,weights:number[]):number[]{
  if(!total)return weights.map(()=>0);
  const den=weights.reduce((sum,n)=>sum+BigInt(n),0n);
  const products=weights.map(n=>BigInt(total)*BigInt(n));
  const shares=products.map(n=>Number(n/den));
  const extra=total-shares.reduce((sum,n)=>sum+n,0);
  const ranked=products.map((n,i)=>({i,rem:n%den}))
    .sort((a,b)=>a.rem===b.rem?a.i-b.i:a.rem>b.rem?-1:1);
  for(const {i} of ranked.slice(0,extra))shares[i]=shares[i]!+1;
  return shares;
}

// BTL-011/014: W4 supplies the single resolved hit and a valid receiver. Exit
// consumes all active troops, including on a miss; the caller owns credit and custody.
export function pursueExit(unit:Unit,roster:Roster,loss:number,battleId:string,captorUnitId:string,weights?:ReadonlyMap<Roster['troopType'],bigint>):{
  unit:Unit;roster:Roster;captured:number;dead:number;wounded:number;routed:number;affected:string[];
}{
  verifyRoster(unit,roster);
  if(unit.morale!==0||!unit.troopCount)throw Error('INVALID_PURSUIT_TARGET');
  if(!Number.isSafeInteger(loss)||loss<0)throw Error('CASUALTY_ALLOCATION');
  const hit=Math.min(loss,unit.troopCount),routed=unit.troopCount-hit;
  const pools=apportion(hit,[300,500,200]);
  const dead=pools[0]!,wounded=pools[1]!,captured=pools[2]!;
  const active=roster.cohorts.filter(c=>c.status==='active').sort((a,b)=>compare(a.id,b.id));
  const {perBatch}=allocateBattleHits(roster,hit,weights);
  const hits=active.map(c=>perBatch.get(c.id)!);
  const deaths=apportion(dead,hits);
  const survivors=hits.map((n,i)=>n-deaths[i]!);
  const captures=apportion(captured,survivors);

  const used=new Set(roster.cohorts.map(c=>c.id));
  const cohorts=roster.cohorts.filter(c=>c.status!=='active').map(c=>({...c}));
  const affected:string[]=[];
  function addChild(parent:Cohort,status:'wounded'|'captured',troopCount:number){
    if(!troopCount)return;
    // Keep the source ID verbatim, even when it is itself a recovered child.
    const key='@'+canonical(['pursuit',battleId,unit.id,captorUnitId,status]);
    let id=`${key}:${parent.id}`;
    for(let i=1;used.has(id);i++)id=`${key}.${i}:${parent.id}`;
    used.add(id);
    const {exitMorale,...source}=parent;
    const child:Cohort={...source,id,status,troopCount};
    if(status==='wounded')child.exitMorale=0;
    cohorts.push(child);
    affected.push(id);
  }
  active.forEach((c,i)=>{
    const remaining=c.troopCount-hits[i]!;
    if(remaining){
      cohorts.push({...c,status:'routed',troopCount:remaining,exitMorale:0});
      if(hits[i])affected.push(c.id);
    }
    addChild(c,'wounded',survivors[i]!-captures[i]!);
    addChild(c,'captured',captures[i]!);
  });
  const nextUnit={...unit,troopCount:0,routed:unit.routed+routed};
  const nextRoster={...roster,dead:roster.dead+dead,cohorts:cohorts.sort((a,b)=>compare(a.id,b.id))};
  verifyRoster(nextUnit,nextRoster);
  return {unit:nextUnit,roster:nextRoster,captured,dead,wounded,routed,affected:affected.sort(compare)};
}
